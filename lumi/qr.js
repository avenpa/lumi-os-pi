// QR 코드: 로봇 화면에 띄워 폰 카메라로 찍게 한다("구글 연결", "구글 포토 고르기"). 바이트 모드, 오류 정정 L, 버전 1~5(106바이트까지).
// shortcut: 블록이 하나인 버전만(짧은 주소용). 더 긴 글이 필요해지면 블록 나누기(버전 6+)를 더한다
function qr(text, mask) { // -> 칸 배열 m[y][x] (true = 검정). mask 를 안 주면 벌점이 가장 낮은 것
  const data = [...new TextEncoder().encode(text)], CAP = [[19, 7], [34, 10], [55, 15], [80, 20], [108, 26]]; // 버전별 [데이터, 정정] 코드워드 수
  const v = CAP.findIndex(([n]) => n * 8 >= 12 + data.length * 8) + 1;
  if (!v) throw new Error(L('QR 에 넣기엔 너무 길어요', 'Too long for a QR code'));
  const [nd, ne] = CAP[v - 1], N = 17 + 4 * v;
  // 비트: 모드(0100) + 길이(8) + 글 + 끝(0000, 자리 있는 만큼) -> 바이트로 맞추고 EC 11 로 채움
  let bits = '0100' + data.length.toString(2).padStart(8, '0') + data.map(b => b.toString(2).padStart(8, '0')).join('');
  bits += '0'.repeat(Math.min(4, nd * 8 - bits.length)); bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0');
  const cw = bits.match(/.{8}/g).map(b => parseInt(b, 2));
  for (let i = 0; cw.length < nd; i++) cw.push(i % 2 ? 0x11 : 0xec);
  // 리드-솔로몬 정정 코드워드: GF(256), 원시 다항식 0x11d
  const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; };
  const div = Array(ne).fill(0); div[ne - 1] = 1;
  for (let i = 0, r = 1; i < ne; i++, r = mul(r, 2)) for (let j = 0; j < ne; j++) div[j] = mul(div[j], r) ^ (div[j + 1] || 0);
  const ecc = Array(ne).fill(0);
  for (const b of cw) { const f = b ^ ecc.shift(); ecc.push(0); div.forEach((c, i) => ecc[i] ^= mul(c, f)); }
  const all = [...cw, ...ecc];
  // 고정 무늬: 타이밍 줄, 찾기 무늬 3개(+흰 테두리), 정렬 무늬(버전 2+), 형식 정보 자리
  const m = Array.from({ length: N }, () => Array(N).fill(false)), fn = m.map(r => r.map(() => false));
  const set = (x, y, on) => { m[y][x] = on; fn[y][x] = true; };
  for (let i = 0; i < N; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [N - 4, 3], [3, N - 4]])
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < N && y >= 0 && y < N) set(x, y, d !== 2 && d !== 4);
    }
  if (v > 1) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(N - 7 + dx, N - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  const format = k => { // 정정 L(01) + 마스크 3비트 -> BCH(15,5), 찾기 무늬 옆 두 곳
    const d = 1 << 3 | k; let r = d; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = (d << 10 | r) ^ 0x5412, bit = i => (b >>> i & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(N - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, N - 15 + i, bit(i));
    set(8, N - 8, true); // 늘 검정인 칸
  };
  format(0);
  // 데이터: 오른쪽 아래부터 두 줄씩 지그재그(6번 세로줄은 건너뜀)
  let i = 0;
  for (let right = N - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < N; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? N - 1 - vert : vert;
      if (!fn[y][x] && i < all.length * 8) { m[y][x] = (all[i >>> 3] >>> (7 - (i & 7)) & 1) === 1; i++; }
    }
  }
  const MASK = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => ((x / 3 | 0) + (y / 2 | 0)) % 2,
    (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
  const flip = k => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (!fn[y][x] && MASK[k](x, y) === 0) m[y][x] = !m[y][x]; };
  const score = () => { // 벌점(규칙 1·2·4): 같은 색 5칸 넘게 이어짐, 2x2 덩어리, 검정 비율
    let s = 0, dark = 0;
    for (let a = 0; a < N; a++) for (const row of [true, false]) {
      let run = 0, prev = null;
      for (let b = 0; b < N; b++) { const c = row ? m[a][b] : m[b][a]; if (c === prev) { if (++run === 5) s += 3; else if (run > 5) s++; } else { run = 1; prev = c; } }
    }
    for (let y = 0; y < N - 1; y++) for (let x = 0; x < N - 1; x++) { const c = m[y][x]; if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) s += 3; }
    for (const r of m) for (const c of r) dark += c;
    return s + Math.floor(Math.abs(dark * 20 - N * N * 10) / (N * N)) * 10;
  };
  if (mask == null) { let best = Infinity; for (let k = 0; k < 8; k++) { flip(k); format(k); const s = score(); if (s < best) { best = s; mask = k; } flip(k); } }
  flip(mask); format(mask);
  return m;
}
const qrSvg = text => { // 흰 바탕 + 둘레 4칸 여백
  const m = qr(text), N = m.length; let d = '';
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (m[y][x]) d += `M${x} ${y}h1v1h-1z`;
  return `<svg viewBox="-4 -4 ${N + 8} ${N + 8}" shape-rendering="crispEdges" role="img" aria-label="${L('QR 코드', 'QR code')}"><rect x="-4" y="-4" width="${N + 8}" height="${N + 8}" fill="#fff" stroke="none"/><path d="${d}" fill="#000" stroke="none"/></svg>`; // stroke: 화면의 svg 기본 선(아이콘용)을 끈다
};
