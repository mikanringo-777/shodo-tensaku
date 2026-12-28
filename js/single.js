/* 一字添削 */
{
const { $, mk, esc, pct, loadImage, photoSet, applyThr, photoMsg, label, clean, toBlob, LS, gradeOpts } = SH;
const N = AN.N, W = 600, OW = 720, PAPER = '#FFFFFF', SUMI = '#1A1C20';
const mCv = $('mCv'), uCv = $('uCv'), gCv = $('gCv'), uPh = $('uPh'), oCv = $('oCv');
const mx = mCv.getContext('2d'), ux = uCv.getContext('2d', { willReadFrequently: true }), gx = gCv.getContext('2d'), px = uPh.getContext('2d'), ox = oCv.getContext('2d');
const S = { mKind: 'font', mSrc: null, mPhoto: null, uKind: 'pad', uPhoto: null, strokes: [], base: null, sample: false, view: 'both', last: null, adj: { s: 1, dx: 0, dy: 0 }, align: null };
const chOf = () => Array.from($('mChar').value.trim())[0] || '永';
const gyosho = () => $('sStyle').value === 'gyosho';
$('sGrade').innerHTML = gradeOpts(LS.get('shodo-grade', '小5'));
$('sGrade').onchange = () => LS.set('shodo-grade', $('sGrade').value);

/* ---------- 描画 ---------- */
function grid(c, s) { c.save(); c.strokeStyle = 'rgba(217,56,30,.25)'; c.lineWidth = s / 300; c.setLineDash([s / 60, s / 60]); c.beginPath(); c.moveTo(s / 2, 0); c.lineTo(s / 2, s); c.moveTo(0, s / 2); c.lineTo(s, s / 2); c.stroke(); c.restore() }
function paper(c, s) { c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.fillStyle = PAPER; c.fillRect(0, 0, s, s); grid(c, s) }
function fit(c, src, s) { const k = Math.min(s / src.width, s / src.height), w = src.width * k, h = src.height * k; c.drawImage(src, (s - w) / 2, (s - h) / 2, w, h) }
function hint(c, s, t) { c.fillStyle = '#8a8478'; c.font = `${s / 22}px "Zen Kaku Gothic New",sans-serif`; c.textAlign = 'center'; c.fillText(t, s / 2, s / 2) }
function glyph(c, ch, font, wt, size, ink) {
  c.font = `${wt} ${size}px "${font}", serif`; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  const m = c.measureText(ch), l = m.actualBoundingBoxLeft, r = m.actualBoundingBoxRight, a = m.actualBoundingBoxAscent, d = m.actualBoundingBoxDescent;
  c.fillStyle = ink; c.fillText(ch, -(r - l) / 2, (a - d) / 2); return Math.max(r + l, a + d);
}
async function glyphCanvas(ch, font, opt = {}) {
  const wt = font === 'Klee One' ? 600 : 400;
  try { await document.fonts.load(`${wt} 100px "${font}"`, ch) } catch (e) { }
  const c = mk(W), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, W);
  x.save(); x.translate(-999, -999); const sz = glyph(x, ch, font, wt, 100, '#fff'); x.restore();
  const size = 100 * (opt.fill || .76) * W / Math.max(1, sz);
  x.save(); x.translate(W / 2 + (opt.dx || 0), W / 2 + (opt.dy || 0)); if (opt.rot) x.rotate(opt.rot * Math.PI / 180); if (opt.sx) x.scale(opt.sx, opt.sy);
  glyph(x, ch, font, wt, size, '#000'); x.restore(); return c;
}
async function renderFont() { S.mSrc = await glyphCanvas(chOf(), $('mFont').value); drawModel(); drawGuide(); schedule() }
function drawModel() {
  paper(mx, W); const src = S.mKind === 'font' ? S.mSrc : S.mPhoto && S.mPhoto.src;
  if (!src) { hint(mx, W, '写真を選んでください'); return }
  mx.globalCompositeOperation = 'multiply'; fit(mx, src, W); mx.globalCompositeOperation = 'source-over';
}
function drawGuide() {
  paper(gx, W);
  if ($('trace').checked && S.mKind === 'font' && S.mSrc) { gx.globalAlpha = .16; gx.globalCompositeOperation = 'multiply'; gx.drawImage(S.mSrc, 0, 0); gx.globalAlpha = 1; gx.globalCompositeOperation = 'source-over' }
}

/* ---------- 筆（時刻・速さ・筆圧を記録） ---------- */
let cur = null;
function dot(c, p) { c.beginPath(); c.arc(p.x, p.y, p.w / 2, 0, 7); c.fill() }
function seg(c, a, b) { const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(d / (Math.min(a.w, b.w) * .12 + .5))); for (let i = 1; i <= n; i++) { const t = i / n; dot(c, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t }) } }
function redraw() { ux.clearRect(0, 0, W, W); if (S.base) ux.drawImage(S.base, 0, 0); ux.fillStyle = SUMI; for (const s of S.strokes) { dot(ux, s.pts[0]); for (let i = 1; i < s.pts.length; i++) seg(ux, s.pts[i - 1], s.pts[i]) } }
function pos(e) { const r = uCv.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * W / r.height } }
uCv.addEventListener('pointerdown', e => {
  if (S.uKind !== 'pad' || e.button > 0) return; e.preventDefault();
  try { uCv.setPointerCapture(e.pointerId) } catch (_) { }
  if (S.sample) { S.base = null; S.sample = false; $('uMsg').textContent = '書き終わると自動で添削します。筆の動き（速さ・止め・間）も記録しています。'; redraw() }
  const sz = +$('bSize').value, p = pos(e);
  cur = { sz, pts: [{ ...p, w: sz * .6, t: e.timeStamp, v: 0 }] }; S.strokes.push(cur); ux.fillStyle = SUMI; dot(ux, cur.pts[0]);
});
function addPt(e) {
  const p = pos(e), pts = cur.pts, q = pts[pts.length - 1], d = Math.hypot(p.x - q.x, p.y - q.y);
  if (d < 1.5) { q.t2 = e.timeStamp; return } // 止まっている間も時刻は進める（とめ・ためらいの判定用）
  const v = d / Math.max(1, e.timeStamp - (q.t2 || q.t)), sz = cur.sz;
  const tgt = e.pointerType === 'pen' && e.pressure > 0 ? sz * (.22 + e.pressure * 1.1) : sz * Math.max(.32, Math.min(1.1, 1.15 - v * .3));
  if (q.t2) { pts.push({ ...q, t: q.t2, t2: 0 }) } // 止まっていた時間を点として残す
  const n = { x: p.x, y: p.y, w: pts[pts.length - 1].w * .75 + tgt * .25, t: e.timeStamp, v }; pts.push(n); ux.fillStyle = SUMI; seg(ux, pts[pts.length - 2], n);
}
uCv.addEventListener('pointermove', e => { if (!cur) return; const ev = e.getCoalescedEvents ? e.getCoalescedEvents() : []; for (const x of ev.length ? ev : [e]) addPt(x) });
function end(e) {
  if (!cur) return; const p = cur.pts, n = p.length;
  const last = p[n - 1]; if (last.t2) p.push({ ...last, t: last.t2, t2: 0 });
  if (e && e.timeStamp - p[p.length - 1].t > 40) p.push({ ...p[p.length - 1], t: e.timeStamp }); // 離す前の止め
  if (n > 2 && p[p.length - 1].v > .7 && e.timeStamp - p[p.length - 1].t < 40) { // 払い：速く抜けたら細く伸ばす
    const a = p[p.length - 2], b = p[p.length - 1], L = Math.hypot(b.x - a.x, b.y - a.y) || 1; let q = b;
    for (let i = 1; i <= 4; i++) { const w = q.w * .62, nq = { x: q.x + (b.x - a.x) / L * w * .9, y: q.y + (b.y - a.y) / L * w * .9, w, t: q.t, v: q.v }; p.push(nq); seg(ux, q, nq); q = nq }
  }
  cur = null; schedule();
}
uCv.addEventListener('pointerup', end); uCv.addEventListener('pointercancel', end);
$('undo').onclick = () => { if (S.strokes.length) S.strokes.pop(); else { S.base = null; S.sample = false } redraw(); schedule() };
$('clear').onclick = () => { S.strokes = []; S.base = null; S.sample = false; $('uMsg').textContent = '書き終わると自動で添削します。'; redraw(); schedule() };
$('trace').addEventListener('change', drawGuide);

