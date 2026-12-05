#!/bin/bash
# 감시(guard)의 OS 부분 깔기(osApply)를 root 로 시험한다: os/tools/guard-test.sh  (sudo 필요, 30초쯤)
# 호스트는 안 바뀐다: 이 서버의 / 위에 겹친 파일 시스템(overlay, 위층은 임시 폴더)을 새 마운트 칸(unshare -m)에서 chroot 해서 돌린다.
# 보는 것: 서버가 남긴 묶음($D/os-part.*)의 서명·sha256 확인 · 바꿔치기·링크·다른 기기 종류·다른 버전·다른 키 거절 · 틀린 sudoers/sshd 설정이면 전부 되돌리기
# (이 서버의 sudo 가 Debian 것과 달라 repo 의 sudoers.d/lumi 를 그대로는 못 쓴다: 시험용 한 줄짜리를 쓴다)
set -euo pipefail; cd "$(dirname "$0")/.."; X=$(mktemp -d /dev/shm/guard-test.XXXXXX); mkdir $X/up $X/wk $X/root; cp files/usr/lib/lumi/guard $X/guard
printf '# test\nDefaults:lumi timestamp_timeout=0\n' > $X/sudoers-lumi
cat > $X/test.sh <<'EOT'
#!/bin/bash
# guard 의 osApply 를 겹친 파일 시스템(overlay) 안에서 root 로 시험: 호스트는 안 바뀐다
cd /tmp; sed '/^mkdir -p -m 700/,$d' /gt/guard > /tmp/fn.sh; source /tmp/fn.sh
mkdir -p /run/sshd /usr/lib/lumi $D $O; openssl genpkey -algorithm ed25519 -out /tmp/k.pem 2>/dev/null; openssl pkey -in /tmp/k.pem -pubout -out /usr/lib/lumi/update.pub
export LUMI_UPDATE=http://127.0.0.1:9/latest.json; fail=0
mk() { # $1 버전  $2 기기 종류  (os/ 는 /tmp/b/os 에 미리)
  tar -czf $D/os-part.tgz -C /tmp/b os; local sha; sha=$(sha256sum < $D/os-part.tgz | cut -d' ' -f1)
  printf 'lumi-update-v2\n%s\n%s\n%s' "$1" "$sha" "$2" > /tmp/m; local sig; sig=$(openssl pkeyutl -sign -inkey /tmp/k.pem -rawin -in /tmp/m | base64 -w0)
  printf '{"version":"%s","sha256":"%s","arch":"%s","sig2":"%s"}' "$1" "$sha" "$2" "$sig" > $D/os-part.json; }
