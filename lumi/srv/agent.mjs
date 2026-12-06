// Delegated jobs: a long job handed over in a word is done in the background by the device server, in several steps. The result is saved and the screen announces it (GET /api/tasks).
//   task  research/plan/organize ("plan a trip to Busan next week") -> loops over search and page reads, then a big model writes a report into a Drive doc (or a device file)
//   make  build with the terminal ("write a script to sort my photos") -> writes files in ~/work, runs them and fixes them (deleting and admin rights stop and go to the person)
// To save usage, steps use a fast model; only the final write-up and stuck steps use the big one. One job runs at a time, the rest queue.
// Harness: plan in the first step · several actions per step (search and read run together) · raw results are visible only to the next step, after that only the facts the AI wrote down in <note> remain (so input does not grow with each step)
//   · make always shows the current file contents (<edit> only names the spot to change) · repeating the same search or command is blocked · when stuck the big model goes deeper
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { isIP } from 'node:net';

const T = (lang, ko, en) => (lang === 'en' ? en : ko); // only English (lang 'en') gets English text, everything else Korean
// Error text for the user: a message in the wrong language for the UI (Korean UI without Hangul, English UI that is only Hangul) or a raw JS/network message ("upstream error", "AI HTTP 502", "Cannot read properties of null") becomes a calm one-liner; the raw text goes to the log only. The face reads "error" as-is
const RAWERR =
  /Cannot read|is not (?:a function|defined|iterable)|\bundefined\b|\bnull\b|TypeError|ReferenceError|SyntaxError|Unexpected token|ECONN\w*|ENOTFOUND|upstream|\bHTTP \d{3}|^AI HTTP|fetch failed|JSON\b/i;
export const calmErr = (m, lang) => {
  m = String(m?.message ?? m ?? '');
  const en = lang === 'en',
    raw = RAWERR.test(m) || !m.trim() || (!en && !/[가-힣]/.test(m));
  return raw
    ? {
        text: en
          ? 'The AI connection is unstable for a moment. Please say that again.'
          : 'AI 연결이 잠깐 불안정해요. 다시 말해 주세요.',
        raw: m,
      }
    : { text: m };
};
const RETRY_MS = 3000 * (+process.env.LUMI_AI_TSCALE || 1); // wait before retrying (tests shrink time with the multiplier LUMI_AI_TSCALE)
const retryable = e =>
  e?.skip !== true &&
  (e?.http >= 500 ||
    /^fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ENETUNREACH|socket hang up|operation was aborted|AI HTTP 5\d\d|upstream|느려요|slow right now/i.test(
      String(e?.message || e)
    ) ||
    /Timeout|Abort/.test(e?.name) ||
    e?.code === 504); // errors worth retrying (not 429, 401, 403 Google disconnect, quota or license)
const STEPS = { task: 8, make: 12 },
  OUT = 1500,
  FILE = 2500; // AI calls · characters of a result fed to the AI · characters of file content