/* ---------- 写真 ---------- */
async function onFile(inp, side) {
  const f = inp.files && inp.files[0]; if (!f) return;
  try {
    const ph = photoSet(await loadImage(f, 700), { flat: true }); $(side + 'Thr').value = ph.auto; applyThr(ph, ph.auto, { border: true });
    S.ver = (S.ver || 0) + 1; if (side === 'm') { S.mPhoto = ph; drawModel() } else { S.uPhoto = ph; drawUserPhoto() }
    $(side + 'Msg').textContent = photoMsg(ph); S.adj = { s: 1, dx: 0, dy: 0 }; adjMsg(); schedule();
  } catch (e) { $(side + 'Msg').textContent = 'この画像は読み込めませんでした。JPEGかPNGでお試しください。' }
}
function drawUserPhoto() { paper(px, W); if (!S.uPhoto) { hint(px, W, '写真を選んでください'); return } px.globalCompositeOperation = 'multiply'; fit(px, S.uPhoto.src, W); px.globalCompositeOperation = 'source-over' }
$('mFile').addEventListener('change', e => onFile(e.target, 'm'));
$('uFile').addEventListener('change', e => onFile(e.target, 'u'));
for (const s of ['m', 'u']) $(s + 'Thr').addEventListener('input', () => { const ph = s === 'm' ? S.mPhoto : S.uPhoto; if (!ph) return; applyThr(ph, +$(s + 'Thr').value, { border: true }); s === 'm' ? drawModel() : drawUserPhoto(); $(s + 'Msg').textContent = photoMsg(ph); schedule() });

/* ---------- 切り替え ---------- */
function tabs(a, b, on) { a.classList.toggle('on', on); b.classList.toggle('on', !on) }
$('mT1').onclick = () => { S.mKind = 'font'; tabs($('mT1'), $('mT2'), true); $('mFontCtl').hidden = false; $('mPhotoCtl').hidden = true; $('mMsg').textContent = '一文字ずつ練習するのがおすすめです。'; drawModel(); drawGuide(); schedule() };
$('mT2').onclick = () => { S.mKind = 'photo'; tabs($('mT1'), $('mT2'), false); $('mFontCtl').hidden = true; $('mPhotoCtl').hidden = false; $('mMsg').textContent = S.mPhoto ? photoMsg(S.mPhoto) : '先生のお手本や手本帳を、真上から明るい所で撮ってください。'; drawModel(); drawGuide(); schedule() };
$('uT1').onclick = () => { S.uKind = 'pad'; tabs($('uT1'), $('uT2'), true); $('uPadCtl').hidden = false; $('uPhotoCtl').hidden = true; uPh.hidden = true; uCv.hidden = false; gCv.hidden = false; schedule() };
$('uT2').onclick = () => { S.uKind = 'photo'; tabs($('uT1'), $('uT2'), false); $('uPadCtl').hidden = true; $('uPhotoCtl').hidden = false; uPh.hidden = false; uCv.hidden = true; gCv.hidden = true; drawUserPhoto(); $('uMsg').textContent = S.uPhoto ? photoMsg(S.uPhoto) : '半紙を真上から、影が入らないように撮ってください。字の周りだけに切り抜くとより正確です。'; schedule() };
$('mChar').addEventListener('input', renderFont);
$('mFont').addEventListener('change', () => { $('sStyle').value = $('mFont').value === 'Yuji Boku' ? 'gyosho' : 'kaisho'; renderFont() });
$('sStyle').addEventListener('change', schedule);

/* ---------- 正規化 ---------- */
function fromCanvas(c) { const w = c.width, h = c.height, d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, m = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) m[i] = d[i * 4 + 3] > 110 && d[i * 4] * .299 + d[i * 4 + 1] * .587 + d[i * 4 + 2] * .114 < 128 ? 1 : 0; return { m: clean(m, w, h), w, h } }
function fromPad() { const w = W, d = ux.getImageData(0, 0, w, w).data, m = new Uint8Array(w * w); for (let i = 0; i < w * w; i++) m[i] = d[i * 4 + 3] > 110 ? 1 : 0; return { m: clean(m, w, w), w, h: w } }
function prep(s) {
  if (!s) return null; const { m, w, h } = s; let x0 = w, y0 = h, x1 = -1, y1 = -1, t = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) { t++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (t < 40) return null;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, k = .84 * N / Math.max(bw, bh), cx = (x0 + x1 + 1) / 2, cy = (y0 + y1 + 1) / 2, n = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let c = 0; for (const oy of [.25, .75]) for (const oX of [.25, .75]) { const sx = Math.floor(cx + (x + oX - N / 2) / k), sy = Math.floor(cy + (y + oy - N / 2) / k); if (sx >= 0 && sy >= 0 && sx < w && sy < h && m[sy * w + sx]) c++ } n[y * N + x] = c >= 2 ? 1 : 0 }
  let A = 0, P = 0, gxs = 0, gys = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; if (!n[i]) continue; A++; gxs += x; gys += y; if (x == 0 || y == 0 || x == N - 1 || y == N - 1 || !n[i - 1] || !n[i + 1] || !n[i - N] || !n[i + N]) P++ }
  return { n, A, ar: bw / bh, wd: 2 * A / Math.max(1, P), gx: gxs / A / N - .5, gy: gys / A / N - .5, fs: Math.max(bw, bh) / Math.max(w, h), fx: cx / w - .5, fy: cy / h - .5, toN: p => ({ x: (p.x - cx) * k + N / 2, y: (p.y - cy) * k + N / 2 }), k };
}
function dt(m) { const d = new Float32Array(N * N), D = 1.4142; for (let i = 0; i < N * N; i++) d[i] = m[i] ? 0 : 1e6; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x; let v = d[i]; if (x > 0) v = Math.min(v, d[i - 1] + 1); if (y > 0) { v = Math.min(v, d[i - N] + 1); if (x > 0) v = Math.min(v, d[i - N - 1] + D); if (x < N - 1) v = Math.min(v, d[i - N + 1] + D) } d[i] = v } for (let y = N - 1; y >= 0; y--) for (let x = N - 1; x >= 0; x--) { const i = y * N + x; let v = d[i]; if (x < N - 1) v = Math.min(v, d[i + 1] + 1); if (y < N - 1) { v = Math.min(v, d[i + N] + 1); if (x < N - 1) v = Math.min(v, d[i + N + 1] + D); if (x > 0) v = Math.min(v, d[i + N - 1] + D) } d[i] = v } return d }
function rotate(m, deg) { const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), h = N / 2, o = new Uint8Array(N * N); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const dx = x + .5 - h, dy = y + .5 - h, sx = Math.floor(c * dx + s * dy + h), sy = Math.floor(-s * dx + c * dy + h); if (sx >= 0 && sy >= 0 && sx < N && sy < N) o[y * N + x] = m[sy * N + sx] } return o }
function fsc(U, M, dU, dM, r) { let u = 0, ui = 0, m = 0, mi = 0; for (let i = 0; i < N * N; i++) { if (U[i]) { u++; if (dM[i] <= r) ui++ } if (M[i]) { m++; if (dU[i] <= r) mi++ } } const P = ui / Math.max(1, u), R = mi / Math.max(1, m); return P + R ? 2 * P * R / (P + R) : 0 }
const loc = AN.loc;
function dir(dx, dy) { const L = Math.hypot(dx, dy); let s = ''; if (Math.abs(dx) > L * .38) s += dx > 0 ? '右' : '左'; if (Math.abs(dy) > L * .38) s += dy > 0 ? '下' : '上'; return s }

