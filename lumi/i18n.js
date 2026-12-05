// 두 언어(ko 기본, en). 다른 스크립트보다 먼저(app.js 전에) 읽힌다. 글은 L(ko, en) 한 줄로, 정적 HTML 은 data-en / data-en-ph / data-en-aria / data-en-title 속성으로.
// 처음 언어: localStorage['lumi-lang'] -> 쿠키 lang -> 브라우저 언어. 설정(setup.lang)이 정해지면 그게 이기고 apps.js 가 set() 으로 맞춘다.
(() => {
  const ok = l => l === 'ko' || l === 'en' ? l : '';
  const ls = (() => { try { return ok(localStorage.getItem('lumi-lang')); } catch { return ''; } })();
  const ck = ok((/(?:^|;\s*)lang=(ko|en)(?:;|$)/.exec(document.cookie) || [])[1]);
  const ATTRS = [['enPh', 'koPh', 'placeholder'], ['enAria', 'koAria', 'aria-label'], ['enTitle', 'koTitle', 'title']], SEL = '[data-en],[data-en-ph],[data-en-aria],[data-en-title]';
  const I = window.I18N = {
    lang: ls || ck || (/^en/i.test(navigator.language || '') ? 'en' : 'ko'),
    explicit: !!(ls || ck), // 사용자가 골랐던 언어가 있나(브라우저 언어로 짐작한 게 아니라)
    get loc() { return this.lang === 'en' ? 'en-US' : 'ko-KR'; }, // toLocale*String 에 넣는 값
    time(d, o = { hour: 'numeric', minute: '2-digit' }) { return new Date(d).toLocaleTimeString(this.loc, o).replace(/ /g, ' '); }, // 영어는 "3:05 PM"
    date(d, o) { return new Date(d).toLocaleDateString(this.loc, o); },
    set(l) {
      l = ok(l); if (!l) return;
      this.lang = l; this.explicit = true; try { localStorage.setItem('lumi-lang', l); } catch {}
      this.apply(document); dispatchEvent(new CustomEvent('lumi-lang', { detail: l })); // 다시 그려야 하는 화면은 이 이벤트로
    },
    apply(root = document) {
      const en = this.lang === 'en';
      if (root === document) document.documentElement.lang = this.lang;
      const all = root.querySelectorAll ? [...(root.matches?.(SEL) ? [root] : []), ...root.querySelectorAll(SEL)] : [];
      for (const e of all) {
        for (const [key, ko, attr] of ATTRS) { // 처음 한국어 값은 data-ko* 에 적어 두고 한국어로 돌아갈 때 쓴다
          if (e.dataset[key] == null) continue;
          if (e.dataset[ko] == null) e.dataset[ko] = e.getAttribute(attr) ?? '';
          e.setAttribute(attr, en ? e.dataset[key] : e.dataset[ko]);
        }
        if (e.dataset.en == null) continue;
        // 글: 자식 요소가 없으면 통째로, 있으면(아이콘 옆 글자 등) 비어 있지 않은 첫 글자 마디만 바꾼다
        const n = e.children.length ? [...e.childNodes].find(x => x.nodeType === 3 && x.data.trim()) : e.firstChild || e.appendChild(document.createTextNode(''));
        if (!n || n.nodeType !== 3) continue;
        if (e.dataset.ko == null) e.dataset.ko = n.data;
        const [, a = '', , z = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(e.dataset.ko) || [];
        n.data = en ? a + e.dataset.en + z : e.dataset.ko;
      }
    },
  };
  window.L = (ko, en) => I.lang === 'en' && en != null ? en : ko;
  const go = () => I.lang === 'en' && I.apply(document); // 한국어면 HTML 이 이미 한국어라 할 일이 없다
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', go) : go();
})();