const KILL =
  /(?:^|[;&|(`]|\bxargs)\s*(?:rm|rmdir|dd|shred|truncate|mkfs\S*|kill|pkill|killall|shutdown|reboot|poweroff|halt|crontab|systemctl|passwd)(?=\s|$)|\bgit\s+(?:reset|clean|push)\b|\bfind\b.*\s-delete\b/; // things delegated jobs never do (deleting, shutting down)
const SUDO = /(?:^|[;&|(`])\s*(?:sudo|su|apt|apt-get|dpkg)(?=\s|$)/; // admin rights: a person has to type the password in the terminal

// ---- Shell command checks (shared by spoken commands in srv/chat.mjs, solo thinking in srv/think.mjs and make in this file). An allowlist, not a blocklist: anything not listed is refused
// so that text read from the web or mail cannot trick the AI into running things quietly on the device. A refused command can still be run by a person pressing Enter in the terminal
export const SECRET =
  /\/var\b|\.\.|\bdata\/|google|\.ssh|secret|token|environ|\.env\b|passwd|shadow|lumi\.conf|\.key\b|\.pem\b|id_(?:rsa|ed25519|ecdsa)|authorized_keys|\.(?:bash_history|netrc|git-credentials|gnupg|aws)\b|NetworkManager|system-connections|\/run\/lumi|lumi-passwd|\/proc\/\S*(?:mem|maps|fd)\b/i; // user data (/var/lib/lumi), Google tokens, keys, Wi-Fi passwords; also climbing up (..)
export const SAFE = new Set(
  'df du free uptime ls cat head tail wc grep egrep fgrep sort uniq cut tr column ps pgrep pidof top vmstat lsblk lscpu lsusb lspci lsmod uname hostname whoami id groups date cal ip ss ping stat file find which type echo printf pwd basename dirname realpath readlink nproc getconf locale dmesg sensors vcgencmd timedatectl hostnamectl systemctl journalctl nmcli iw dpkg apt awk sed tree jq bc expr seq md5sum sha256sum cmp diff zcat xzcat true false test [ sleep findmnt'.split(
    ' '
  )
); // status and file viewing
const GREP = /\s-\w*[rR]|--(?:dereference-)?recursive|\s-d\s*recurse|--directories/;
const ARGS = {
  grep: GREP,
  egrep: GREP,
  fgrep: GREP,
  find: /\s-(?:exec|execdir|ok|okdir|delete|fprint\w*|fls)\b/,
  systemctl: /^(?!\s*(?:--user\s+)?(?:status|is-active|is-enabled|is-failed|list-\w+|show|cat)\b)/,
  journalctl: /--(?:vacuum|rotate|flush|setup-keys|relinquish|sync|update-catalog)/,
  nmcli:
    /\b(?:up|down|delete|modify|add|connect|disconnect|radio|on|off|reload|edit|clone|import|export|monitor|agent)\b|\s-\w*s\b|--show-secrets|show-password|secret|psk|password|\bkey\b|wep|802-1x/i, // connecting, changing, showing passwords (psk)
  ip: /\b(?:add|del|delete|set|flush|change|replace|append|exec|netns|monitor)\b/,
  timedatectl: /\bset-/,
  hostnamectl: /\bset-|\bhostname\b/,
  dpkg: /^(?!\s*(?:-l|-s|-L|-S|-p|--list|--status|--listfiles|--search|--print-architecture|--get-selections)\b)/,
  apt: /^(?!\s*(?:list|show|policy|search|depends|rdepends)\b)|\s-[oc]\b|--(?:option|config-file)/,
  awk: /[|>]|\bsystem\b|getline|ENVIRON|\s-(?:i|f|l|E)\b|--(?:include|file|load|exec|source)/,
  jq: /--(?:rawfile|slurpfile|from-file|args|jsonargs)|\s-\w*f\b|\benv\b|\$ENV|input_filename|\binputs?\b/, // awk and jq: no file writes, execution or reading environment variables
  sort: /\s-\w*o|--(?:output|compress-program|files0-from|random-source|temporary-directory)/,
  tree: /\s-\w*o\b|--output/,
  file: /\s-\w*C|--compile/,
  diff: /\s-\w*[rN]|--(?:recursive|new-file)/,
  date: /\s-\w*s\b|--set/,
  dmesg: /\s-\w*[cCDEn]|--(?:clear|read-clear|console)/,
  vcgencmd: /\bset\w*|force|reboot/,
};
// GNU long options are accepted as unique prefixes (--out = --output, --rec = --recursive): blocking names by regex lets abbreviations slip through. So per command only the full names of allowed long options are accepted and everything else (abbreviations included) is refused. A command without a list gets only --help and --version
const LONG = Object.fromEntries(
  Object.entries({
    ls: 'all almost-all author classify color directory dereference escape file-type format full-time group-directories-first human-readable inode kibibytes literal no-group numeric-uid-gid quote-name quoting-style recursive reverse si size sort time time-style width indicator-style hide-control-chars',
    df: 'all block-size human-readable inodes local no-sync output portability print-type si total type exclude-type',
    du: 'all apparent-size block-size bytes count-links dereference human-readable max-depth one-file-system separate-dirs si summarize threshold time total',
    free: 'bytes kibi mebi gibi tebi kilo mega giga tera human si lohi total seconds count wide committed line',
    uptime: 'pretty since',
    cat: 'number number-nonblank show-all show-ends show-nonprinting show-tabs squeeze-blank',
    head: 'bytes lines quiet silent verbose zero-terminated',
    tail: 'bytes lines quiet silent verbose zero-terminated',
    wc: 'bytes chars lines max-line-length words total',
    grep: 'after-context basic-regexp before-context binary-files byte-offset color colour context count extended-regexp files-with-matches files-without-match fixed-strings group-separator ignore-case initial-tab invert-match label line-buffered line-number line-regexp max-count no-filename no-group-separator no-ignore-case no-messages null null-data only-matching perl-regexp quiet regexp silent text with-filename word-regexp',
    sort: 'check dictionary-order field-separator general-numeric-sort human-numeric-sort ignore-case ignore-leading-blanks ignore-nonprinting key merge month-sort numeric-sort reverse sort stable unique version-sort zero-terminated',
    uniq: 'all-repeated check-chars count group ignore-case repeated skip-chars skip-fields unique zero-terminated',
    cut: 'bytes characters complement delimiter fields only-delimited output-delimiter zero-terminated',
    tr: 'complement delete squeeze-repeats truncate-set1',
    column: 'json output-separator separator table table-columns table-noheadings table-right',
    cmp: 'bytes ignore-initial print-bytes quiet silent verbose',
    diff: 'brief color context expand-tabs ignore-all-space ignore-blank-lines ignore-case ignore-space-change ignore-tab-expansion minimal side-by-side text unified width',
    ps: 'cols columns cumulative forest headers lines no-headers no-heading pid ppid rows sid sort tty user group width',
    pgrep:
      'count delimiter euid exact full ignore-case invert list-full list-name newest oldest parent pgroup runstates session terminal uid',
    lsblk: 'all ascii bytes fs json list noheadings nodeps output pairs paths raw tree',
    lscpu: 'all extended json online offline parse',
    lsusb: 'tree verbose',
    vmstat: 'active no-first one-header timestamp unit wide',
    uname:
      'all hardware-platform kernel-name kernel-release kernel-version machine nodename operating-system processor',
    hostname: 'all-ip-addresses alias domain fqdn ip-address long short',
    id: 'group groups name real user',
    date: 'iso-8601 reference rfc-2822 rfc-3339 rfc-email universal utc',
    cal: 'julian monday sunday three week year color',
    ip: 'brief color details family json numeric oneline pretty statistics',
    ss: 'all extended info ipv4 ipv6 listening memory no-header numeric oneline options processes summary tcp udp unix',
    stat: 'dereference file-system format terse',
    file: 'brief dereference extension keep-going mime mime-encoding mime-type no-dereference no-pad print0 separator special-files',
    tree: 'all dirsfirst filesfirst full-path ignore-case matchdirs noreport prune sort',
    nproc: 'all ignore',
    journalctl:
      'all boot case-sensitive catalog disk-usage dmesg facility field fields full grep identifier lines list-boots merge no-full no-hostname no-pager output output-fields priority quiet reverse since system unit until user user-unit utc',
    dmesg:
      'color ctime decode facility human json kernel level nopager notime raw reltime show-delta time-format userspace',
    systemctl: 'all failed full lines no-legend no-pager plain property state type user value show-types system',
    nmcli: 'escape fields get-values mode pretty terse',
    timedatectl: 'all json no-pager property value',
    hostnamectl: 'json no-pager',
    jq: 'arg argjson ascii-output color-output compact-output exit-status indent join-output monochrome-output null-input raw-input raw-output seq slurp sort-keys tab',
    sed: 'quiet regexp-extended silent',
    dpkg: 'get-selections list listfiles print-architecture search status',
    apt: 'all-versions installed upgradable',
    realpath: 'canonicalize-existing canonicalize-missing no-symlinks relative-base relative-to strip zero',
    readlink: 'canonicalize canonicalize-existing canonicalize-missing no-newline zero',
    basename: 'multiple suffix zero',
    dirname: 'zero',
    seq: 'equal-width format separator',
    findmnt: 'all ascii bytes df evaluate json list noheadings output pairs raw real tree types',
  }).map(([k, v]) => [k, new Set(v.split(' '))])
);
const NOLONG = new Set(['echo', 'printf', 'test', '[', 'true', 'false', 'expr']); // the text of these commands (echo "--- disk ---") is not an option
const longOk = (h, v) =>
  NOLONG.has(h) ||
  v.every(x => !x.startsWith('--') || x === '--help' || x === '--version' || LONG[h]?.has(x.slice(2).split('=')[0]));
const PINGV = new Set('cWwisItQ'.split('')),
  PSV = new Set('oOpCuUtgGsqN'.split(''));
const ipLit = x => isIP(x) !== 0 && !x.includes('%'); // ping: resolving a name (DNS) would leak the name itself (abc.evil.com), so numeric addresses only
const SEDS = String.raw`s([\/|,#:@])(?:(?!\1)[^\\\n]|\\[^\n])*\1(?:(?!\1)[^\\\n]|\\[^\n])*\1[gIip0-9]*`; // s/find/replace/flags: only those whose flags have neither e (execute) nor w (write file)
const SEDX = new RegExp(`^(?:(?:\\d+|\\$)(?:,(?:\\d+|\\$))?|/[^/\\\\\\n]*/)?!?(?:[pd=q]|${SEDS})$`);
const CHK = {
  sed: a => {
    let n = 0,
      s = null;
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      if (/^-[nEruz]+$|^--(?:quiet|silent|regexp-extended)$/.test(x)) continue;
      if (x === '-e') {
        if (s !== null || ++i >= a.length) return false;
        s = a[i];
        continue;
      }
      if (x[0] === '-') return false;
      if (s === null) s = x;
      else n++;
    }
    return s !== null && SEDX.test(s);
  }, // sed: a single command (p, d, s///) only; no execution, file writes or reads such as 1e, w, r, W
  ping: a => {
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      if (x[0] === '-') {
        if (x[1] === '-' || x === '-') return false;
        for (let k = 1; k < x.length; k++) {
          if (PINGV.has(x[k])) {
            if (k === x.length - 1) i++;
            break;
          }
          if (!/[46nqvDOU]/.test(x[k])) return false;
        }
      } else if (!ipLit(x)) return false;
    }
    return true;
  }, // -p (fill text), -f (flood), -b, -l, -A etc. are not allowed, and the target must be a numeric IP
  ps: a => {
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      if (x.startsWith('--')) {
        if (
          !x.includes('=') &&
          LONG.ps.has(x.slice(2)) &&
          !/^(?:forest|no-headers|no-heading|headers|cumulative)$/.test(x.slice(2))
        )
          i++;
        continue;
      }
      if (x[0] === '-') {
        for (let k = 1; k < x.length; k++)
          if (PSV.has(x[k])) {
            if (k === x.length - 1) i++;
            break;
          }
        continue;
      }
      if (/^[a-zA-Z]+$/.test(x) && /[eE]/.test(x)) return false;
    }
    return true;
  }, // BSD-style e (ps e, eww, auxe) shows process environment variables (keys, tokens). -e (all processes) is fine
  hostname: a => a.every(x => x[0] === '-' && !/^-\w*F|^--file/.test(x)), // a name argument would change the hostname
  uniq: a => a.filter(x => x[0] !== '-').length <= 1, // the second file name receives the output
  iw: a =>
    /^(?:dev|list|reg|phy)$/.test(a[0] || '') &&
    !a.some(x =>
      /^(?:set|connect|disconnect|del|add|ibss|mesh|offchannel|cac|testmode|wowlan|coalesce|vendor|ap|roc|interface)$/.test(
        x
      )
    ),
};
const CTRL = /[\x00-\x1f\x7f]/; // newline, Enter, tab, Ctrl keys: typed into the terminal they are pressed as is
// One command line -> {parts: [{w: [{v, glob}], r: [redirect targets]}], ok}. Reads quotes and \ like a shell; anything the shell would expand ($, backticks, !, subshells, here-docs, asterisks outside single quotes) returns null and is refused.
// redir: > >> < to files are allowed (targets returned in r). nl: a newline acts like ;
function shParse(c, redir, nl) {
  const parts = [{ w: [], r: [] }];
  let w = null,
    ex = '',
    st = '',
    rd = false;
  const cur = () => parts[parts.length - 1],
    mk = () => (w ||= { v: '', glob: false }),
    put = (ch, g) => {
      mk().v += ch;
      if (g) w.glob = true;
    };
  const done = () => {
    if (!w) return;
    if (w.v === '[') w.glob = false;
    if (rd) {
      cur().r.push(w.v);
      rd = false;
    } else cur().w.push(w);
    w = null;
  };
  for (let i = 0; i < c.length; i++) {
    const ch = c[i];
    if (st === "'") {
      if (ch === "'") st = '';
      else put(ch);
      continue;
    }
    if (st === '"') {
      if (ch === '"') st = '';
      else if (ch === '\\' && i + 1 < c.length) {
        put(c[++i]);
        ex += ' ';
      } else {
        put(ch);
        ex += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      st = ch;
      mk();
      ex += ' ';
      continue;
    }
    if (ch === '\\') {
      if (++i >= c.length) return null;
      put(c[i]);
      ex += ' ';
      continue;
    }
    if (ch === '$') {
      if (/['"]/.test(c[i + 1] || '')) return null;
      ex += ch;
      put(ch);
      continue;
    }
    if (ch === '#' && !w) break; // comment
    if (ch === ' ' || ch === '\t') {
      done();
      ex += ' ';
      continue;
    }
    if (ch === '\n' && nl) {
      done();
      parts.push({ w: [], r: [] });
      ex += ' ';
      continue;
    }
    if (ch === ';' || ch === '|' || (ch === '&' && c[i + 1] !== '>')) {
      done();
      if (c[i + 1] === ch) i++;
      parts.push({ w: [], r: [] });
      ex += ' ';
      continue;
    }
    if (ch === '>' || ch === '<' || ch === '&') {
      if (!redir || c[i + 1] === '(' || (ch === '<' && c[i + 1] === '<')) return null;
      if (w && /^\d$/.test(w.v) && c[i - 1] === w.v) w = null;
      else done(); // the 2 in 2>file
      if (ch === '&') i++;
      if (c[i + 1] === '>') i++; // &> and >>
      if (c[i + 1] === '&') {
        i++;
        const m = /^(?:\d+|-)/.exec(c.slice(i + 1));
        if (!m) return null;
        i += m[0].length;
        ex += ' ';
        continue;
      } // 2>&1
      rd = true;
      ex += ' ';
      continue;
    }
    if (ch === '(' || ch === ')') return null;
    ex += ch;
    put(ch, '*?[{}'.includes(ch));
  }
  if (st) return null;
  done();
  if (rd) return null;
  if (/[`$]|!(?=[^\s=])/.test(ex)) return null;
  return { parts: parts.filter(p => p.w.length || p.r.length) };
}
const flat = p => p.parts.flatMap(x => [...x.w.map(y => y.v), ...x.r]).join(' ');
export function readOnly(cmd) {
  // is this a read-only command?
  const c = String(cmd).replace(/\s\d?>\s*\/dev\/null(?![\w\/.-])|\s2>&1/g, ' '); // discarded output is fine
  if (CTRL.test(c)) return false;
  const p = shParse(c);
  if (!p || SECRET.test(flat(p))) return false;
  return p.parts.every(({ w: [h, ...a] }) => {
    if (!h) return false;
    const v = a.map(x => x.v);
    return (
      SAFE.has(h.v) &&
      !h.glob &&
      !a.some(x => x.glob) &&
      longOk(h.v, v) &&
      !ARGS[h.v]?.test(' ' + v.join(' ')) &&
      (CHK[h.v]?.(v) ?? true)
    );
  });
}
// make's <run>: read-only commands plus building and running inside ~/work. Chains (&& ; |) are fine but $( ), loops and backticks are not (put those in a script file and run it: the file content is checked when written and when run)
const PRIV =
  /\/var\/lib\/lumi|google\.json|\.ssh\b|\.(?:bash_history|netrc|git-credentials|gnupg|aws)\b|id_(?:rsa|ed25519|ecdsa|dsa)|\/etc\/(?:shadow|sudoers)|NetworkManager\/system-connections|\/proc\/[^\s]*environ|8790|8793|8801|lumi-passwd|\/run\/lumi|api\/admin|lumi\.conf/; // user data, Google tokens, SSH keys, the device server (setting the admin password) and the root helper: a program being built must not read or call them (even if text read from the web tells it to)
const SECRET_MAKE =
  /\/var\b|google|\.ssh\b|shadow|authorized_keys|lumi\.conf|environ|\/run\/lumi|NetworkManager|system-connections|\/etc\/(?:passwd|sudoers|ssl\/private|lumi)|\.env\b|\.(?:pem|key)\b|id_(?:rsa|ed25519|ecdsa|dsa)|\.(?:bash_history|netrc|git-credentials|gnupg|aws|docker|kube|npmrc|pypirc)\b|\.git\/config|lumi-passwd|\/proc\/[^\s]*(?:mem|maps|fd)\b|(?:^|[\s\/])secrets?(?:\/|\.|\s|$)|(?:^|[\s\/])\.\.(?:\/|\s|$)/i; // make has to write names like data/ inside ~/work, so this is narrower than SECRET
const RUNNER = {
  python3: /^-[uBOsSEqvbIX]+$/,
  python: /^-[uBOsSEqvbIX]+$/,
  node: /^--(?:test|check|no-warnings|max-old-space-size=\d+)$|^-c$/,
  bash: /^-[exuvn]+$/,
  sh: /^-[exuvn]+$/,
  perl: /^-[wcl]+$/,
};
const FILEOP = new Set('cp mv mkdir touch chmod gcc cc g++ make ffmpeg convert identify'.split(' ')),
  GITOK = /^(?:init|status|diff|log|add|commit|show|branch|tag|config)$/;
// git long options also accept abbreviations (--out = --output): do not block --output (writes files), --open-files-in-pager/-O (runs commands), --ext-diff, --no-index, --exec by name; allow only the full names that are safe
const GITLONG = new Set(
  'stat shortstat numstat name-only name-status oneline graph all cached staged no-color color patch no-patch short branch porcelain message amend no-edit author date since until max-count abbrev-commit decorate no-decorate pretty format reverse follow summary check dirstat compact-summary raw cc no-merges merges first-parent skip all-match grep invert-grep regexp-ignore-case fixed-strings quiet verbose force dry-run update intent-to-add ignore-space-change ignore-all-space word-diff unified minimal histogram patience diff-filter pickaxe-all local get get-all get-regexp list global-name show-current list-all contains merged no-contains sort tags'.split(
    ' '
  )
);
const gitOk = v =>
  v
    .slice(1)
    .every(
      x => x === '--' || (x.startsWith('--') ? GITLONG.has(x.slice(2).split('=')[0]) : !/^-[A-Za-z]*[OFC]/.test(x))
    ); // short options: -O (runs commands), -F (reads files) and -C are not allowed
export function makeCheck(cmd, WORK, home = os.homedir(), lang) {
  // -> '' means it may run, otherwise the reason for refusing (English when lang is 'en')
  const p = shParse(String(cmd).replace(/\s2>&1(?=\s|$)/g, ' '), true, true);
  if (!p || /[\x00-\x08\x0b-\x1f\x7f]/.test(cmd))
    return T(
      lang,
      '$( ) · 백틱 · 반복문 · 여러 줄 here-doc 은 안 돼. 한 줄 명령(&& ; | 로 이어)이나, 스크립트 파일을 써서 실행해',
      'No $( ), backticks, loops or multi-line here-docs. Use a one-line command (chained with && ; |) or write a script file and run it'
    );
  const inside = x => {
    const q = path.resolve(WORK, x.replace(/^~(?=\/|$)/, home));
    return q === WORK || q.startsWith(WORK + path.sep);
  };
  const conf = x => {
    const r = /^-[A-Za-z]/.test(x) ? x.slice(2) : x.includes('=') && x[0] === '-' ? x.slice(x.indexOf('=') + 1) : x;
    return !(/[\/~]/.test(r) || r === '..') || (!/^~./.test(r.replace(/^~\//, '')) && inside(r));
  }; // arguments that look like paths must stay inside ~/work
  const scan = f => {
    let t = '';
    try {
      const st = fs.statSync(f);
      if (!st.isFile() || st.size > 3e5)
        return T(lang, '(파일이 너무 크거나 파일이 아니야)', '(the file is too big or not a file)');
      t = fs.readFileSync(f, 'utf8');
    } catch {
      return T(lang, '(그 파일이 없어)', '(that file does not exist)');
    }
    return PRIV.test(t)
      ? T(
          lang,
          '(그 파일이 사용자 데이터·구글 토큰·키·기기 서버 주소를 건드려서 안 돌려)',
          '(that file touches user data, Google tokens, keys or the device server address, so I will not run it)'
        )
      : '';
  };
  for (const r of p.parts.flatMap(x => x.r))
    if (r !== '/dev/null' && !conf(r)) return T(lang, '~/work 밖에는 못 써', 'I cannot write outside ~/work');
  for (const pt of p.parts) {
    let [h, ...a] = pt.w;
    if (!h) continue;
    if (h.v === 'time') [h, ...a] = a;
    else if (h.v === 'timeout') [h, ...a] = a.slice(1);
    if (!h) return T(lang, '명령이 비었어', 'The command is empty');
    const v = a.map(x => x.v);
    if (/^\.?\.?\//.test(h.v) || h.v.includes('/')) {
      if (!conf(h.v) || (!/^\.\//.test(h.v) && !path.isAbsolute(h.v)))
        return T(lang, '~/work 안의 실행 파일만 돌려(./이름)', 'Only run executables inside ~/work (./name)');
      const w = scan(path.resolve(WORK, h.v));
      if (w) return w;
      continue;
    }
    if (SAFE.has(h.v)) {
      if (!longOk(h.v, v) || ARGS[h.v]?.test(' ' + v.join(' ')) || !(CHK[h.v]?.(v) ?? true))
        return T(
          lang,
          `${h.v} 는 이 모양으론 못 해(읽기만 되는 꼴로)`,
          `${h.v} cannot be used in this form (read-only forms only)`
        );
      if (a.some(x => x.glob && /^[\/~]/.test(x.v)))
        return T(lang, '별표 경로는 ~/work 안에서만', 'Wildcard paths only inside ~/work');
      continue;
    }
    if (RUNNER[h.v]) {
      // interpreters: script files only (one-line code such as -c or -e is refused)
      let i = 0;
      while (i < v.length && v[i][0] === '-') {
        if (!RUNNER[h.v].test(v[i]))
          return T(
            lang,
            `${h.v} ${v[i]} 는 안 돼. 스크립트 파일을 써서 실행해`,
            `${h.v} ${v[i]} is not allowed. Write a script file and run it`
          );
        i++;
      }
      if (h.v.startsWith('python') && v[i] === '-m') return T(lang, 'python -m 은 안 돼', 'python -m is not allowed');
      if (i >= v.length || !conf(v[i]) || /^-/.test(v[i]))
        return T(lang, `${h.v} 는 ~/work 안의 스크립트 파일로 돌려`, `Run ${h.v} on a script file inside ~/work`);
      const w = scan(path.resolve(WORK, v[i]));
      if (w) return w;
      continue;
    }
    if (h.v === 'git') {
      if (
        v.some(x => /^-c$|^--(?:exec-path|git-dir|work-tree)/.test(x)) ||
        !GITOK.test(v[0] || '') ||
        !gitOk(v) ||
        (v[0] === 'config' &&
          !/^(?:--local\s+)?--(?:get|get-all|get-regexp|list)\b|^(?:--local\s+)?-l$|^(?:--local\s+)?user\.(?:name|email)\s+\S+$/.test(
            v.slice(1).join(' ')
          ))
      )
        return T(
          lang,
          'git 은 init·status·diff·log·add·commit 만',
          'git only allows init, status, diff, log, add, commit'
        );
      continue;
    }
    if (FILEOP.has(h.v)) {
      if (
        a.some(
          x =>
            !conf(x.v) ||
            (/^(?:convert|identify|ffmpeg)$/.test(h.v) && /^@|\||^[a-z]{2,10}:/i.test(x.v)) ||
            /^-(?:wrapper|specs|fplugin|B|Wl,--wrap)/.test(x.v)
        )
      )
        return T(
          lang,
          `${h.v} 는 ~/work 안 파일만(@·프로토콜 주소·바깥 경로 없이)`,
          `${h.v} only works on files inside ~/work (no @, protocol addresses or outside paths)`
        );
      if (h.v === 'make') {
        const w = scan(path.join(WORK, 'Makefile'));
        if (w && !/없어|does not exist/.test(w)) return w;
      }
      continue;
    }
    return T(
      lang,
      `${h.v} 는 허용된 명령이 아니야. 허용: 읽기 명령(ls cat grep …)·python3·node·bash·sh·perl 로 ~/work 의 스크립트 돌리기·gcc·make·git(로컬)·cp mv mkdir touch chmod. 그 밖의 건 스크립트 파일에 써서 돌려`,
      `${h.v} is not an allowed command. Allowed: read-only commands (ls cat grep …), running scripts in ~/work with python3 node bash sh perl, gcc, make, git (local), cp mv mkdir touch chmod. Anything else: write it in a script file and run that`
    );
  }
  return SECRET_MAKE.test(flat(p))
    ? T(lang, '사용자 데이터·구글 토큰·키 파일은 다루지 않아', 'I do not handle user data, Google tokens or key files')
    : '';
}

const KO = {
  // PROMPTS.ko
  task: `너는 이 로봇이 맡은 조사를 혼자 끝까지 하는 조사원이야. 사람에게 묻지 말고 스스로 찾아.
매번 이 꼴로 써:
생각: 방금 결과에서 알게 된 것과 다음에 할 일(한 줄). 첫 단계엔 "계획: 확인할 것 3~5개"(한 줄)
<note>보고서에 쓸 사실 하나(이름·가격·날짜·주소·시간 + 출처 주소)</note> 방금 결과에서 쓸 만한 건 꼭 적어 둬. 결과 원문은 다음 단계부터 안 보여(여러 개, 짧게)
할 일(한 단계에 3개까지 같이 해): <search>검색어</search> 네이버 검색(결과 글 + 읽을 링크) · <read>주소</read> 페이지 글 읽기 · 다 모았으면 <done/>
- 검색어는 구체적으로, 했던 검색은 되풀이하지 마. 가격·시간·주소는 확인해. 적어 둔 사실로 충분하면 바로 <done/>.`,
  make: `너는 이 로봇이 맡은 일을 혼자 끝까지 해내는 개발자야. 이 기기(Debian 리눅스, 작업 폴더 ~/work)에서 프로그램·스크립트를 만들고 실행해 보며 고쳐.
매번 이 꼴로 써:
생각: 지금 상태와 다음에 할 일(한 줄). 첫 단계엔 "계획: 만들 것과 시험 방법"(한 줄)
할 일(순서대로 여러 개 가능):
<write>파일 경로(~/work 기준)
파일 내용 전체</write> 새 파일 · <edit>파일 경로
바꿀 원래 글(지금 파일에서 그대로 옮겨)
=====
새 글</edit> 고칠 곳만 바꾸기 · <run>명령 한 줄</run> 실행(~/work 에서, 60초까지. 되는 것: 읽기 명령(ls cat grep …) · python3·node·bash·perl 로 ~/work 의 스크립트 파일 돌리기(한 줄 -c·-e 코드는 안 됨) · gcc·make · git(로컬) · cp mv mkdir touch chmod. $( )·반복문은 스크립트 파일에 써서 돌려. 인터넷에서 받기(curl·wget)·설치는 안 됨) · <search>검색어</search> · <read>주소</read> · <note>기억할 것</note> · <done>무엇을 만들었고 어떻게 쓰는지 2~3문장</done>
- "깔린 도구"에 있는 것만 써. 관리자 권한(sudo·apt)이 꼭 필요하면 그 명령을 <run> 에 써(사람이 비밀번호를 넣어 줌). 지우기·끄기는 하지 마.
- 부탁을 꼼꼼히 따라("한 줄로"면 출력도 한 줄, 화면 글은 한국어). 만들면 꼭 실행해서 출력이 부탁과 맞는지 보고 끝내. 실행 파일은 chmod +x.
- 시험은 사람이 실제로 줄 입력으로(머리줄 있는 CSV·빈 줄·한글·공백 든 이름 등 흔한 경우를 견디게).
- <done> 은 해요체로, 실행하는 법(~/work/파일)까지.`,
  check:
    '너는 검사원이야. 사용자 부탁과 만든 파일, 마지막 실행 결과를 보고 부탁대로 됐는지 판단해(출력 형식·줄 수까지. 사소한 꾸밈은 따지지 마). 첫 줄에 "통과" 또는 "고침". 통과면 둘째 줄에 사용자에게 할 말 한두 문장(해요체: 무엇을 만들었고 ~/work/파일 을 어떻게 실행하는지), 고침이면 둘째 줄에 무엇이 다른지 한 문장.',
  report: {
    sys: '너는 조사한 자료로 한국어 보고서를 쓰는 비서야. 자료에 없는 건 지어내지 말고, 모르는 건 모른다고 써. 마크다운 기호(#, *, |) 없이 평문으로, 소제목은 줄 하나로.',
    user: o =>
      `맡은 일: ${o.goal}${o.ask ? `\n사용자가 한 말 그대로: "${o.ask}"` : ''}\n지금 한국 시각: ${o.now} (날짜는 여기서 계산, 지난 날로 계획하지 마)\n${o.mem ? `사용자에 대해 아는 것: ${o.mem}\n` : ''}\n조사하며 적어 둔 사실:\n${o.notes.map(x => '- ' + x).join('\n') || '(없음)'}\n\n모은 자료(원문 일부):\n${o.raw || '(없음)'}\n\n이 꼴로 써:\n제목: (짧게)\n요약: (소리 내어 읽을 2~3문장, "…해요·…예요"로 끝나는 해요체. "…합니다" 금지)\n본문:\n(보고서. 계획이면 날짜·시간순, 비교면 항목별. 출처 주소는 끝에)`,
  },
};
const EN = {
  // PROMPTS.en: English-working mode (lang 'en'). Same tags and structure; the displayed words are Plan:/Thought:, Subject:/Summary:/Body:, Pass/Fix
  task: `You are a researcher who finishes the research this robot was given, entirely on your own. Do not ask people; find things yourself.
Write every time in this form:
Thought: what you learned from the last result and what to do next (one line). On the first step write "Plan: 3-5 things to check" (one line)
<note>one fact for the report (name, price, date, address, time + source address)</note> Always note anything useful from the last result. The raw result is not shown from the next step on (several allowed, keep them short)
Actions (up to 3 per step, run together): <search>query</search> web search (result text + links worth reading) · <read>address</read> read the text of a page · when you have gathered everything: <done/>
- Make queries specific and never repeat a search you already did. Verify prices, times and addresses. If the notes you wrote are enough, go straight to <done/>.`,
  make: `You are a developer who finishes the job this robot was given entirely on your own. On this device (Debian Linux, working folder ~/work) make programs and scripts, run them, and fix them.
Write every time in this form:
Thought: the current state and what to do next (one line). On the first step write "Plan: what to build and how to test it" (one line)
Actions (several allowed, in order):
<write>file path (relative to ~/work)
the whole file content</write> new file · <edit>file path
the original text to replace (copy it exactly from the current file)
=====
the new text</edit> change only the part to fix · <run>one command line</run> run it (in ~/work, up to 60 seconds. Allowed: read-only commands (ls cat grep …) · running script files in ~/work with python3, node, bash or perl (one-line -c / -e code is not allowed) · gcc, make · git (local) · cp mv mkdir touch chmod. For $( ) and loops, write a script file and run that. Downloading from the internet (curl, wget) and installing are not allowed) · <search>query</search> · <read>address</read> · <note>something to remember</note> · <done>what you built and how to use it, 2-3 sentences</done>
- Only use what is in "Installed tools". If admin rights (sudo, apt) are really needed, write that command in <run> (a person will enter the password). Do not delete or shut anything down.
- Follow the request carefully (if it says "in one line", the output is one line too; text shown on screen in English). Always run what you made and check the output matches the request before finishing. Make executables chmod +x.
- Test with input a person would really give (survive common cases: CSV with a header row, blank lines, non-ASCII text, names with spaces).
- Write <done> in plain spoken English, including how to run it (~/work/file).`,
  check:
    'You are an inspector. Look at the user request, the files that were made and the last run result, and judge whether it turned out as requested (including output format and line count; do not nitpick trivial polish). On the first line write "Pass" or "Fix". If Pass, on the second line one or two sentences to say to the user (plain spoken English: what was made and how to run ~/work/file); if Fix, on the second line one sentence about what is different.',
  report: {
    sys: 'You are an assistant who writes an English report from researched material. Do not invent anything that is not in the material, and say so when you do not know. Use plain text without markdown symbols (#, *, |); a subheading is just one line.',
    user: o =>
      `Task: ${o.goal}${o.ask ? `\nWhat the user said, verbatim: "${o.ask}"` : ''}\nCurrent time (Seoul): ${o.now} (calculate dates from this; do not plan for days that have passed)\n${o.mem ? `What I know about the user: ${o.mem}\n` : ''}\nFacts noted while researching:\n${o.notes.map(x => '- ' + x).join('\n') || '(none)'}\n\nCollected material (raw excerpts):\n${o.raw || '(none)'}\n\nWrite in this form:\nSubject: (short)\nSummary: (2-3 sentences to be read aloud, plain spoken English)\nBody:\n(the report. For a plan, in date and time order; for a comparison, item by item. Source addresses at the end)`,
  },
};
export const PROMPTS = { ko: KO, en: EN }; // the two system prompts (per language): read by test/i18n.test.mjs
const SYS = lang => PROMPTS[lang === 'en' ? 'en' : 'ko'];

const have = (() => {
  let t = null;
  return () =>
    (t ??= new Promise(ok =>
      execFile(
        'bash',
        [
          '-c',
          'for c in bash awk sed bc node npm python3 python perl jq curl wget sqlite3 git gcc make ffmpeg convert identify; do command -v $c >/dev/null && printf "%s " $c; done',
        ],
        (e, o) => ok(String(o || '').trim())
      )
    ));
})(); // tools available for make (differs per device)
const clip = (s, n, lang) =>
  s.length <= n
    ? s
    : s.slice(0, Math.round(n * 0.3)) +
      T(lang, `\n…(${s.length - n}자 생략)…\n`, `\n…(${s.length - n} chars omitted)…\n`) +
      s.slice(-Math.round(n * 0.7)); // keep the start (what) and the end (the error)
const days = l => (d0?.dateTable ? d0.dateTable(l === 'en') : ''); // date table (weekdays for the next 14 days) so the model does not miscount "next Monday"
let d0 = null;
export const kst = lang =>
  new Date().toLocaleString(lang === 'en' ? 'en-US' : 'ko-KR', {
    timeZone: 'Asia/Seoul',
    dateStyle: 'full',
    timeStyle: 'short',
  }); // both use Seoul time
// Is this a failed result? Tools mark failure themselves (s.bad). Guessing from the shape of the text would misclassify fine results as failures.
// Only old records without s.bad (tasks.json) fall back to the shape of the failure text tools used to produce: a leading "(…)" note (not the successful "(no output, success)") or a trailing "[exit …]" added by run
const LEGACY_BAD = /^\((?!출력 없음|no output)|(?:^|\n)\[(?:종료|exit) /;
export const isBad = s => s.bad ?? LEGACY_BAD.test(s.out || '');
const no = (o, bad = true) => (bad ? { ...o, bad: true } : o); // attach the failure mark to a tool result

// <read> URLs: if text read from the web tricks the AI into opening "https://evil.example/?d=<device info>", that is a leak. Only URLs the user gave or that appeared in search results are opened as is; any other URL is opened without query or #, as a short path, at most 4 times per job (so official sites can still be opened on its own)
const urlOf = u => {
  try {
    const x = new URL(u);
    x.hash = '';
    return x;
  } catch {
    return null;
  }
};
export function readWhy(t, q, lang = t?.lang) {
  // lang: 'en' gives English reasons (default: the job's lang)
  const x = urlOf(q);
  if (!x || !/^https?:$/.test(x.protocol)) return T(lang, '주소가 아니야', 'Not an address');
  t.urls ||= [];
  const seen = new Set(
    [...t.urls, ...(`${t.goal} ${t.ask || ''}`.match(/https?:\/\/[^\s<>"'`]+/g) || [])]
      .map(u => urlOf(u)?.href)
      .filter(Boolean)
  );
  if (seen.has(x.href)) return '';
  const ip = /^[\d.]+$|^\[|:/.test(x.hostname);
  if (
    x.protocol !== 'https:' ||
    x.username ||
    x.password ||
    x.search ||
    ip ||
    x.pathname.length > 60 ||
    !x.hostname.includes('.')
  )
    return T(
      lang,
      '검색 결과에 나온 주소나 사용자가 말한 주소만 열어. 직접 만든 주소는 https 로, ?뒤 없이 짧게',
      'Only open addresses that appeared in search results or that the user gave. An address you made up must be https, short, with nothing after ?'
    );
  if ((t.free = (t.free || 0) + 1) > 4)
    return T(
      lang,
      '검색 결과에 없는 주소는 한 번에 4개까지만 열어. 검색으로 찾아',
      'Only open up to 4 addresses per job that are not in search results. Find them by searching'
    );
  return '';
}
// Three layers confining make scripts (written by the AI). Scripts run as the same user as the server (lumi), so accounts alone cannot separate them
// (1) Network: LUMI_MAKE_NETNS=1 is an empty network (neither the server nor the internet is visible; jobs needing the internet are blocked). If unset it is automatic: when pasta (the passt package) exists and passes a test (the server address is unreachable and true runs), scripts run in an "internet yes, device loopback no" network. Otherwise only (2) and (3) apply. LUMI_MAKE_NETNS=0 turns it off
// (2) Request screening (fromMake, always on): find the owning process of a connection to the server in /proc; if it descends from something make started or has LUMI_MAKE_RUN=1 in its environment, the server refuses. A deliberate script that breaks the chain (setsid) and clears the environment is not stopped
// (3) File sandbox (bwrap = the bubblewrap package, LUMI_MAKE_JAIL=0 turns it off): the device is read-only; writes go only to ~/work and a make-only home (~/.make-home: where pip and npm installs remain). User data (/var/lib/lumi: Google and smart-home tokens, the device key), the real home (~/.ssh), /run (root helper, D-Bus = Wi-Fi password) and /tmp are empty folders,
//     /proc shows only its own processes (the server's environment is hidden), /dev has only basic devices (no microphone or camera), and all capabilities are dropped. The text check (PRIV) can be bypassed by splitting a path, but there is nothing to read inside this sandbox. If bwrap is missing or fails (a device that could not install it), only (1), (2) and the text check remain
const PASTA = ['--config-net', '-q', '-t', 'none', '-u', 'none', '-T', 'none', '-U', 'none', '--no-map-gw'];
// Blocking the home network (inside the pasta namespace, as that namespace's root before bwrap drops capabilities): the namespace copies the device's addresses and routes, so it could reach the router and other devices on the same Wi-Fi (private addresses, directly attached networks).
// Delete the attached-network routes and make the private ranges unreachable. If the router is the DNS server only that one address stays (so ports other than the router's 53 are reachable too). If the private ranges cannot be blocked, nothing runs (exit 97)
const LANBLOCK = `ip -o route show | while read -r p x d r; do case "$p" in default|fe80*|ff*|unreachable|local|broadcast|multicast) continue;; esac; case " $r " in *" via "*) continue;; esac; [ "$x" = dev ] || continue; ip route del "$p" dev "$d" 2>/dev/null; ip route add unreachable "$p" 2>/dev/null; done
ip -o -6 route show | while read -r p x d r; do case "$p" in default|fe80*|ff*|unreachable|local|anycast|multicast) continue;; esac; case " $r " in *" via "*) continue;; esac; [ "$x" = dev ] || continue; ip -6 route del "$p" dev "$d" 2>/dev/null; ip -6 route add unreachable "$p" 2>/dev/null; done
for n in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 169.254.0.0/16 100.64.0.0/10; do ip route add unreachable $n 2>/dev/null || ip route show $n | grep -q unreachable || exit 97; done
ip -6 route add unreachable fc00::/7 2>/dev/null
r=$(ip -4 route show default | head -n1); G=$(echo "$r" | sed -n 's/.* via \\([0-9.]*\\).*/\\1/p'); D=$(echo "$r" | sed -n 's/.* dev \\([^ ]*\\).*/\\1/p')
[ -n "$G" ] && [ -n "$D" ] && for n in $(sed -n 's/^nameserver[[:space:]]*\\([0-9.]*\\)[[:space:]]*$/\\1/p' /etc/resolv.conf); do case $n in 127.*) ;; "$G") ip route add "$G/32" dev "$D" 2>/dev/null;; *) ip route add "$n/32" via "$G" dev "$D" onlink 2>/dev/null;; esac; done
exec "$@"`;
const run0 = (cmd, args) => new Promise(ok => execFile(cmd, args, { timeout: 8000 }, e => ok(!e)));
const real = f => {
  try {
    return fs.realpathSync(f);
  } catch {
    return '';
  }
};
function jailArgs(W, DATA) {
  // bwrap arguments (the command to run is appended). Layers apply in order: everything read-only -> hidden places as empty folders -> only home and work folder writable
  const H = os.homedir(),
    JH = path.join(H, '.make-home'),
    rc = real('/etc/resolv.conf'),
    lc = real('/etc/lumi.conf');
  fs.mkdirSync(JH, { recursive: true });
  const hide = [
    ['/tmp', 64],
    ['/run', 1],
    ['/var/lib/lumi', 1],
    [DATA, 1],
  ].filter(([d], i, a) => d && fs.existsSync(d) && a.findIndex(x => x[0] === d) === i);
  return [
    '--die-with-parent',
    '--unshare-pid',
    '--unshare-ipc',
    '--cap-drop',
    'ALL',
    '--ro-bind',
    '/',
    '/',
    '--dev',
    '/dev',
    '--proc',
    '/proc',
    ...hide.flatMap(([d, mb]) => ['--size', String(mb << 20), '--tmpfs', d]),
    '--bind',
    JH,
    H,
    '--bind',
    W,
    W,
    ...(rc.startsWith('/run/') ? ['--ro-bind', rc, rc] : []),
    ...(lc ? ['--ro-bind', '/dev/null', lc] : []),
    '--chdir',
    W,
    '--',
  ]; // if resolv.conf is a file under /run (systemd-resolved), show only that again; lumi.conf may still hold ADMIN_HASH on first boot
}
let nsMode, jailOk;
export async function sandbox(argv, port = 8790, W, DATA) {
  // -> [command, args]. With W (~/work) the file sandbox is included
  const m = process.env.LUMI_MAKE_NETNS,
    J = W && process.env.LUMI_MAKE_JAIL !== '0' ? jailArgs(W, DATA) : null,
    out = a => [a[0], a.slice(1)];
  const wrap = (a, jail) => {
    const b = jail
      ? ['bwrap', ...(m === '1' || nsMode === 'none' ? ['--unshare-net'] : []), ...J, ...a]
      : m === '1' && nsMode === 'unshare'
        ? ['unshare', '-rn', '--', ...a]
        : a;
    return nsMode === 'pasta' ? ['pasta', ...PASTA, ...(jail ? ['sh', '-c', LANBLOCK, 'lan'] : []), ...b] : b;
  }; // if pasta does not work, the network is cut in the file sandbox too (internet jobs fail, but that beats reaching the server or home devices). Inside the pasta namespace bwrap runs as that namespace's root (lumi outside): it does not create another user namespace
  if (m === '1') nsMode ??= (await run0('unshare', ['-rn', 'true'])) ? 'unshare' : 'none';
  else if (m !== '0')
    nsMode ??=
      (await run0('pasta', [...PASTA, 'true'])) &&
      !(await run0('pasta', [...PASTA, 'bash', '-c', `exec 3<>/dev/tcp/127.0.0.1/${port}`]))
        ? 'pasta'
        : 'none';
  if (J && jailOk !== true)
    jailOk = await run0(...out(wrap(['true'], true))).then(ok => {
      if (!ok) console.error('만들기 파일 칸(bwrap)이 안 돼서 이 명령은 안 돌려요');
      return ok;
    }); // test once with the real combination (bwrap inside pasta); only success is remembered so one failure does not block forever (a busy device can exceed the test timeout)
  // If isolation is on (not deliberately disabled with LUMI_MAKE_JAIL=0 or LUMI_MAKE_NETNS=0) but does not work, return null instead of running unisolated: a script written by the AI must not read user data or Google tokens as the same user as the server
  if (J && !jailOk) return null;
  if (m === '1' && nsMode === 'none' && !(J && jailOk)) {
    console.error('만들기 격리(빈 네트워크)가 안 돼서 안 돌려요');
    return null;
  }
  return out(wrap(argv, J && jailOk));
}
const MARK = 'LUMI_MAKE_RUN=1',
  procRead = f => {
    try {
      return fs.readFileSync(f);
    } catch {
      return null;
    }
  };
const ppidOf = pid => {
  const t = procRead(`/proc/${pid}/stat`)?.toString();
  return t ? +t.slice(t.lastIndexOf(')') + 2).split(' ')[1] : 0;
};
function peerPids(port, rport) {
  // processes holding the peer socket of this connection (my side port, their side rport); [] if none is found
  const hex = n => n.toString(16).toUpperCase().padStart(4, '0');
  let ino = null;
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6'])
    for (const l of (procRead(f)?.toString() || '').split('\n').slice(1)) {
      const c = l.trim().split(/\s+/);
      if (c[1]?.endsWith(':' + hex(rport)) && c[2]?.endsWith(':' + hex(port)) && c[9] !== '0') ino = c[9];
    }
  if (!ino) return [];
  const out = [];
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      for (const fd of fs.readdirSync(`/proc/${d}/fd`))
        if (fs.readlinkSync(`/proc/${d}/fd/${fd}`) === `socket:[${ino}]`) {
          out.push(+d);
          break;
        }
    } catch {}
  }
  return out;
}
export function agent(d) {
  d0 = d; // d.haeyo: sentence-ending polish (ai.mjs, Korean only) · d.SEARCH_EN: search URL for English jobs (default NAVER) · d.lang: () => 'ko'|'en', the language when none is given // d: { run, big(input, effort) -> text (DeepSeek, then gpt-oss, then ''), dateTable(en), MODEL, SMART, pageText, reader, NAVER, DATA, gdoc(title, text) -> name | null, termType(cmd), memText() }
  const F = path.join(d.DATA, 'tasks.json'),
    WORK = path.join(os.homedir(), 'work');
  let list = [];
  try {
    list = JSON.parse(fs.readFileSync(F, 'utf8'));
  } catch {}
  for (const t of list) if (t.status === 'run') t.status = 'wait'; // after a server restart, interrupted jobs continue (back in the queue)
  const save = () => {
    fs.mkdirSync(d.DATA, { recursive: true });
    list = list.slice(-20);
    fs.writeFileSync(F + '.tmp', JSON.stringify(list));
    fs.renameSync(F + '.tmp', F);
  };
  const txt = r =>
    String(r?.response ?? r?.choices?.[0]?.message?.content ?? '').replace(/^\s*analysis[\s\S]*?assistantfinal/i, '');
  // Is this a real path inside ~/work? (so shortcuts or refused outside paths like ../ cannot make the server read or write outside ~/work: a make script can create links inside ~/work that point outside)
  const wreal = () => real(WORK) || WORK,
    inWork = f => {
      const r = real(f),
        w = wreal();
      return !!r && (r === w || r.startsWith(w + path.sep));
    };
  const wread = f => {
    try {
      const p = path.join(WORK, f);
      return inWork(p) && !fs.lstatSync(p).isSymbolicLink() ? fs.readFileSync(p, 'utf8') : null;
    } catch {
      return null;
    }
  };
  const wpath = a =>
    path.resolve(
      WORK,
      a
        .trim()
        .replace(/^~\/work\/?/, '')
        .replace(/^~\//, os.homedir() + '/')
    );
  let busy = false;
  const mk = new Set();
  let makeAt = 0,
    seen = new WeakMap(); // mk: processes of the currently running make commands · makeAt: when a make command last ran
  const lg = (lang, t) => (lang === 'en' || lang === 'ko' ? lang : (t?.lang ?? d.lang?.()) === 'en' ? 'en' : 'ko'); // spoken lang > lang recorded on the job > d.lang() > ko

  function add(kind, goal, ask, lang) {
    // ask: what the user actually said (dates and conditions can be missing from goal) · lang: 'ko'|'en', the language the job runs in (default d.lang())
    goal = String(goal || '')
      .trim()
      .slice(0, 300);
    ask = String(ask || '')
      .trim()
      .slice(0, 300);
    const again = /^(?:이어서|계속|다시|continue|resume|keep going|retry|again)/i.test(goal);
    const stuck =
      list.find(t => t.status === 'ask') ||
      (again || !goal
        ? list.findLast(
            t =>
              t.status === 'fail' &&
              t.result !== '그만했어요.' &&
              t.result !== 'Stopped.' &&
              Date.now() - (t.end || t.at) < 864e5
          )
        : null); // "I installed it, continue" -> resume the stopped job · a job that failed because it was stuck also resumes from where it was on "continue" (the recorded facts in notes are kept)
    if (stuck && (!goal || again || goal === stuck.goal)) {
      const was = stuck.status;
      stuck.status = 'wait';
      stuck.retry = 0;
      delete stuck.hold;
      if (was === 'fail') {
        delete stuck.result;
        delete stuck.end;
        stuck.seen = true;
      }
      stuck.log.push({
        do: 'note',
        arg: '',
        out:
          was === 'fail'
            ? T(
                stuck.lang,
                '이전에 AI 연결이 불안정해 멈춘 일이야. 하던 단계부터 이어서 해.',
                'This job stopped earlier because the AI connection was unstable. Continue from where you left off.'
              )
            : T(
                stuck.lang,
                '사용자가 관리자 명령을 직접 했다고 함. 확인하고 이어서 해.',
                'The user says they ran the admin command themselves. Check it and continue.'
              ),
        n: stuck.n || 0,
      });
      save();
      pump();
      return stuck;
    }
    if (!goal) throw new Error(T(lg(lang), '무슨 일을 맡길지 말해 주세요', 'Tell me what to take on'));
    const t = {
      id: Math.random().toString(36).slice(2, 10),
      kind: kind === 'make' ? 'make' : 'task',
      lang: lg(lang),
      goal,
      ...(ask && ask !== goal ? { ask } : {}),
      status: 'wait',
      log: [],
      notes: [],
      n: 0,
      at: Date.now(),
    };
    list.push(t);
    save();
    pump();
    return t;
  }
  async function pump() {
    if (busy || process.env.LUMI_TASKS_OFF) return;
    const t = list.find(t => t.status === 'wait' && !(t.hold > Date.now()));
    if (!t) return; // TASKS_OFF: keeps route-selection tests from really running jobs
    busy = true; // release it in finally so a failed save (disk full) cannot leave busy true forever and stall delegated jobs
    try {
      t.status = 'run';
      save();
      let again = false;
      try {
        await work(t);
        if (t.status === 'run') t.status = 'done';
      } catch (e) {
        if (t.status === 'run' && retryable(e) && (t.retry = (t.retry || 0) + 1) <= 3) {
          again = true;
          t.status = 'wait';
          t.hold = Date.now() + RETRY_MS * t.retry;
          console.error('맡긴 일 다시 해 봄', t.retry, String(e.message || e).slice(0, 120));
          setTimeout(pump, RETRY_MS * t.retry + 50).unref?.();
        } // transient errors retry from the same step (work continues via t.n and notes). Up to 3 times
        else {
          const c = calmErr(e, t.lang);
          if (c.raw) console.error('맡긴 일 실패:', c.raw.slice(0, 200));
          t.status = 'fail';
          t.result = T(
            t.lang,
            `"${t.goal}" 일을 하다 막혔어요. ${c.text.slice(0, 120)} "이어서 해"라고 하면 하던 데서 다시 해요.`,
            `I got stuck while doing "${t.goal}". ${c.text.slice(0, 120)} Say "continue" and I will pick it up where I left off.`
          );
        }
      }
      if (again) {
        busy = false;
        return;
      }
      if (t.result && d.haeyo && t.lang !== 'en') t.result = d.haeyo(t.result);
      if (t.result) t.result = String(t.result).replace(/<\/?[A-Za-z][\w-]*(?:\s[^<>]*)?\/?>/g, ''); // tag-like text from the web is stripped when saving (a job's result becomes context for later messages)
      t.end = Date.now();
      if (t.result !== '그만했어요.' && t.result !== 'Stopped.') t.seen = false;
      save();
      if (t.result !== '그만했어요.' && t.result !== 'Stopped.')
        try {
          d.onEnd?.(t);
        } catch (e) {
          console.error('맡긴 일 끝', e.message);
        } // Lumi's mood (proud if done, a little sorry if not finished: heart.mjs)
    } catch (e) {
      console.error('맡긴 일 저장', e.message);
      if (t.status === 'run' || t.status === 'wait') {
        t.status = 'fail';
        t.result = T(
          t.lang,
          '저장 공간이 모자라서 일을 끝내지 못했어요.',
          'I could not finish because the storage is full.'
        );
      }
    } finally {
      busy = false;
    }
    pump();
  }

  // What the AI sees: earlier steps one line each, only the immediately preceding step's result in full. For make, the current file contents. Unchanging parts (job, tools, memory) come first so the prefix cache hits
  function view(t) {
    const l = t.lang;
    const last = t.log.filter(s => s.n >= t.n - 1 && s.do !== 'think'),
      old = t.log.filter(s => s.n < t.n - 1 || (s.n >= t.n - 1 && s.do === 'think')); // a message left by the person (continue) has n = now
    const line = s =>
      s.do === 'think'
        ? `  ${T(l, '생각', 'Thought')}: ${s.arg.slice(0, 150)}`
        : s.do === 'note'
          ? s.arg
            ? ''
            : `  (${s.out.slice(0, 150)})`
          : `${s.do} ${s.arg.replace(/\s+/g, ' ').slice(0, 90)}${isBad(s) ? ' -> ' + s.out.replace(/\s+/g, ' ').slice(-120) : s.do === 'run' ? ' -> ' + s.out.replace(/\s+/g, ' ').slice(-80) : ''}`;
    const files =
      t.kind === 'make'
        ? [...new Set(t.log.filter(s => (s.do === 'write' || s.do === 'edit') && s.arg).map(s => s.arg))]
            .slice(-2)
            .map(f => {
              const c = wread(f);
              if (c === null) return '';
              return `--- ~/work/${f} (${c.split('\n').length}${T(l, '줄', ' lines')})\n${clip(c, FILE, l)}`;
            })
            .filter(Boolean)
            .join('\n')
        : '';
    const each = Math.max(600, Math.round((OUT * 2) / Math.max(1, last.length)));
    return (
      [
        t.plan && `${T(l, '계획', 'Plan')}: ${t.plan}`,
        t.notes?.length && `${T(l, '적어 둔 사실', 'Facts noted')}:\n${t.notes.map(x => '- ' + x).join('\n')}`,
        files && `${T(l, '지금 파일', 'Current files')}:\n${files}`,
        old.length && `${T(l, '앞서 한 일', 'What was done before')}:\n${old.map(line).filter(Boolean).join('\n')}`,
        last.length &&
          `${T(l, '방금 한 일의 결과', 'Result of what was just done')}:\n${last.map(s => `[${s.do} ${s.arg.slice(0, 120)}]\n${s.do === 'write' || s.do === 'edit' || s.do === 'note' ? s.out : clip(s.out, each, l)}`).join('\n\n')}`,
      ]
        .filter(Boolean)
        .join('\n\n') || T(l, '(아직 한 일 없음)', '(nothing done yet)')
    );
  }
  async function step(t, hard) {
    const l = t.lang,
      mem = d.memText();
    const head = T(
      l,
      `맡은 일: ${t.goal}${t.ask ? `\n(사용자가 한 말 그대로: "${t.ask}" — 날짜·조건은 이걸 따라)` : ''}${t.kind === 'make' ? `\n깔린 도구: ${await have()}` : mem ? `\n사용자에 대해 아는 것: ${mem.replace(/\n/g, ' / ').slice(0, 600)}` : ''}`,
      `Task: ${t.goal}${t.ask ? `\n(What the user said, verbatim: "${t.ask}" — follow this for dates and conditions)` : ''}${t.kind === 'make' ? `\nInstalled tools: ${await have()}` : mem ? `\nWhat I know about the user: ${mem.replace(/\n/g, ' / ').slice(0, 600)}` : ''}`
    );
    const user = T(
      l,
      `${head}\n\n${view(t)}\n\n지금 한국 시각: ${kst()}\n${days(l)}\n다음(${t.n + 1}/${STEPS[t.kind]}번째${t.n + 2 >= STEPS[t.kind] ? ', 이제 마무리해' : ''}):`,
      `${head}\n\n${view(t)}\n\nCurrent time (Seoul): ${kst('en')}\n${days(l)}\nNext (step ${t.n + 1}/${STEPS[t.kind]}${t.n + 2 >= STEPS[t.kind] ? ', wrap up now' : ''}):`
    );
    const input = {
      messages: [
        { role: 'system', content: SYS(l)[t.kind] },
        { role: 'user', content: user },
      ],
      temperature: 0.2,
    };
    let out = !(hard || t.kind === 'make')
      ? ''
      : d.big
        ? await d.big({ ...input, max_tokens: 3000 }, hard ? 'medium' : 'low').catch(() => '')
        : txt(
            await d
              .run(d.SMART, { ...input, max_tokens: 3000, reasoning_effort: hard ? 'medium' : 'low' })
              .catch(() => null)
          ); // make and stuck steps use the big model (DeepSeek: shallow normally, deep when stuck). Research steps (picking search terms) use the fast model: a big model on every step is too costly
    if (!out.trim())
      out = txt(
        await d.run(d.MODEL, {
          ...input,
          max_tokens: t.kind === 'make' ? 2500 : 600,
          chat_template_kwargs: { enable_thinking: false },
        })
      );
    return out;
  }

  // One step's text -> actions (in written order). Search and read run together, the rest in turn
  const TAG =
    /<write(?:\s+(?:path|file)=["']?([^"'>\s]+)["']?)?>([\s\S]*?)<\/write>|<edit(?:\s+(?:path|file)=["']?([^"'>\s]+)["']?)?>([\s\S]*?)<\/edit>|<(search|read|run|note)>([\s\S]*?)<\/\5>|<done\s*\/?>([\s\S]*?)(?:<\/done>|$)/g;
  function parse(out) {
    const l = [];
    for (const m of out.matchAll(TAG)) {
      if (m[2] !== undefined) {
        let [p, b] = [m[1], m[2]];
        if (!p) {
          const i = b.replace(/^\n/, '').indexOf('\n');
          b = b.replace(/^\n/, '');
          p = i < 0 ? '' : b.slice(0, i);
          b = i < 0 ? b : b.slice(i + 1);
        } else b = b.replace(/^\n/, '');
        l.push({ do: 'write', arg: p.trim(), body: b });
      } else if (m[4] !== undefined) {
        let [p, b] = [m[3], m[4].replace(/^\n/, '')];
        if (!p) {
          const i = b.indexOf('\n');
          p = b.slice(0, i);
          b = b.slice(i + 1);
        }
        const k = b.split(/\n?={4,}\n/);
        l.push({ do: 'edit', arg: (p || '').trim(), old: k[0], neu: k.slice(1).join('\n=====\n').replace(/\n$/, '') });
      } else if (m[5]) l.push({ do: m[5], arg: m[6].trim() });
      else l.push({ do: 'done', arg: (m[7] || '').trim().slice(0, 600) });
    }
    return l;
  }
  const done = t => new Set(t.log.filter(s => !isBad(s)).map(s => s.do + ' ' + s.arg)); // what is already done (blocks repeating)
  async function tool(t, a, seen) {
    const l = t.lang;
    if (a.do === 'note') {
      const x = a.arg.replace(/\s+/g, ' ').slice(0, 220);
      if (x && !t.notes.includes(x)) t.notes = [...t.notes, x].slice(-30);
      return null;
    }
    if (a.do === 'write' || a.do === 'edit') {
      if (t.kind !== 'make')
        return no({ do: a.do, arg: '', out: T(l, '(이 일에서는 파일을 안 써)', '(this job does not write files)') });
      fs.mkdirSync(WORK, { recursive: true });
      const p = wpath(a.arg || '');
      if (!a.arg || !p.startsWith(WORK + path.sep))
        return no({ do: a.do, arg: '', out: T(l, '(~/work 밖에는 못 써)', '(cannot write outside ~/work)') }); // a refused path is not recorded in the log (so view and check do not read it)
      const rel = path.relative(WORK, p);
      {
        let q = path.dirname(p);
        while (q !== WORK && !fs.existsSync(q)) q = path.dirname(q);
        if (!inWork(q))
          return no({
            do: a.do,
            arg: '',
            out: T(
              l,
              '(~/work 밖을 가리키는 폴더 링크라 못 써)',
              '(that folder is a link pointing outside ~/work, so I cannot write there)'
            ),
          });
      }
      try {
        if (fs.lstatSync(p).isSymbolicLink())
          return no({ do: a.do, arg: rel, out: T(l, '(바로가기 파일은 못 써)', '(cannot write to a symlink)') });
      } catch {}
      if (PRIV.test(a.body || '') || PRIV.test(a.neu || ''))
        return no({
          do: a.do,
          arg: rel,
          out: T(
            l,
            '(사용자 데이터·구글 토큰·키 파일은 다루지 않아. 그 줄 없이 써)',
            '(I do not handle user data, Google tokens or key files. Write it without that line)'
          ),
        });
      if (a.do === 'write') {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, a.body);
        return {
          do: 'write',
          arg: rel,
          out: T(l, `썼어(${a.body.split('\n').length}줄)`, `wrote (${a.body.split('\n').length} lines)`),
        };
      }
      let c;
      try {
        c = fs.readFileSync(p, 'utf8');
      } catch {
        return no({
          do: 'edit',
          arg: rel,
          out: T(l, '(그 파일이 없어: <write> 로 새로 써)', '(that file does not exist: create it with <write>)'),
        });
      }
      let i = a.old ? c.indexOf(a.old) : -1;
      if (i < 0 && a.old?.trim()) {
        const k = c.indexOf(a.old.trim());
        if (k >= 0) {
          i = k;
          a.old = a.old.trim();
          a.neu = a.neu.trim();
        }
      } // when only leading or trailing blank lines differ
      if (i < 0)
        return no({
          do: 'edit',
          arg: rel,
          out: T(
            l,
            '(바꿀 원래 글을 파일에서 못 찾음: 지금 파일 내용에서 그대로 옮겨 쓰거나 <write> 로 전체를 다시 써)',
            '(the original text to replace was not found in the file: copy it exactly from the current file content or rewrite the whole file with <write>)'
          ),
        });
      fs.writeFileSync(p, c.slice(0, i) + a.neu + c.slice(i + a.old.length));
      return {
        do: 'edit',
        arg: rel,
        out: T(
          l,
          `고쳤어(${a.old.split('\n').length}줄 -> ${a.neu.split('\n').length}줄)`,
          `edited (${a.old.split('\n').length} lines -> ${a.neu.split('\n').length} lines)`
        ),
      };
    }
    const q = a.arg.slice(0, a.do === 'run' ? 2000 : 300);
    if (a.do !== 'run' && seen.has(a.do + ' ' + q))
      return no({
        do: a.do,
        arg: q,
        out: T(
          l,
          '(이미 한 거야: 적어 둔 사실을 쓰거나 다른 걸 해)',
          '(you already did that: use the facts you noted or do something else)'
        ),
      });
    if (a.do === 'search') {
      const u = ((l === 'en' && d.SEARCH_EN) || d.NAVER) + encodeURIComponent(q.slice(0, 100));
      let fail = false;
      const pg = d.both
        ? await d
            .both(u, OUT)
            .catch(e => ((fail = true), { text: T(l, '(못 찾음: ', '(not found: ') + e.message + ')', blocks: [] }))
        : await Promise.all([
            d.pageText(u, OUT).catch(e => ((fail = true), T(l, '(못 찾음: ', '(not found: ') + e.message + ')')),
            d.reader(u).catch(() => ({ blocks: [] })),
          ]).then(([text, r]) => ({ text, blocks: r.blocks })); // both: fetch the same page once for text and links together (otherwise separately)
      const good = pg.blocks.filter(
          b => b.u && b.a?.length >= 8 && !/search\.naver|ader\.naver|duckduckgo\.com/.test(b.u)
        ),
        links = good
          .slice(0, 5)
          .map(b => `- ${b.a.slice(0, 60)} ${b.u}`)
          .join('\n');
      t.urls = [...(t.urls || []), ...good.slice(0, 5).map(b => b.u)].slice(-60); // links that were shown may be read
      return no(
        {
          do: 'search',
          arg: q,
          out: pg.text + (links && T(l, '\n읽을 만한 링크:\n', '\nLinks worth reading:\n') + links),
        },
        fail
      );
    }
    if (a.do === 'read') {
      const why = readWhy(t, q, l);
      let fail = !!why;
      const out = why
        ? T(l, '(못 읽음: ', '(could not read: ') + why + ')'
        : await d
            .pageText(q, OUT)
            .catch(e => ((fail = true), T(l, '(못 읽음: ', '(could not read: ') + e.message + ')'));
      return no({ do: 'read', arg: q, out }, fail);
    }
    if (t.kind !== 'make')
      return no({ do: 'run', arg: q, out: T(l, '(이 일에서는 명령을 안 써)', '(this job does not run commands)') });
    if (SUDO.test(q)) return { do: 'ask', arg: q, out: '' };
    if (PRIV.test(q))
      return no({
        do: 'run',
        arg: q,
        out: T(
          l,
          '(사용자 데이터·구글 토큰·키 파일은 다루지 않아)',
          '(I do not handle user data, Google tokens or key files)'
        ),
      });
    if (KILL.test(q))
      return no({
        do: 'run',
        arg: q,
        out: T(
          l,
          '(지우기·끄기 명령은 안 해. 다른 방법으로 하거나, 꼭 필요하면 <done> 에 사람에게 부탁할 일로 적어)',
          '(I do not run delete or shut-down commands. Do it another way, or if it is really needed, write it in <done> as something to ask the person)'
        ),
      });
    fs.mkdirSync(WORK, { recursive: true });
    const why = makeCheck(q, WORK, os.homedir(), l);
    if (why) return no({ do: 'run', arg: q, out: T(l, `(안 돌려: ${why})`, `(not running: ${why})`) });
    const box = await sandbox(['bash', '-c', q], d.port, WORK, d.DATA);
    if (!box)
      return no({
        do: 'run',
        arg: q,
        out: T(
          l,
          '(이 기기에서는 안전하게 가둔 칸(bwrap)을 못 만들어서 명령을 안 돌려. 사람에게 부탁하거나 스크립트 파일을 쓰는 것만 해)',
          '(this device cannot make the safe sandbox (bwrap), so I will not run commands. Ask the person, or only write the script file)'
        ),
      });
    const [cmd, args] = box;
    let failed = false;
    makeAt = Date.now(); // sandbox: a namespace with internet but no device server (pasta) + device files read-only and user data hidden (bwrap)
    const o = await new Promise(ok => {
      const ch = execFile(
        cmd,
        args,
        { cwd: WORK, timeout: 60000, env: { ...d.env, LUMI_MAKE_RUN: '1' }, maxBuffer: 4e6, detached: true },
        (e, so, se) => {
          mk.delete(ch.pid);
          makeAt = Date.now();
          try {
            process.kill(-ch.pid, 'SIGKILL');
          } catch {}
          failed = !!e;
          ok(
            `${so || ''}${se ? '\n[stderr]\n' + se : ''}${e ? (l === 'en' ? `\n[exit ${e.killed ? 'stopped after 60s' : 'code ' + (e.code ?? '?')}]` : `\n[종료 ${e.killed ? '60초 넘어 멈춤' : '코드 ' + (e.code ?? '?')}]`) : ''}`.trim() ||
              T(l, '(출력 없음, 성공)', '(no output, success)')
          );
        }
      );
      mk.add(ch.pid);
    });
    return no({ do: 'run', arg: q, out: clip(o, 4000, l) }, failed);
  }
  async function check(t) {
    // make check (big model): did it run after fixing, and does the last run result match the request
    const l = t.lang;
    const wi = t.log.findLastIndex(x => x.do === 'write' || x.do === 'edit'),
      ri = t.log.findLastIndex(x => x.do === 'run');
    if (ri < 0 || (wi >= 0 && wi > ri))
      return {
        ok: false,
        why: T(
          l,
          '(파일을 쓴 뒤 아직 실행해 보지 않았어. 실행해서 확인하고 끝내)',
          '(you have not run it since writing the file. Run it, check, then finish)'
        ),
      };
    const lr = t.log[ri],
      fp = wi >= 0 ? path.join(WORK, t.log[wi].arg) : '',
      src = fp ? clip(wread(t.log[wi].arg) ?? '', 3000, l) : '';
    const ci = {
        messages: [
          { role: 'system', content: SYS(l).check },
          {
            role: 'user',
            content: T(
              l,
              `부탁: ${t.ask || t.goal}\n\n파일 ${wi >= 0 ? t.log[wi].arg : '(없음)'}:\n${src}\n\n마지막 실행: ${lr.arg}\n결과:\n${clip(lr.out, OUT)}`,
              `Request: ${t.ask || t.goal}\n\nFile ${wi >= 0 ? t.log[wi].arg : '(none)'}:\n${src}\n\nLast run: ${lr.arg}\nResult:\n${clip(lr.out, OUT, l)}`
            ),
          },
        ],
        max_tokens: 1500,
      },
      v = d.big
        ? await d.big(ci, 'low').catch(() => '')
        : txt(await d.run(d.SMART, { ...ci, reasoning_effort: 'low' }).catch(() => null));
    const rest = v.split('\n').slice(1).join(' ').trim().slice(0, 300);
    if (/^\s*(?:통과|pass)/i.test(v)) return { ok: true, say: rest };
    return {
      ok: false,
      why: /^\s*(?:고침|fix)/i.test(v)
        ? T(
            l,
            `(검사 결과 부탁과 달라: ${rest} — 고쳐서 다시 실행해 봐)`,
            `(the check says it differs from the request: ${rest} — fix it and run it again)`
          )
        : '',
    };
  }
  async function work(t) {
    t.notes ||= [];
    t.n ||= 0;
    let bad = 0;
    const l = t.lang;
    for (; t.n < STEPS[t.kind]; t.n++) {
      if (t.status !== 'run') return; // the user asked to stop
      t.step = t.n + 1;
      save();
      const out = await step(t, bad >= 2),
        n = ((t.retry = 0), t.n),
        acts = parse(out),
        seen = done(t); // two blocked steps in a row make the big model go deeper
      const th = /(?:계획|생각|(?:^|\n)[ \t]*(?:Plan|Thought))\s*:\s*([^\n<]+)/i.exec(out);
      if (th) {
        if (!t.plan && /(?:계획|\bplan)\s*:/i.test(th[0])) t.plan = th[1].trim().slice(0, 300);
        else t.log.push({ do: 'think', arg: th[1].trim().slice(0, 200), out: '', n });
      }
      if (!acts.length) {
        if (++bad > 3) break;
        t.log.push({
          do: 'note',
          arg: '',
          out: T(
            l,
            `꼴이 틀렸어. 태그를 꼭 써. 네가 쓴 것: ${out.replace(/\s+/g, ' ').slice(0, 120)}`,
            `Wrong format. You must use the tags. What you wrote: ${out.replace(/\s+/g, ' ').slice(0, 120)}`
          ),
          n,
        });
        continue;
      }
      let fin = null,
        ran = false,
        failed = false;
      const look = acts.filter(a => a.do === 'search' || a.do === 'read').slice(0, 3); // search and read run together
      const got = new Map(await Promise.all(look.map(async a => [a, await tool(t, a, seen)])));
      for (const a of acts) {
        if (a.do === 'done') {
          fin = a;
          break;
        }
        if ((a.do === 'search' || a.do === 'read') && !got.has(a)) continue; // more than 3 were written
        const s = got.get(a) ?? (await tool(t, a, seen));
        if (!s) continue;
        s.n = n;
        if (s.do === 'ask') {
          // admin rights: write it in the terminal and stop (Enter and the password are for the person)
          d.termType(s.arg);
          t.status = 'ask';
          t.need = s.arg;
          t.n++;
          t.result = T(
            l,
            `"${t.goal}" 하다가 관리자 권한이 필요해서 멈췄어요. 터미널에 "${s.arg.slice(0, 80)}" 를 적어 뒀으니 엔터를 누르고 비밀번호를 넣어 주세요. 끝나면 "이어서 해"라고 말해 주세요.`,
            `I stopped while doing "${t.goal}" because it needs admin rights. I typed "${s.arg.slice(0, 80)}" in the terminal, so press Enter and type the password. When it is done, tell me "continue".`
          );
          t.log.push({ do: 'ask', arg: s.arg, out: T(l, '(사람에게 부탁함)', '(asked the person)'), n });
          return;
        }
        t.log.push(s);
        if (isBad(s)) failed = true;
        if (s.do === 'run') {
          ran = true;
          if (isBad(s)) break;
        } // if a run fails the remaining actions are skipped (fix first, then run again)
      }
      bad = failed ? bad + 1 : 0;
      save();
      if (t.kind === 'make' && (fin || (ran && !failed)) && (t.checks || 0) < 5) {
        // check when it wants to finish or the run went well: if it passes, done at once (so small fixes do not repeat forever)
        const c = await check(t);
        t.checks = (t.checks || 0) + 1;
        if (c.ok) {
          t.log.push({
            do: 'done',
            arg: (
              l === 'en'
                ? /[A-Za-z].*[A-Za-z].*[A-Za-z]/.test(fin?.arg || '') && !/[가-힣]/.test(fin.arg)
                : /[가-힣]/.test(fin?.arg || '')
            )
              ? fin.arg
              : c.say || fin?.arg,
            out: '',
            n,
          });
          t.n++;
          break;
        } // if the closing text leaks into the other language (English in Korean mode; Hangul or no letters in English mode), use the checker's words
        if (c.why) t.log.push({ do: 'note', arg: '', out: c.why, n });
        continue;
      }
      if (fin) {
        t.log.push({ ...fin, out: '', n });
        t.n++;
        break;
      }
    }
    if (t.status !== 'run') return;
    t.need = undefined; // the done mark is set after the result is fully written (pump)
    if (t.kind === 'make') {
      const fin = t.log.findLast(s => s.do === 'done')?.arg,
        files = [
          ...new Set(t.log.filter(s => (s.do === 'write' || s.do === 'edit') && s.arg && !isBad(s)).map(s => s.arg)),
        ];
      t.result = fin
        ? fin.replace(/[`*#]/g, '') +
          (files.length && !fin.includes('work')
            ? T(l, ` 파일은 ~/work/${files[0]} 에 있어요.`, ` The file is at ~/work/${files[0]}.`)
            : '')
        : files.length
          ? T(
              l,
              `"${(t.ask || t.goal).slice(0, 40)}" 만들었어요. 실행은 ~/work/${files[0]} 이에요.`,
              `I made "${(t.ask || t.goal).slice(0, 40)}". Run it with ~/work/${files[0]}.`
            )
          : T(
              l,
              `"${t.goal}" 일을 ${STEPS.make}단계까지 했지만 끝내지 못했어요.`,
              `I worked on "${t.goal}" for ${STEPS.make} steps but could not finish it.`
            );
      t.files = files;
      return;
    }
    // Research: a report plus a spoken summary from the facts the big model wrote down + the collected raw text (only a little raw text when there are many facts)
    const raw = t.log
      .filter(s => (s.do === 'search' || s.do === 'read') && !isBad(s))
      .map(s => `[${s.do === 'search' ? T(l, '검색', 'search') : T(l, '읽음', 'read')}: ${s.arg}]\n${s.out}`)
      .join('\n\n')
      .slice(-(t.notes.length >= 6 ? 5000 : 10000));
    const P = SYS(l).report,
      mem = d.memText() ? d.memText().replace(/\n/g, ' / ').slice(0, 600) : '';
    const ri = {
      messages: [
        { role: 'system', content: P.sys },
        {
          role: 'user',
          content: P.user({ goal: t.goal, ask: t.ask, now: kst(l) + '\n' + days(l), mem, notes: t.notes, raw }),
        },
      ],
      max_tokens: 3500,
    };
    let r = d.big
      ? await d.big(ri, 'low').catch(() => '')
      : await d.run(d.SMART, { ...ri, reasoning_effort: 'medium' }).then(txt, () => '');
    if (!r.trim())
      r = await d
        .run(d.MODEL, {
          messages: [
            { role: 'system', content: P.sys },
            {
              role: 'user',
              content: P.user({ goal: t.goal, ask: t.ask, now: kst(l), mem, notes: t.notes, raw: raw.slice(-6000) }),
            },
          ],
          max_tokens: 2500,
          temperature: 0.2,
          chat_template_kwargs: { enable_thinking: false },
        })
        .then(txt, () => ''); // if the big model is stuck or returns nothing, try the fast model once more (so a job that finished all 8 steps is not lost just for lacking a report)
    const title = (/(?:제목|Subject)\s*:\s*(.+)/i.exec(r)?.[1] || t.goal).trim().slice(0, 60),
      sum = (/(?:요약|Summary)\s*:\s*([\s\S]+?)\n\s*(?:본문|Body)/i.exec(r)?.[1] || '').trim(),
      body = (/(?:본문|Body)\s*:\s*([\s\S]+)/i.exec(r)?.[1] || r).replace(/\*\*|^#+\s*/gm, '').trim(); // strip markdown symbols
    if (!body) throw new Error(T(l, '보고서를 못 썼어요', 'I could not write the report'));
    let where = await d
      .gdoc(`${T(l, '로봇 보고서', 'Robot report')} - ${title}`, `${title}\n\n${sum}\n\n${body}`)
      .catch(() => null);
    if (where)
      where = T(
        l,
        `드라이브 '로봇' 폴더에 "${where}" 문서로 남겼어요.`,
        `Saved to the 'Robot' folder on Drive as "${where}".`
      );
    else {
      const f = path.join(WORK, T(l, '보고서', 'reports'), `${title.replace(/[\\/:*?"<>|]/g, ' ')}.txt`);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      if (!inWork(path.dirname(f)))
        throw new Error(T(l, '보고서 폴더가 ~/work 밖을 가리켜요', 'The reports folder points outside ~/work'));
      fs.writeFileSync(f, `${title}\n\n${sum}\n\n${body}\n`);
      where = T(l, `기기 ~/work/보고서 에 저장했어요.`, `Saved on the device in ~/work/reports.`);
      t.files = [path.relative(WORK, f)];
    }
    const gist =
      sum ||
      body
        .replace(/^.*\n/, '')
        .replace(/\s+/g, ' ')
        .match(/^.{20,220}?[.!?。](?=\s|$)|^.{1,220}/)?.[0]
        ?.trim(); // if no summary line was written, the first sentence of the body (so it does not just repeat the request)
    t.result = `${gist || T(l, `"${t.goal}" 정리했어요.`, `I put together "${t.goal}".`)} ${where}`;
    t.title = title;
  }

  return {
    add,
    pump,
    fromMake: req => {
      // was this request sent by a make script? (checked once per connection). If the connection's owner is not found while make is running, refuse (a script that sends and exits immediately)
      if ((!mk.size && Date.now() - makeAt > 120000) || process.platform !== 'linux') return false;
      const k = req.socket;
      if (seen.has(k)) return seen.get(k); // only look while make is running and for 2 minutes after: it scans every fd in /proc for each connection, and doing it forever would slow every request of the screen app (leftover processes are killed as a group when make ends)
      const ps = peerPids(k.localPort, k.remotePort);
      let v = ps.length ? false : mk.size > 0;
      for (let p of ps)
        for (let i = 0; p > 1 && i < 40 && !v; i++, p = ppidOf(p))
          v = mk.has(p) || !!procRead(`/proc/${p}/environ`)?.includes(MARK + '\0');
      seen.set(k, v);
      return v;
    },
    list: () =>
      list.map(({ log, notes, urls, free, ...t }) => ({
        ...t,
        max: STEPS[t.kind],
        steps: t.n || 0,
        last: (s => (s ? `${s.do} ${s.arg.slice(0, 60)}` : ''))(log.findLast(s => s.do !== 'think' && s.do !== 'note')),
      })),
    seen: id => {
      for (const t of list) if (!id || t.id === id) t.seen = true;
      save();
    },
    stop: (q, lang) => {
      let n = 0;
      for (const t of list)
        if (['wait', 'run', 'ask'].includes(t.status) && (!q || t.goal.includes(q))) {
          t.status = 'fail';
          t.result = T(lg(lang, t), '그만했어요.', 'Stopped.');
          t.seen = true;
          n++;
        }
      save();
      return n;
    }, // lang: default is the job's lang
    ctx: lang => {
      // results from web text are mixed in, so < > become ‹ › and each job is cut at 300 characters (the fence for outside text is in the caller chat.mjs)
      const U = x =>
        String(x ?? '')
          .replace(/</g, '‹')
          .replace(/>/g, '›')
          .slice(0, 300); // for the AI: the jobs now in hand ("how did that job go?") · lang: default d.lang()
      const L = lg(lang);
      const l = list.filter(t => Date.now() - (t.end || t.at) < 864e5 * 2).slice(-5);
      return L === 'en'
        ? l
            .map(
              t =>
                `"${U(t.goal)}" — ${{ wait: 'waiting', run: `running (step ${t.step || 0}/${STEPS[t.kind]})`, ask: 'stopped: admin command needed ' + U(t.need), done: 'done: ' + U(t.result), fail: 'failed: ' + U(t.result) }[t.status]}`
            )
            .join(' / ')
        : l
            .map(
              t =>
                `"${U(t.goal)}" — ${{ wait: '기다리는 중', run: `하는 중(${t.step || 0}/${STEPS[t.kind]}단계)`, ask: '멈춤: 관리자 명령 필요 ' + U(t.need), done: '끝남: ' + U(t.result), fail: '못 함: ' + U(t.result) }[t.status]}`
            )
            .join(' / ');
    },
  };
}
