// 오픈소스·라이선스 의무 점검(이미지를 굽지 않고 build.sh·customize.sh·release.sh·안내문을 글로 확인): node os/legal.test.cjs
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const R = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const build = R('build.sh'), cust = R('customize.sh'), rel = R('release.sh');
// 1. 꾸러미 copyright 는 지우지 않는다(GPL·MIT 등이 사본 동봉을 요구): doc 는 빼되 copyright 만 다시 넣고, 그 순서(뒤에 쓴 규칙이 이김)
const ex = build.indexOf("path-exclude=/usr/share/doc/*'"), inc = build.indexOf("path-include=/usr/share/doc/*/copyright'");
ok(ex > 0 && inc > ex, 'build.sh: doc 제외 뒤에 copyright 포함이 있어야 함');
ok(!/rm\s+-[a-z]*r[a-z]*f?\s+[^\n]*usr\/share\/doc/.test(cust), 'customize.sh 가 /usr/share/doc 를 지우면 안 됨');
// 2. 안내문이 이미지(/usr/share/doc/lumi)·부팅 칸(LICENSES.txt)·앱 묶음(OTA)에 들어간다
for (const f of ['SOURCE-OFFER.txt', 'THIRD-PARTY.txt', 'NOTICE', 'LICENSES.txt']) ok(fs.existsSync(path.join(__dirname, 'legal', f)), `legal/${f} 없음`);
ok(/usr\/share\/doc\/lumi/.test(cust) && /packages\.txt/.test(cust) && /source:Version/.test(cust), 'customize.sh: 꾸러미 목록(소스 버전 포함)을 /usr/share/doc/lumi 에');
ok((cust.match(/legal\/LICENSES\.txt/g) || []).length >= 2, 'pi·radxa 부팅 칸에 LICENSES.txt');
ok(/LICENCE\.broadcom/.test(cust), 'Broadcom 라이선스 파일 확인');
ok(/THIRD-PARTY\.txt SOURCE-OFFER\.txt NOTICE \|/.test(rel) && /cp os\/legal\/THIRD-PARTY\.txt/.test(rel), 'release.sh: 묶음 맨 위에 THIRD-PARTY·SOURCE-OFFER·NOTICE');
// 3. 안내문 내용: 서면 제공(3년·연락처·주소), 제3자 라이선스 전문, NOTICE 가 제3자를 제한하지 않음
const off = R('legal/SOURCE-OFFER.txt'), third = R('legal/THIRD-PARTY.txt'), notice = R('legal/NOTICE'), root = fs.readFileSync(path.join(__dirname, '../../NOTICE'), 'utf8');
ok(/three \(3\)\s+years/.test(off) && /contact@avenpa\.com/.test(off) && /https:\/\/lumi\.avenpa\.com\/os\/licenses/.test(off) && /snapshot\.debian\.org/.test(off) && /archive\.raspberrypi\.com/.test(off), '서면 제공 안내 항목');
ok(/3년/.test(off) && /contact@avenpa\.com/.test(off), '서면 제공 한국어');
ok(/libvterm/.test(third) && /nlohmann/.test(third) && /Permission is hereby granted/.test(third) && /Niels Lohmann/.test(third) && /Paul Evans/.test(third), 'THIRD-PARTY: 정적으로 묶은 MIT 코드의 저작권·허락문');
for (const [nm, t] of [['legal/NOTICE', notice], ['NOTICE', root]]) ok(/does NOT cover third-party free software/.test(t) && /nothing in this notice restricts/i.test(t.replace(/\s+/g, ' ')), `${nm}: Lumi 라이선스가 제3자를 제한하지 않는다는 문장`);
ok(/Apache License, Version 2\.0/.test(root) && /Apache License, Version 2\.0/.test(notice), '루트·이미지 NOTICE 가 Lumi 의 라이선스(Apache-2.0)를 밝힌다');
// 4. 소스 모으기 도구가 있다
ok(fs.existsSync(path.join(__dirname, 'tools/sources.sh')) && fs.existsSync(path.join(__dirname, 'tools/sources.mjs')), 'tools/sources.sh');
console.log(`legal ok (${n})`);