/* ---------- 位置合わせ ---------- */
// 手動：重ね合わせの図をドラッグして動かす。大きさはボタンで
{
  let d0 = null;
  const pt = e => { const r = oCv.getBoundingClientRect(); return { x: (e.clientX - r.left) * N / r.width, y: (e.clientY - r.top) * N / r.height } };
  oCv.style.touchAction = 'none'; oCv.style.cursor = 'grab';
  oCv.addEventListener('pointerdown', e => { if (!S.last || S.last.empty) return; e.preventDefault(); oCv.setPointerCapture(e.pointerId); const p = pt(e); d0 = { p, dx: S.adj.dx, dy: S.adj.dy }; oCv.style.cursor = 'grabbing' });
  oCv.addEventListener('pointermove', e => { if (!d0) return; const p = pt(e); S.adj.dx = d0.dx + p.x - d0.p.x; S.adj.dy = d0.dy + p.y - d0.p.y; preview(p.x - d0.p.x, p.y - d0.p.y) });
  const up = () => { if (!d0) return; d0 = null; oCv.style.cursor = 'grab'; adjMsg(); analyze() };
  oCv.addEventListener('pointerup', up); oCv.addEventListener('pointercancel', up);
  $('adjBig').onclick = () => { S.adj.s = Math.min(1.6, S.adj.s * 1.04); adjMsg(); analyze() };
  $('adjSmall').onclick = () => { S.adj.s = Math.max(.6, S.adj.s / 1.04); adjMsg(); analyze() };
  $('adjReset').onclick = () => { S.adj = { s: 1, dx: 0, dy: 0 }; adjMsg(); analyze() };
  for (const [id, x, y] of [['adjL', -2, 0], ['adjR', 2, 0], ['adjU', 0, -2], ['adjD', 0, 2]]) $(id).onclick = () => { S.adj.dx += x; S.adj.dy += y; adjMsg(); analyze() };
}
// ドラッグ中は、あなたの字だけをずらして見せる（解析は離したときに）
function preview(mx, my) {
  const a = S.last; if (!a || !a.U) return; const k = OW / N; paper(ox, OW);
  const t = mk(N), c = t.getContext('2d'), im = c.createImageData(N, N), d = im.data;
  for (let i = 0; i < N * N; i++) if (a.M && a.M.n[i]) { d[i * 4] = 240; d[i * 4 + 1] = 179; d[i * 4 + 2] = 163; d[i * 4 + 3] = 220 }
  c.putImageData(im, 0, 0); ox.drawImage(t, 0, 0, OW, OW);
  const u = mk(N), cu = u.getContext('2d'), iu = cu.createImageData(N, N), du = iu.data;
  for (let i = 0; i < N * N; i++) if (a.U.n[i]) { du[i * 4] = 26; du[i * 4 + 1] = 28; du[i * 4 + 2] = 32; du[i * 4 + 3] = 170 }
  cu.putImageData(iu, 0, 0); ox.drawImage(u, mx * k, my * k, OW, OW);
}
function adjMsg() {
  const a = S.adj, on = a.s !== 1 || a.dx || a.dy;
  $('adjMsg').textContent = on ? `手動で調整中：大きさ${Math.round(a.s * 100)}%・${a.dx >= 0 ? '右' : '左'}${Math.abs(Math.round(a.dx / N * 100))}%・${a.dy >= 0 ? '下' : '上'}${Math.abs(Math.round(a.dy / N * 100))}%` : '自動で位置を合わせています。ずれて見えるときは、図をドラッグして動かせます。';
}

// 墨の点を間引いて取り出す
function samplePts(n, max = 1600) { let c = 0; for (let i = 0; i < N * N; i++) if (n[i]) c++; const st = Math.max(1, Math.ceil(c / max)), a = []; let j = 0; for (let i = 0; i < N * N; i++) if (n[i] && j++ % st === 0) a.push(i % N, (i - i % N) / N); return a }
// U を (中心まわりに s 倍し、dx,dy 動かす) と M にどれだけ重なるか（両方向の近さ）
function alignScore(pu, pm, dM, dU, s, dx, dy) {
  const c = N / 2, look = (d, x, y) => { const X = Math.round(x), Y = Math.round(y); if (X < 0 || Y < 0 || X >= N || Y >= N) return 0; const v = d[Y * N + X]; return Math.exp(-(v * v) / 50) };
  let a = 0, b = 0;
  for (let i = 0; i < pu.length; i += 2) a += look(dM, c + s * (pu[i] + .5 - c) + dx, c + s * (pu[i + 1] + .5 - c) + dy);
  for (let i = 0; i < pm.length; i += 2) b += look(dU, c + (pm[i] + .5 - c - dx) / s, c + (pm[i + 1] + .5 - c - dy) / s);
  return (a / Math.max(1, pu.length / 2) + b / Math.max(1, pm.length / 2)) / 2;
}
function align(Mn, Un) {
  const dM = dt(Mn), dU = dt(Un), pu = samplePts(Un), pm = samplePts(Mn), f = (s, x, y) => alignScore(pu, pm, dM, dU, s, x, y);
  let b = { s: 1, dx: 0, dy: 0, f: f(1, 0, 0) }; const f0 = b.f;
  for (let s = .82; s <= 1.181; s += .06) for (let x = -30; x <= 30; x += 6) for (let y = -30; y <= 30; y += 6) { const v = f(s, x, y); if (v > b.f) b = { s, dx: x, dy: y, f: v } }
  const c0 = { ...b };
  for (let s = c0.s - .04; s <= c0.s + .041; s += .02) for (let x = c0.dx - 4; x <= c0.dx + 4; x += 2) for (let y = c0.dy - 4; y <= c0.dy + 4; y += 2) { const v = f(s, x, y); if (v > b.f) b = { s, dx: x, dy: y, f: v } }
  // ほとんど良くならないときは動かさない（形のちがいを位置合わせで消さないため）
  return b.f - f0 < .01 ? { s: 1, dx: 0, dy: 0, f: f0, f0 } : { ...b, f0 };
}
function warpU(U, s, dx, dy) {
  const c = N / 2, o = new Uint8Array(N * N), n = U.n;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const sx = Math.floor(c + (x + .5 - c - dx) / s), sy = Math.floor(c + (y + .5 - c - dy) / s); if (sx >= 0 && sy >= 0 && sx < N && sy < N) o[y * N + x] = n[sy * N + sx] }
  const t0 = U.toN; U.n = o; let A = 0; for (let i = 0; i < N * N; i++) A += o[i]; U.A = A; U.toN = p => { const q = t0(p); return { x: c + s * (q.x - c) + dx, y: c + s * (q.y - c) + dy } }; U.k *= s;
}