t() { if eval "$2"; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi; }
echo "기준 cfgOk=$(cfgOk) arch=$ARCH"
# A: 멀쩡한 묶음
rm -rf /tmp/b; mkdir -p /tmp/b/os/etc/sudoers.d; cp /gt/sudoers-lumi /tmp/b/os/etc/sudoers.d/lumi; chmod 440 /tmp/b/os/etc/sudoers.d/lumi; echo A=1 > /tmp/b/os/etc/lumi-a.conf; mk 9.9.1 $ARCH
out=$(osApply 9.9.1 2>&1); echo "  A: $out"
t "A 깔림" '[ -f /etc/lumi-a.conf ] && cmp -s /gt/sudoers-lumi /etc/sudoers.d/lumi && [ "$(stat -c %a:%U /etc/sudoers.d/lumi)" = 440:root ]'
t "A applied 적고 묶음 지움" '[ "$(cat $O/applied)" = 9.9.1 ] && [ ! -e $D/os-part.tgz ] && [ ! -e $D/os-part.json ]'
# B: 묶음을 바꿔치기(sha 안 맞음) -> 네트워크로 넘어가 실패
echo B=1 > /tmp/b/os/etc/lumi-b.conf; mk 9.9.2 $ARCH; echo junk >> $D/os-part.tgz
out=$(osApply 9.9.2 2>&1); echo "  B: $out"
t "B 안 깔림" '[ ! -e /etc/lumi-b.conf ] && [ "$(cat $O/applied)" = 9.9.1 ] && grep -q "받기·확인 실패" <<<"$out"'
# C: 틀린 sudoers -> 전부 되돌림
rm -f /tmp/b/os/etc/lumi-b.conf; echo 'this is not sudoers !!' > /tmp/b/os/etc/sudoers.d/lumi; echo C=1 > /tmp/b/os/etc/lumi-c.conf; echo A=2 > /tmp/b/os/etc/lumi-a.conf; mk 9.9.3 $ARCH
out=$(osApply 9.9.3 2>&1); echo "  C: $out"
t "C 되돌림" 'cmp -s /gt/sudoers-lumi /etc/sudoers.d/lumi && [ ! -e /etc/lumi-c.conf ] && [ "$(cat /etc/lumi-a.conf)" = A=1 ] && grep -q "되돌림" <<<"$out" && visudo -c -q'
t "C applied 는 적음(다시 안 함)" '[ "$(cat $O/applied)" = 9.9.3 ]'
# D: 틀린 sshd 설정 -> 되돌림(호스트 키가 있어 기준이 통과일 때만 뜻이 있다)
cp /gt/sudoers-lumi /tmp/b/os/etc/sudoers.d/lumi; chmod 440 /tmp/b/os/etc/sudoers.d/lumi; rm -f /tmp/b/os/etc/lumi-c.conf; echo A=1 > /tmp/b/os/etc/lumi-a.conf; mkdir -p /tmp/b/os/etc/ssh/sshd_config.d; echo 'NoSuchOptionAtAll yes' > /tmp/b/os/etc/ssh/sshd_config.d/zz-lumi-test.conf; mk 9.9.4 $ARCH
base=$(cfgOk); out=$(osApply 9.9.4 2>&1); echo "  D(기준 $base): $out"
if (( base & 2 )); then echo "skip D (이 서버 sshd -t 가 원래 실패)"; else t "D 되돌림" '[ ! -e /etc/ssh/sshd_config.d/zz-lumi-test.conf ] && grep -q "되돌림" <<<"$out" && sshd -t'; fi
# E: 링크는 안 본다
rm -rf /tmp/b/os/etc/ssh; echo E=1 > /tmp/b/os/etc/lumi-e.conf; mk 9.9.5 $ARCH; mv $D/os-part.tgz /tmp/real.tgz; ln -s /tmp/real.tgz $D/os-part.tgz
out=$(osApply 9.9.5 2>&1); echo "  E: $out"
t "E 링크 묶음 안 씀" '[ ! -e /etc/lumi-e.conf ] && [ "$(cat $O/applied)" = 9.9.4 ]'
rm -f $D/os-part.tgz
# F: 다른 기기 종류 · G: 다른 버전
mk 9.9.6 other; out=$(osApply 9.9.6 2>&1); t "F 다른 기기 종류 안 깜" '[ ! -e /etc/lumi-e.conf ] && [ "$(cat $O/applied)" = 9.9.4 ]'
mk 9.9.7 $ARCH; out=$(osApply 9.9.8 2>&1); t "G 버전이 다르면 안 깜" '[ ! -e /etc/lumi-e.conf ] && [ "$(cat $O/applied)" = 9.9.4 ]'
# H: 서명이 다른 키
openssl genpkey -algorithm ed25519 -out /tmp/k.pem 2>/dev/null; mk 9.9.9 $ARCH; out=$(osApply 9.9.9 2>&1); t "H 다른 키 서명 안 깜" '[ ! -e /etc/lumi-e.conf ] && [ "$(cat $O/applied)" = 9.9.4 ]'
# I: 이미 깐 버전은 아무것도 안 함
out=$(osApply 9.9.4 2>&1); t "I 이미 깐 버전" '[ -z "$out" ]'
# J: 깔린 것보다 옛 버전(서명은 맞음)은 안 깐다
rm -rf /tmp/b/os; mkdir -p /tmp/b/os/etc; echo J=1 > /tmp/b/os/etc/lumi-j.conf; openssl pkey -in /tmp/k.pem -pubout -out /usr/lib/lumi/update.pub; mk 9.9.3 $ARCH; out=$(osApply 9.9.3 2>&1); t "J 옛 버전 안 깜" '[ ! -e /etc/lumi-j.conf ] && [ "$(cat $O/applied)" = 9.9.4 ] && [ -z "$out" ]'
mk 9.9.10 $ARCH; out=$(osApply 9.9.10 2>&1); t "J 새 버전은 깜(9.9.10 > 9.9.4)" '[ -e /etc/lumi-j.conf ] && [ "$(cat $O/applied)" = 9.9.10 ]'
# K: 저장소에서 받은 sudoers.d 는 644 일 수 있다(git 은 실행 비트만 지킴) -> 440 으로 깔고 되돌리지 않는다. 옆 이름(.lumi-new)이 남지 않는다
rm -rf /tmp/b/os; mkdir -p /tmp/b/os/etc/sudoers.d; printf '# k\nDefaults:lumi timestamp_timeout=0\n' > /tmp/b/os/etc/sudoers.d/lumi; chmod 644 /tmp/b/os/etc/sudoers.d/lumi; echo K=1 > /tmp/b/os/etc/lumi-k.conf; mk 9.9.11 $ARCH
out=$(osApply 9.9.11 2>&1); t "K sudoers 644 도 440 으로 깔림" '[ -e /etc/lumi-k.conf ] && [ "$(stat -c %a /etc/sudoers.d/lumi)" = 440 ] && grep -q "^# k" /etc/sudoers.d/lumi && [ "$(cat $O/applied)" = 9.9.11 ] && [ -z "$(find /etc -name "*.lumi-new" 2>/dev/null)" ]'
# L: 서명은 맞는데 풀리지 않는 묶음(디스크 참 흉내) -> applied 를 안 적어 다음에 다시
echo junk > $D/os-part.tgz; sha=$(sha256sum < $D/os-part.tgz | cut -d' ' -f1); printf 'lumi-update-v2\n%s\n%s\n%s' 9.9.12 "$sha" "$ARCH" > /tmp/m
printf '{"version":"9.9.12","sha256":"%s","arch":"%s","sig2":"%s"}' "$sha" "$ARCH" "$(openssl pkeyutl -sign -inkey /tmp/k.pem -rawin -in /tmp/m | base64 -w0)" > $D/os-part.json
out=$(osApply 9.9.12 2>&1); t "L 안 풀리면 applied 안 적음" '[ "$(cat $O/applied)" = 9.9.11 ] && grep -q "풀기 실패" <<<"$out"'
# ---- 감시 고리(되돌리기 판단): 가짜 curl·systemctl·sleep 을 PATH 앞에 두고 진짜 guard 를 몇 바퀴 돌린다
mkdir -p /tmp/stub /opt/lumi/releases/1.0.0 /opt/lumi/releases/2.0.0 /opt/lumi/factory; echo 1.0.0 > /opt/lumi/releases/1.0.0/VERSION; echo 2.0.0 > /opt/lumi/releases/2.0.0/VERSION; : > /etc/lumi.conf
cat > /tmp/stub/curl <<'S'
#!/bin/bash
# /api/sys 만 흉내: /tmp/srv 에 적힌 버전으로 답하고, 없으면 실패. 그 밖(업데이트 주소)은 실패
case "$*" in *127.0.0.1:8790/api/sys*) [ -s /tmp/srv ] && { printf '{"version":"%s","night":false}' "$(cat /tmp/srv)"; exit 0; }; exit 7;; *) exit 7;; esac
S
cat > /tmp/stub/systemctl <<'S'
#!/bin/bash
# show lumi-face -p NRestarts: /tmp/face 의 수를 내고 /tmp/facestep 만큼 올린다(계속 죽는 화면 프로그램 흉내). 나머지는 적기만
case "$*" in *MainPID*) echo 4242; exit 0;; esac
if [ "$1" = show ]; then n=$(cat /tmp/face 2>/dev/null || echo 0); echo "$n"; echo $(( n + $(cat /tmp/facestep 2>/dev/null || echo 0) )) > /tmp/face; else echo "systemctl $*" >> /tmp/sc.log; fi
S
cat > /tmp/stub/ss <<'S'
#!/bin/bash
# 8790 을 쥔 프로세스: 보통은 lumi.service 의 MainPID(4242), /tmp/fake 가 있으면 다른 프로세스(가짜 서버)
[ -e /tmp/fake ] && p=999 || p=4242; echo "LISTEN 0 511 127.0.0.1:8790 0.0.0.0:* users:((\"node\",pid=$p,fd=21))"
S
cat > /tmp/stub/sleep <<'S'
#!/bin/bash
# 감시의 "while sleep 10": 정한 바퀴 수만 돌고 끝낸다(기다리지 않는다)
n=$(cat /tmp/laps 2>/dev/null || echo 0); [ "$n" -le 0 ] && exit 1; echo $(( n - 1 )) > /tmp/laps
S
chmod +x /tmp/stub/*
lap() { # $1 바퀴 수  $2 서버가 답할 버전(빈칸 = 죽음)  $3 화면 프로그램이 한 번 물을 때마다 늘어나는 다시 뜬 횟수  $4 pending 이 생긴 지 몇 초
  mkdir -p $G; : > $G/bad; : > /tmp/sc.log; echo 5 > /tmp/face; echo "$3" > /tmp/facestep; echo "$1" > /tmp/laps; printf '%s' "$2" > /tmp/srv; echo 2.0.0 > $O/applied
  ln -sfn /opt/lumi/releases/2.0.0 /opt/lumi/current; printf '{"prev":"%s","next":"2.0.0"}' "${PREV:-/opt/lumi/releases/1.0.0}" > $D/pending.json; touch -d "$4 seconds ago" $D/pending.json
  PATH=/tmp/stub:$PATH bash /gt/guard 2>&1; }
out=$(lap 2 2.0.0 0 25); t "고리 1 새 버전 정상(20초 지켜본 뒤)" '[ ! -e $D/pending.json ] && [ ! -s $G/bad ] && [ "$(readlink /opt/lumi/current)" = /opt/lumi/releases/2.0.0 ] && grep -q "2.0.0 정상" <<<"$out"'
out=$(lap 1 2.0.0 0 3); t "고리 2 아직 20초 전이면 기다린다" '[ -e $D/pending.json ] && [ ! -s $G/bad ] && ! grep -q "정상" <<<"$out"'
out=$(lap 3 2.0.0 5 3); t "고리 3 서버는 떴는데 화면 프로그램이 계속 죽으면 되돌린다" '[ ! -e $D/pending.json ] && grep -qx 2.0.0 $G/bad && [ "$(readlink /opt/lumi/current)" = /opt/lumi/releases/1.0.0 ] && grep -q "화면 프로그램이 계속 죽음" <<<"$out" && grep -q "restart lumi" /tmp/sc.log'
out=$(lap 2 2.0.0 1 25); t "고리 4 업데이트 때 한두 번 다시 뜨는 건 정상" '[ ! -e $D/pending.json ] && [ ! -s $G/bad ] && [ "$(readlink /opt/lumi/current)" = /opt/lumi/releases/2.0.0 ]'
out=$(lap 2 "" 0 100); t "고리 5 90초 넘게 안 뜨면 되돌린다" '[ ! -e $D/pending.json ] && grep -qx 2.0.0 $G/bad && [ "$(readlink /opt/lumi/current)" = /opt/lumi/releases/1.0.0 ] && grep -q "안 뜸" <<<"$out"'
out=$(lap 2 1.0.0 0 40); t "고리 6 옛 버전이 답하면 아직 안 뜬 것(90초 전이면 기다림)" '[ -e $D/pending.json ] && [ ! -s $G/bad ]'
rm -f $D/pending.json; : > /tmp/sc.log; echo 4 > /tmp/laps; : > /tmp/srv; out=$(PATH=/tmp/stub:$PATH bash /gt/guard 2>&1); t "고리 7 켠 직후 서버가 늦게 떠도 바로 다시 켜지 않는다" '! grep -q "restart lumi" /tmp/sc.log && ! grep -q "다시 켬" <<<"$out"'
touch /tmp/fake; out=$(lap 2 2.0.0 0 100); rm -f /tmp/fake; t "고리 8 lumi 의 다른 프로세스가 8790 에서 새 버전인 척해도 되돌린다" '[ ! -e $D/pending.json ] && grep -qx 2.0.0 $G/bad && [ "$(readlink /opt/lumi/current)" = /opt/lumi/releases/1.0.0 ]'
out=$(PREV=/opt/lumi/releases/.. lap 2 "" 0 100); t "고리 9 pending 의 prev 가 releases/.. 이면 믿지 않는다" '[ ! -e $D/pending.json ] && [ "$(readlink /opt/lumi/current)" = /opt/lumi/releases/2.0.0 ] && grep -q "모양이 이상함" <<<"$out"'
mkdir -p /opt/lumi/current.new; out=$(lap 2 "" 0 100); rmdir /opt/lumi/current.new 2>/dev/null; t "고리 10 lumi 가 current.new 폴더를 미리 둬도 되돌린다" '[ "$(readlink /opt/lumi/current)" = /opt/lumi/releases/1.0.0 ] && grep -q "안 뜸" <<<"$out"'
mv /opt/lumi/releases/2.0.0/VERSION /tmp/V2; mkfifo /opt/lumi/releases/2.0.0/VERSION; out=$(lap 2 2.0.0 0 25 2>&1); rm -f /opt/lumi/releases/2.0.0/VERSION; mv /tmp/V2 /opt/lumi/releases/2.0.0/VERSION; t "고리 11 VERSION 이 FIFO 여도 guard 가 안 멈춘다(멈추면 이 시험이 끝나지 않는다)" 'grep -q "2.0.0 정상" <<<"$out"'
echo "fail=$fail"
EOT
sudo unshare -m bash -c "mount -t overlay overlay -o lowerdir=/,upperdir=$X/up,workdir=$X/wk $X/root && mount -t tmpfs tmpfs $X/root/tmp && mount -t proc proc $X/root/proc && mount --bind /dev $X/root/dev && mkdir -p $X/root/gt && mount --bind $X $X/root/gt && chroot $X/root /bin/bash /gt/test.sh" > $X/out.txt 2>&1 || true
cat $X/out.txt; r=1; grep -q '^fail=0$' $X/out.txt && r=0; sudo rm -rf --one-file-system "$X"; [ $r = 0 ] && echo "guard-test ok"; exit $r