/* ---------- 解析 ---------- */
function baseSides() {
  return {
    m: S.mKind === 'font' ? (S.mSrc && fromCanvas(S.mSrc)) : (S.mPhoto && { m: S.mPhoto.m, w: S.mPhoto.w, h: S.mPhoto.h }),
    u: S.uKind === 'pad' ? fromPad() : (S.uPhoto && { m: S.uPhoto.m, w: S.uPhoto.w, h: S.uPhoto.h }),
  };
}
function analyze() {
  const b = baseSides(); updatePairs(b);
  const p = S.pair != null && S.pairs ? S.pairs[S.pair] : null;
  S.last = run(p ? p.m : b.m, p ? p.u : b.u, { adj: S.adj, whole: !p });
  if (!p && !S.last.empty) S.wholeScore = S.last.score;
  if (p) S.last.pair = p;
  show(); renderPairs();
}
/* 1組（お手本の字とあなたの字）を添削する。whole=false は作品から切り出した1字 */
function run(mSide, uSide, o) {
  const M = prep(mSide), U = prep(uSide), framed = o.whole && S.mKind === 'font' && S.uKind === 'pad';
  if (!M || !U) return { M, U, empty: true };
  /* 位置合わせ：外枠で合わせたあと、重なりが一番よくなる位置と大きさを探し、手動の調整を足す */
  const ad = o.adj || { s: 1, dx: 0, dy: 0 }, al = align(M.n, U.n), sa = ad.s, tS = al.s * sa, tX = al.dx * sa + ad.dx, tY = al.dy * sa + ad.dy;
  if (tS !== 1 || tX || tY) warpU(U, tS, tX, tY);
  /* 字形 */
  const r = 6, dM = dt(M.n), dU = dt(U.n), F0 = fsc(U.n, M.n, dU, dM, r); let best = { a: 0, f: F0 };
  for (let a = -12; a <= 12; a += 1.5) { if (!a) continue; const R = rotate(U.n, a), f = fsc(R, M.n, dt(R), dM, r); if (f > best.f) best = { a, f } }
  const miss = new Uint8Array(N * N), ext = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) { miss[i] = M.n[i] && dU[i] > r ? 1 : 0; ext[i] = U.n[i] && dM[i] > r ? 1 : 0 }
  const min = N * N * .0022;
  const comps = (mask, dist) => { const L = label(mask, N, N), sum = new Float64Array(L.comps.length + 1); for (let i = 0; i < N * N; i++) if (L.lab[i]) sum[L.lab[i]] += dist[i]; return L.comps.filter(c => c.a >= min).map(c => ({ ...c, md: sum[c.id] / c.a })).sort((a, b) => b.a - a.a) };
  const mc = comps(miss, dU), ec = comps(ext, dM), F = [];
  if (Math.abs(best.a) >= 3 && best.f - F0 > .015) F.push(best.a > 0 ? { t: '全体が左に傾き、右上がりが強すぎます', s: `約${Math.abs(best.a)}°。横画の右上がりは5〜6°程度に、縦画はまっすぐ立てましょう`, v: Math.abs(best.a) / 4 } : { t: '全体が右に傾いています（右下がり気味）', s: `約${Math.abs(best.a)}°。横画はわずかに右上がりに、縦画は垂直に`, v: Math.abs(best.a) / 4 });
  const q = U.ar / M.ar;
  if (q > 1.1) F.push({ t: 'お手本より横長です（概形のちがい）', s: `横幅が約${pct(q - 1)}%広め。字の外形（概形）をお手本に合わせ、左右に張りすぎた画を控えましょう`, v: (q - 1) * 4 });
  else if (q < .91) F.push({ t: 'お手本より縦長です（概形のちがい）', s: `横幅が約${pct(1 - q)}%狭め。横画をのびやかに、懐を広くとりましょう`, v: (1 / q - 1) * 4 });
  const wr = U.wd / M.wd;
  if (wr > 1.15) F.push({ t: '線が全体に太めです', s: `約${pct(wr - 1)}%太い。穂先を立て、送筆では筆圧を少し抜きましょう`, v: (wr - 1) * 3 });
  else if (wr < .87) F.push({ t: '線が全体に細めです', s: `約${pct(1 - wr)}%細い。もう少し筆を沈め、穂の腹まで使いましょう`, v: (1 / wr - 1) * 3 });
  const dgx = U.gx - M.gx, dgy = U.gy - M.gy;
  if (Math.abs(dgx) > .03) F.push({ t: `重心が${dgx > 0 ? '右' : '左'}に寄っています`, s: `${dgx > 0 ? '左' : '右'}側の画をしっかり書き、左右のつり合いを`, v: Math.abs(dgx) * 14 });
  if (Math.abs(dgy) > .03) F.push({ t: `重心が${dgy > 0 ? '下' : '上'}に寄っています`, s: dgy > 0 ? '上の部分をもう少し大きく、堂々と' : '下の部分に重みを持たせ、安定させましょう', v: Math.abs(dgy) * 14 });
  if (framed) {
    const fr = U.fs / M.fs;
    if (fr > 1.12) F.push({ t: '紙面に対して字が大きすぎます', s: `お手本より約${pct(fr - 1)}%大きい。余白も字の一部です`, v: (fr - 1) * 3 });
    else if (fr < .88) F.push({ t: '紙面に対して字が小さいです', s: `お手本より約${pct(1 - fr)}%小さい。紙いっぱいを使うつもりで`, v: (1 / fr - 1) * 3 });
    const ex = U.fx - M.fx, ey = U.fy - M.fy;
    if (Math.hypot(ex, ey) > .05) F.push({ t: `字が紙面の${dir(ex, ey)}に寄っています`, s: '書き始めの位置（第一画）を確かめましょう', v: Math.hypot(ex, ey) * 8 });
  }
  F.forEach(f => f.k = '字形');
  const used = new Set();
  for (const m of mc) {
    let pe = null, pd = 1e9;
    for (const e of ec) { if (used.has(e)) continue; const d = Math.hypot(e.cx - m.cx, e.cy - m.cy), ra = e.a / m.a; if (d < N * .2 && ra > .33 && ra < 3 && d < pd) { pe = e; pd = d } }
    if (pe && m.md > r * 1.8) { used.add(pe); F.push({ k: '字形', t: `${loc(m.cx, m.cy)}の点画の位置がずれています`, s: `もう少し${dir(m.cx - pe.cx, m.cy - pe.cy)}へ（字の大きさの約${pct(pd / (N * .84))}%）`, v: .6 + (m.a + pe.a) / 900, x: m.cx, y: m.cy, arrow: { x0: pe.cx, y0: pe.cy } }); continue }
    F.push(m.md < r * 2.2 ? { k: '字形', t: `${loc(m.cx, m.cy)}の点画が短い・細い`, s: '筆をしっかり送り、お手本の長さと太さまで届かせましょう', v: .5 + m.a / 900, x: m.cx, y: m.cy } : { k: '字形', t: `${loc(m.cx, m.cy)}の点画が足りません`, s: 'お手本にある点画が、この位置に見当たりません', v: .8 + m.a / 700, x: m.cx, y: m.cy });
  }
  for (const e of ec) { if (used.has(e)) continue; F.push(e.md < r * 2.2 ? { k: '字形', t: `${loc(e.cx, e.cy)}の点画が太い・長い`, s: '筆圧をゆるめるか、止めを早めにしましょう', v: .5 + e.a / 900, x: e.cx, y: e.cy } : { k: '字形', t: `${loc(e.cx, e.cy)}に余分な墨があります`, s: 'お手本にない位置に墨が乗っています', v: .7 + e.a / 700, x: e.cx, y: e.cy }) }
  const shapeScore = Math.round(100 * F0 ** 1.3);
  /* 疎密・筆遣い・気脈 */
  const SD = AN.sparseDense(M, U), BI = AN.brushFromImage(M, U);
  let BS = null, KM = null;
  const live = o.whole && S.uKind === 'pad' && !S.sample && S.strokes.length;
  if (live) { BS = AN.brushFromStrokes(S.strokes, U.toN, BI.mEnds); KM = AN.kimyaku(S.strokes, U.toN, gyosho()) }
  // 写真同士・お手本との端の比べは、書いた記録があるときは記録を優先（重複を避ける）
  const brushItems = live ? BS.items.concat(BI.items.filter(i => i.k === '線質')) : BI.items;
  const brushScore = live ? Math.round((BS.score * 2 + BI.score) / 3) : BI.score;
  const all = [...F, ...SD.items, ...brushItems, ...(KM ? KM.items : [])];
  // 重み：行書は気脈・筆遣いを重く
  const wts = gyosho() ? { 字形: .25, 疎密: .2, 筆遣い: .3, 気脈: .25 } : { 字形: .35, 疎密: .3, 筆遣い: .35, 気脈: 0 };
  const sc = { 字形: shapeScore, 疎密: SD.score, 筆遣い: brushScore, 気脈: KM && KM.score != null ? KM.score : null };
  let tw = 0, ts = 0; for (const k in wts) if (sc[k] != null && wts[k]) { tw += wts[k]; ts += wts[k] * sc[k] }
  // カテゴリ間の重み付けで並べる（字形ばかりにならないように）
  const boost = { 字形: 1, 疎密: 1.35, 筆遣い: 1.35, 線質: 1.1, 気脈: gyosho() ? 1.5 : .8 };
  all.forEach(i => i.p = i.v * (boost[i.k] || 1));
  all.sort((a, b) => b.p - a.p);
  const top = all.slice(0, 9); let no = 0; top.forEach(i => { if (i.x != null) i.no = ++no });
  return { M, U, miss, ext, items: top, rest: all.length - top.length, score: Math.round(ts / tw), sc, tilt: best.a, SD, BI, BS, KM, live };
}

/* ---------- 字ごとに見る（作品の写真から1字ずつ切り出して組にする） ---------- */
// 切り出し：作品添削と同じ行・字の切り出しを使う。名前（落款）は除く
function segChars(side) {
  if (!side || !side.m) return [];
  const V = $('sDir').value !== 'h', txt = $('sText').value.trim();
  let lay = null; try { lay = AN.layout(side.m, side.w, side.h, { vertical: V, name: true, text: txt }) } catch (e) { lay = null }
  if (!lay) return [];
  return lay.chars.map((c, i) => ({ i, x0: V ? c.a0 : c.b0, x1: V ? c.a1 : c.b1, y0: V ? c.b0 : c.a0, y1: V ? c.b1 : c.a1, line: c.line }));
}
// 字の墨：まとまった墨（連結成分）ごとに、いちばん近い字へ割り当てる（字どうしが重なっていても切れない）
function assignComps(side, boxes) {
  const V = $('sDir').value !== 'h', { lab, comps } = label(side.m, side.w, side.h), owner = new Int32Array(comps.length + 1).fill(-1);
  const byLine = {}; boxes.forEach((b, i) => (byLine[b.line] ||= []).push(i));
  for (const ids of Object.values(byLine)) {
    const a0 = Math.min(...ids.map(i => V ? boxes[i].x0 : boxes[i].y0)), a1 = Math.max(...ids.map(i => V ? boxes[i].x1 : boxes[i].y1));
    const cs = comps.filter(c => { const a = V ? c.cx : c.cy; return a >= a0 && a <= a1 });
    // 上から順に並べ、各字の高さが「行の幅」に近くなるように区切る（動的計画法）
    const k = ids.length, T = a1 - a0 + 1, key = c => V ? c.cy : c.cx, lo = c => V ? c.y0 : c.x0, hi = c => V ? c.y1 : c.x1;
    cs.sort((p, q) => key(p) - key(q)); const n = cs.length, asg = new Map();
    if (n <= k) cs.forEach((c, i) => asg.set(c, Math.min(i, k - 1)));
    else {
      // 前の字の墨の下端（ここまでの最大）と重なるほど高くつく：字の途中で切ると、前後の字の範囲が重なる
      const pre = new Float64Array(n + 1).fill(-1e9); for (let t = 0; t < n; t++) pre[t + 1] = Math.max(pre[t], hi(cs[t]));
      const cost = (i, j) => { let L = 1e9, H = -1; for (let t = i; t <= j; t++) { L = Math.min(L, lo(cs[t])); H = Math.max(H, hi(cs[t])) } const ov = i > 0 ? Math.max(0, pre[i] - L) : 0; return Math.abs((H - L + 1) - T) / T * .5 + ov / T * 3 };
      const D = Array.from({ length: k + 1 }, () => new Float64Array(n + 1).fill(1e18)), P = Array.from({ length: k + 1 }, () => new Int32Array(n + 1)); D[0][0] = 0;
      for (let g = 1; g <= k; g++) for (let j = g; j <= n; j++) for (let i = g - 1; i < j; i++) { const v = D[g - 1][i] + cost(i, j - 1); if (v < D[g][j]) { D[g][j] = v; P[g][j] = i } }
      let j = n; for (let g = k; g >= 1; g--) { const i = P[g][j]; for (let t = i; t < j; t++) asg.set(cs[t], g - 1); j = i }
    }
    for (const c of cs) owner[c.id] = ids[asg.get(c)];
  }
  return { lab, owner };
}
function cropSide(side, own, idx) {
  let x0 = side.w, y0 = side.h, x1 = -1, y1 = -1;
  for (let y = 0; y < side.h; y++) for (let x = 0; x < side.w; x++) { const i = y * side.w + x; if (side.m[i] && own.owner[own.lab[i]] === idx) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y } }
  if (x1 < 0) return null;
  const pd = 4; x0 = Math.max(0, x0 - pd); y0 = Math.max(0, y0 - pd); x1 = Math.min(side.w - 1, x1 + pd); y1 = Math.min(side.h - 1, y1 + pd);
  const w = x1 - x0 + 1, h = y1 - y0 + 1, m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y + y0) * side.w + x + x0; m[y * w + x] = side.m[i] && own.owner[own.lab[i]] === idx ? 1 : 0 }
  return { m, w, h };
}
// 組にする：字の数が同じなら読む順に。違うときは、本文全体の中での相対的な位置が近いもの同士
function pairUp(A, B, a, b) {
  if (A.length === B.length) return A.map((x, i) => [x, B[i]]);
  const box = (L, s) => { const X0 = Math.min(...L.map(c => c.x0)), X1 = Math.max(...L.map(c => c.x1)), Y0 = Math.min(...L.map(c => c.y0)), Y1 = Math.max(...L.map(c => c.y1)); return c => ({ x: ((c.x0 + c.x1) / 2 - X0) / Math.max(1, X1 - X0), y: ((c.y0 + c.y1) / 2 - Y0) / Math.max(1, Y1 - Y0) }) };
  const pa = box(A), pb = box(B), used = new Set(), out = [];
  for (const x of A) { let best = null, bd = 1e9; for (const y of B) { if (used.has(y)) continue; const p = pa(x), q = pb(y), d = Math.hypot(p.x - q.x, p.y - q.y); if (d < bd) { bd = d; best = y } } if (best && bd < .35) { used.add(best); out.push([x, best]) } }
  return out;
}
let pairKey = '';
function updatePairs(b) {
  const photo = S.mKind === 'photo' && S.uKind === 'photo';
  const key = photo ? [S.ver, S.mPhoto?.thr, S.uPhoto?.thr, S.mPhoto?.w, S.uPhoto?.w, $('sDir').value, $('sText').value].join('|') : '';
  if (key === pairKey) return; pairKey = key; S.pairHint = false; S.pairs = null; S.pair = null; S.pairScores = null;
  if (!photo || !b.m || !b.u) return;
  const A = segChars(b.m), B = segChars(b.u);
  if (A.length < 2 || B.length < 2) { S.pairHint = !$('sText').value.trim(); return }
  const txt = [...$('sText').value.replace(/[\s\/／]/g, '')];
  const lab = (x, L) => L.length === txt.length ? txt[x.i] : '';
  const oA = assignComps(b.m, A), oB = assignComps(b.u, B);
  S.pairs = pairUp(A, B).map(([x, y]) => ({ ch: lab(x, A) || lab(y, B) || '', mb: x, ub: y, m: cropSide(b.m, oA, x.i), u: cropSide(b.u, oB, y.i) })).filter(p => p.m && p.u);
  S.pairInfo = { m: A.length, u: B.length };
  S.pairLay = layDiff(A, B, b.m, b.u);
}
/* 配置のちがい：字の大きさをものさしにして、字間・行間・紙面の使い方をお手本と比べる（字の形とは別に） */
function layDiff(A, B, sa, sb) {
  const V = $('sDir').value !== 'h', med = a => { const t = a.slice().sort((p, q) => p - q); return t.length ? t[t.length >> 1] : null };
  const st = (L, sd) => {
    const sz = med(L.map(c => Math.max(c.x1 - c.x0, c.y1 - c.y0))) || 1, ca = c => V ? (c.y0 + c.y1) / 2 : (c.x0 + c.x1) / 2, cb = c => V ? (c.x0 + c.x1) / 2 : (c.y0 + c.y1) / 2;
    const lines = {}; L.forEach(c => (lines[c.line] ||= []).push(c));
    const pit = [], lc = [];
    for (const g of Object.values(lines)) { g.sort((p, q) => ca(p) - ca(q)); for (let i = 1; i < g.length; i++) pit.push(ca(g[i]) - ca(g[i - 1])); lc.push(g.reduce((s, c) => s + cb(c), 0) / g.length) }
    lc.sort((p, q) => p - q); const gap = []; for (let i = 1; i < lc.length; i++) gap.push(lc[i] - lc[i - 1]);
    const X0 = Math.min(...L.map(c => c.x0)), X1 = Math.max(...L.map(c => c.x1)), Y0 = Math.min(...L.map(c => c.y0)), Y1 = Math.max(...L.map(c => c.y1));
    return { sz: sz / Math.max(sd.w, sd.h), pit: pit.length ? med(pit) / sz : null, gap: gap.length ? med(gap) / sz : null, fw: (X1 - X0) / sd.w, fh: (Y1 - Y0) / sd.h };
  };
  const m = st(A, sa), u = st(B, sb), out = [], P = x => Math.round(Math.abs(x - 1) * 100), R = (a, b) => a && b ? b / a : null;
  const r1 = R(m.pit, u.pit), r2 = R(m.gap, u.gap), r3 = R(m.sz, u.sz), r4 = R(V ? m.fw : m.fh, V ? u.fw : u.fh), r5 = R(V ? m.fh : m.fw, V ? u.fh : u.fw);
  if (r1 && Math.abs(r1 - 1) > .1) out.push(`字と字の間：お手本より約${P(r1)}%${r1 < 1 ? 'つまっています' : '空いています'}（字の大きさに対して）`);
  if (r2 && Math.abs(r2 - 1) > .1) out.push(`行と行の間：お手本より約${P(r2)}%${r2 < 1 ? 'せまく、内側に寄っています' : '広くなっています'}`);
  if (r3 && Math.abs(r3 - 1) > .1) out.push(`字の大きさ：紙に対してお手本より約${P(r3)}%${r3 < 1 ? '小さめ' : '大きめ'}です`);
  if (r4 && Math.abs(r4 - 1) > .12) out.push(`本文の${V ? '横' : '縦'}の広がり：お手本より約${P(r4)}%${r4 < 1 ? 'せまく、紙の中央に寄っています' : '広がっています'}`);
  if (r5 && Math.abs(r5 - 1) > .12) out.push(`本文の${V ? '縦' : '横'}の長さ：お手本より約${P(r5)}%${r5 < 1 ? `短く、${V ? '天地' : '左右'}の余白が広め` : '長く、余白がせまめ'}です`);
  return out;
}
function renderPairs() {
  const box = $('pairBox');
  if (!S.pairs || !S.pairs.length) {
    $('pairTableBox').hidden = true; box.hidden = !S.pairHint; $('pairLay').hidden = true; $('pairChips').innerHTML = ''; $('pairWorst').textContent = '';
    if (S.pairHint) $('pairMsg').textContent = '何文字もある作品は、「あなたの字」の下の「本文」に字を入れる（例：読書破万巻）と、1字ずつ切り出して添削できます。';
    return;
  }
  box.hidden = false; $('pairTableBox').hidden = false;
  const LY = S.pairLay || []; $('pairLay').hidden = !LY.length; $('pairLay').innerHTML = LY.length ? `<li><b>配置のちがい</b>（字ごとの点数には入れていません）</li>` + LY.map(t => `<li>${esc(t)}</li>`).join('') : '';
  const lab = (p, i) => p.ch || `${i + 1}組目`;
  $('pairChips').innerHTML = `<button data-p="" class="${S.pair == null ? 'on' : ''}">全体</button>` + S.pairs.map((p, i) => `<button data-p="${i}" class="${S.pair === i ? 'on' : ''}">${esc(lab(p, i))}${S.pairScores && S.pairScores[i] != null ? ` <small>${S.pairScores[i].score}</small>` : ''}</button>`).join('');
  const I = S.pairInfo; $('pairMsg').textContent = I.m === I.u ? `お手本とあなたの作品から${I.m}字ずつ見つけ、読む順に組にしました。字を選ぶと、その字だけを重ねて添削します。` : `お手本から${I.m}字、あなたの作品から${I.u}字見つかりました（数が違います）。位置の近い字どうしを${S.pairs.length}組にしました。本文を入れると正確に切り出せます。`;
  // 字ごとの点数（順に計算して表に）
  if (!S.pairScores) { S.pairScores = []; const keyAt = pairKey; let i = 0; const step = () => { if (keyAt !== pairKey || !S.pairs || i >= S.pairs.length) { renderPairTable(); return } const p = S.pairs[i], r = run(p.m, p.u, { whole: false }); S.pairScores[i] = r.empty ? null : { score: r.score, sc: r.sc, top: r.items[0] }; i++; renderPairTable(); setTimeout(step, 0) }; setTimeout(step, 0) }
  renderPairTable();
}
function renderPairTable() {
  if (!S.pairs) return;
  const rows = S.pairs.map((p, i) => { const r = S.pairScores && S.pairScores[i]; return `<tr data-p="${i}"><th data-l="字"><span class="big">${esc(p.ch || '')}</span> ${p.ch ? '' : (i + 1) + '組目'}</th>${r ? `<td class="n" data-l="点数"><b>${r.score}</b></td><td class="n" data-l="字形">${r.sc.字形}</td><td class="n" data-l="疎密">${r.sc.疎密}</td><td class="n" data-l="筆遣い">${r.sc.筆遣い}</td><td data-l="まず直すこと">${r.top ? esc(r.top.t) : 'よく合っています'}</td>` : '<td colspan="5" class="note">計算中…</td>'}</tr>` }).join('');
  $('pairTable').innerHTML = `<div class="tbl"><table class="stack"><thead><tr><th>字</th><th class="n">点数</th><th class="n">字形</th><th class="n">疎密</th><th class="n">筆遣い</th><th>まず直すこと</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const ok = S.pairScores && S.pairScores.filter(Boolean); if (ok && ok.length === S.pairs.length) { const w = ok.reduce((a, b) => a.score < b.score ? a : b), wi = S.pairScores.indexOf(w); $('pairChips').querySelectorAll('button[data-p]').forEach(b => { const i = b.dataset.p === '' ? null : +b.dataset.p; const r = i != null && S.pairScores[i]; if (r && !b.querySelector('small')) b.insertAdjacentHTML('beforeend', ` <small>${r.score}</small>`) }); const avg = Math.round(ok.reduce((a, b) => a + b.score, 0) / ok.length), gapNote = S.wholeScore != null && avg - S.wholeScore >= 8 ? ` 全体で重ねた点（${S.wholeScore}点）は低めですが、字の置き場所がお手本と違うためです。字ごとの形は平均${avg}点です。` : ''; $('pairWorst').textContent = `いちばん点の低い字：${S.pairs[wi].ch || (wi + 1) + '組目'}（${w.score}点）。この字から練習しましょう。` + gapNote }
}
$('pairChips').onclick = e => { const b = e.target.closest('button[data-p]'); if (!b) return; S.pair = b.dataset.p === '' ? null : +b.dataset.p; S.adj = { s: 1, dx: 0, dy: 0 }; adjMsg(); analyze() };
$('pairTable').onclick = e => { const r = e.target.closest('tr[data-p]'); if (!r) return; S.pair = +r.dataset.p; S.adj = { s: 1, dx: 0, dy: 0 }; adjMsg(); analyze(); $('oCv').scrollIntoView({ block: 'center' }) };
for (const id of ['sDir', 'sText']) $(id).addEventListener(id === 'sText' ? 'change' : 'change', schedule);
let timer = 0; function schedule() { clearTimeout(timer); timer = setTimeout(analyze, 280) }
$('again').onclick = analyze;

/* ---------- 表示 ---------- */
const CAT = { 字形: 'l1', 疎密: '', 筆遣い: '', 線質: 'l2', 気脈: '' };
function show() {
  const a = S.last; drawOverlay();
  if (a.empty) { $('sc').textContent = '--'; $('grade').textContent = ''; $('subScores').innerHTML = ''; $('summary').textContent = !a.M ? 'お手本の字が見つかりません。' : 'まだあなたの字がありません。上の紙に書くか、写真を読み込んでください。'; $('issues').innerHTML = ''; $('brushBox').innerHTML = ''; $('densBox').innerHTML = ''; return }
  $('sc').textContent = a.score;
  $('grade').textContent = a.score >= 90 ? '大変よい' : a.score >= 75 ? 'よい' : a.score >= 60 ? 'もう一息' : '練習あるのみ';
  $('subScores').innerHTML = Object.entries(a.sc).filter(([k, v]) => v != null && (k !== '気脈' || a.live)).map(([k, v]) => `<span>${k}<b>${v}</b></span>`).join('');
  const cats = [...new Set(a.items.map(i => i.k))];
  $('summary').textContent = a.items.length ? `直したいところ：${cats.join('・')}。まず「${a.items[0].t}」から。` : 'お手本とよく合っています。次は線の抑揚と筆の勢いを意識しましょう。';
  $('issues').innerHTML = a.items.map(i => `<li><div class="no${i.no ? '' : ' g'}">${i.no || '全'}</div><div><b><span class="cat ${CAT[i.k] ?? ''}">${esc(i.k)}</span>${esc(i.t)}</b><span>${esc(i.s)}</span></div></li>`).join('') + (a.rest > 0 ? `<li class="more"><div></div><div><span>ほかに細かな指摘が${a.rest}件あります。上から順に直すと効果的です。</span></div></li>` : '');
  renderDens(a); renderBrush(a);
}
/* 疎密：3×3 の白の広さ（お手本比） */
function renderDens(a) {
  const g = a.SD.grid; if (!g) { $('densBox').innerHTML = ''; return }
  const cell = x => { const r = x.r, bg = r < .72 ? `rgba(217,56,30,${Math.min(.85, (1 - r) * 1.6)})` : r > 1.45 ? `rgba(43,80,163,${Math.min(.8, (r - 1) * .7)})` : 'transparent', col = (r < .7 || r > 1.5) ? '#fff' : 'inherit'; return `<i style="background:${bg};color:${col}" title="白の広さ お手本比 ${Math.round(r * 100)}%">${r < .72 ? '密' : r > 1.45 ? '疎' : ''}</i>` };
  $('densBox').innerHTML = `<div class="dens"><figure><div class="mini" style="grid-template-columns:repeat(3,1fr)">${g.map(cell).join('')}</div><figcaption>字を3×3に分けた白の広さ（お手本比）。朱＝詰まり、藍＝空きすぎ</figcaption></figure>
    <div>${(a.SD.good || []).map(t => `<p class="note" style="color:var(--ok)">○ ${esc(t)}</p>`).join('')}${a.SD.items.length ? '' : '<p class="note">疎密のつり合いはお手本に近いです。</p>'}</div></div>`;
}
/* 筆遣い：画ごとの起筆・送筆・終筆 */
function renderBrush(a) {
  if (!a.live) { $('brushBox').innerHTML = `<p class="note">画面に書くと、画ごとの起筆・送筆・終筆と画のつながり（気脈）まで見ます。写真のときは、線の端の形（とめ・はらい・打ち込み）をお手本と比べています（一致${a.BI.ok}か所／ちがい${a.BI.bad}か所）。</p>`; return }
  const rows = a.BS.per.map((r, i) => {
    const t = a.KM.tr.find(x => x.i === i + 1);
    const want = r.want && ((r.want === 'とめ' && (r.end === 'はらい' || r.end === '抜け')) || (r.want !== 'とめ' && r.end === 'とめ'));
    return `<tr><td>第${r.n}画</td><td><span class="tag ${r.start === '打ち込み' ? 'good' : 'bad'}">${esc(r.start)}</span></td><td><span class="tag ${r.mid === '安定' ? 'good' : r.mid === '—' ? '' : 'bad'}">${esc(r.mid)}</span></td><td><span class="tag ${want ? 'bad' : ''}">${esc(r.end)}</span>${r.want ? `<small class="note"> お手本：${esc(r.want)}</small>` : ''}</td><td>${t ? `<span class="tag ${t.ok ? 'good' : 'bad'}">${t.ok ? '続いている' : '切れている'}</span><small class="note"> ${(t.gap / 1000).toFixed(1)}秒</small>` : ''}</td></tr>`;
  }).join('');
  $('brushBox').innerHTML = `<div class="tbl"><table class="stack"><thead><tr><th>画</th><th>起筆</th><th>送筆</th><th>終筆</th><th>次の画へ（気脈）</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="note">気脈${a.KM.score != null ? `：${a.KM.score}点（${gyosho() ? '行書として評価' : '楷書なので参考'}）` : ''}。重ね合わせ図の「運筆」で、筆の通り道を確かめられます。</p>`;
}
function drawOverlay() {
  const a = S.last; paper(ox, OW); if (!a || !a.M && !a.U) return;
  const v = S.view, k = OW / N;
  if (v === 'flow') return drawFlow(a);
  const t = mk(N), c = t.getContext('2d'), im = c.createImageData(N, N), d = im.data;
  const set = (i, h, al) => { d[i * 4] = parseInt(h.slice(1, 3), 16); d[i * 4 + 1] = parseInt(h.slice(3, 5), 16); d[i * 4 + 2] = parseInt(h.slice(5, 7), 16); d[i * 4 + 3] = al };
  const M = a.M && a.M.n, U = a.U && a.U.n;
  for (let i = 0; i < N * N; i++) {
    const m = M && M[i], u = U && U[i];
    if (v === 'model') { if (m) set(i, SUMI, 255); continue }
    if (v === 'user' || v === 'dens') { if (u) set(i, SUMI, 255); continue }
    if (a.empty) { if (m) set(i, '#c9c3b8', 255); continue }
    if (v === 'diff') { if (a.miss[i]) set(i, '#D9381E', 255); else if (a.ext[i]) set(i, '#2B50A3', 255); else if (m || u) set(i, '#ddd7cc', 255); continue }
    if (m && u) set(i, SUMI, 255); else if (u) set(i, a.ext[i] ? '#2B50A3' : '#6d6a62', a.ext[i] ? 235 : 200); else if (m) set(i, a.miss[i] ? '#D9381E' : '#f0b3a3', a.miss[i] ? 215 : 200);
  }
  c.putImageData(im, 0, 0); ox.imageSmoothingEnabled = true; ox.drawImage(t, 0, 0, OW, OW);
  if (a.empty || v === 'model' || v === 'user') return;
  if (v === 'dens') return drawDens(a);
  marks(a);
}
function marks(a) {
  const k = OW / N; ox.lineWidth = 4; ox.strokeStyle = '#D9381E'; ox.fillStyle = '#D9381E';
  for (const l of a.items) {
    if (l.no == null) continue; const x = l.x * k, y = l.y * k, rad = 34;
    if (l.arrow) { const sx = l.arrow.x0 * k, sy = l.arrow.y0 * k, an = Math.atan2(y - sy, x - sx); ox.beginPath(); ox.moveTo(sx, sy); ox.lineTo(x, y); ox.stroke(); ox.beginPath(); ox.moveTo(x, y); ox.lineTo(x - 18 * Math.cos(an - .45), y - 18 * Math.sin(an - .45)); ox.lineTo(x - 18 * Math.cos(an + .45), y - 18 * Math.sin(an + .45)); ox.closePath(); ox.fill() }
    else { ox.save(); if (l.k === '疎密') ox.setLineDash([10, 7]); ox.beginPath(); ox.ellipse(x, y, rad, rad * .85, -.2, 0, 7); ox.stroke(); ox.restore() }
    const bx = Math.min(OW - 24, Math.max(24, x + rad * .75)), by = Math.min(OW - 24, Math.max(24, y - rad * .75));
    ox.beginPath(); ox.arc(bx, by, 20, 0, 7); ox.fill(); ox.fillStyle = '#fff'; ox.font = '700 24px "Zen Kaku Gothic New",sans-serif'; ox.textAlign = 'center'; ox.textBaseline = 'middle'; ox.fillText(l.no, bx, by + 1); ox.fillStyle = '#D9381E';
  }
}
function drawDens(a) {
  const g = a.SD.grid; if (!g) return; let x0 = N, y0 = N, x1 = 0, y1 = 0; const U = a.U.n;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (U[y * N + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  const k = OW / N, cw = (x1 - x0 + 1) / 3 * k, ch = (y1 - y0 + 1) / 3 * k;
  g.forEach((c, i) => { const r = c.r; if (r > .72 && r < 1.45) return; ox.fillStyle = r < .8 ? `rgba(217,56,30,${Math.min(.45, (1 - r) * .9)})` : `rgba(43,80,163,${Math.min(.4, (r - 1) * .35)})`; ox.fillRect(x0 * k + (i % 3) * cw, y0 * k + Math.floor(i / 3) * ch, cw, ch) });
  ox.strokeStyle = 'rgba(0,0,0,.25)'; ox.lineWidth = 1; for (let i = 1; i < 3; i++) { ox.beginPath(); ox.moveTo(x0 * k + i * cw, y0 * k); ox.lineTo(x0 * k + i * cw, y1 * k); ox.moveTo(x0 * k, y0 * k + i * ch); ox.lineTo(x1 * k, y0 * k + i * ch); ox.stroke() }
}
/* 運筆：画の順番・起筆の点・終筆の形・空中の通り道 */
function drawFlow(a) {
  if (!a.live) { hint(ox, OW, '画面に書いたときに表示します'); return }
  const k = OW / N, T = p => { const q = a.U.toN(p); return { x: q.x * k, y: q.y * k } };
  ox.lineCap = 'round'; ox.lineJoin = 'round';
  S.strokes.forEach(s => { ox.strokeStyle = 'rgba(20,19,15,.5)'; ox.beginPath(); s.pts.forEach((p, i) => { const q = T(p); ox.lineWidth = Math.max(2, p.w * a.U.k * k * .9); i ? ox.lineTo(q.x, q.y) : ox.moveTo(q.x, q.y) }); ox.stroke() });
  // 空中の筆（気脈）
  for (const t of a.KM.tr) { const A = { x: t.a.x * k, y: t.a.y * k }, B = { x: t.b.x * k, y: t.b.y * k }; ox.save(); ox.setLineDash([8, 8]); ox.lineWidth = 3; ox.strokeStyle = t.ok ? '#2B7A57' : '#D9381E'; ox.beginPath(); ox.moveTo(A.x, A.y); const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2 - 30; ox.quadraticCurveTo(mx, my, B.x, B.y); ox.stroke(); ox.restore() }
  // 画番号と終筆
  a.BS.per.forEach((r, i) => {
    const s = S.strokes[i], p0 = T(s.pts[0]), p1 = T(s.pts[s.pts.length - 1]);
    ox.fillStyle = '#2B50A3'; ox.beginPath(); ox.arc(p0.x, p0.y, 15, 0, 7); ox.fill(); ox.fillStyle = '#fff'; ox.font = '700 17px "Zen Kaku Gothic New",sans-serif'; ox.textAlign = 'center'; ox.textBaseline = 'middle'; ox.fillText(r.n, p0.x, p0.y + 1);
    if (!r.dot) { ox.fillStyle = '#1A1C20'; ox.font = '700 15px "Zen Kaku Gothic New",sans-serif'; ox.fillText(r.end, Math.min(OW - 30, Math.max(30, p1.x + 22)), Math.min(OW - 14, Math.max(14, p1.y + 18))) }
  });
}
for (const b of $('vMode').querySelectorAll('button')) b.onclick = () => { S.view = b.dataset.v; for (const x of $('vMode').querySelectorAll('button')) x.classList.toggle('on', x === b); drawOverlay() };

/* ---------- 記録 ---------- */
const KEY = 'shodo-hist-v1';
const load = () => LS.get(KEY, []);
function hist() {
  const h = load();
  $('hist').innerHTML = h.length ? h.slice(0, 12).map(x => { const d = new Date(x.t); return `<div class="hr"><span class="c">${esc(x.c)}</span><div class="bar"><i style="width:${Math.max(0, Math.min(100, +x.s || 0))}%"></i></div><span class="s">${esc(x.s)}点</span><span class="d">${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}</span></div>` }).join('')
    : '<p class="note">「この結果を記録」を押すと、ここに点数の移り変わりが並びます（このブラウザにだけ保存されます）。</p>';
}
$('save').onclick = () => { const a = S.last; if (!a || a.empty) return; const h = load(); h.unshift({ c: S.mKind === 'font' ? chOf() : '写', s: a.score, sc: a.sc, t: Date.now() }); LS.set(KEY, h.slice(0, 200)); hist(); $('save').textContent = '記録しました'; setTimeout(() => $('save').textContent = 'この結果を記録', 1500) };

/* ---------- 起動 ---------- */
async function start() {
  drawGuide(); paper(mx, W); redraw(); hist();
  await renderFont();
  try { await document.fonts.load('400 100px "Yuji Boku"', '永') } catch (e) { }
  if (!S.strokes.length) {
    S.base = await glyphCanvas('永', 'Yuji Boku', { dx: 22, dy: 14, rot: -6, sx: 1.1, sy: .95, fill: .7 });
    const x = S.base.getContext('2d'), im = x.getImageData(0, 0, W, W), d = im.data; for (let i = 0; i < d.length; i += 4) { const g = d[i]; d[i] = d[i + 1] = d[i + 2] = 20; d[i + 3] = 255 - g } x.putImageData(im, 0, 0);
    S.sample = true; redraw();
  }
  analyze();
}
start();
}
