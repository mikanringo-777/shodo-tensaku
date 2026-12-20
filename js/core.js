/* 共通の道具：画像処理・保存・表示 */
const SH = {};
{
const $ = id => document.getElementById(id);
const mk = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = v => Math.round(Math.abs(v) * 100);

/* 大津の二値化しきい値 */
function otsu(g) {
  const h = new Float64Array(256); for (const v of g) h[v]++; const n = g.length; let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * h[i];
  let sB = 0, wB = 0, best = -1, t = 128;
  for (let i = 0; i < 256; i++) { wB += h[i]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += i * h[i]; const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2; if (v > best) { best = v; t = i + 1 } }
  return t;
}

/* 画像ファイル → 縮小キャンバスと濃淡 */
async function loadImage(file, max = 700) {
  const url = URL.createObjectURL(file), img = new Image(); img.src = url; await img.decode();
  const c = fromImage(img, max); URL.revokeObjectURL(url); return c;
}
function fromImage(img, max = 700, crop) {
  const sw = crop ? crop.w : img.naturalWidth || img.width, sh = crop ? crop.h : img.naturalHeight || img.height;
  const k = Math.min(1, max / Math.max(sw, sh)), w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
  const c = mk(w, h), x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
  if (crop) x.drawImage(img, crop.x, crop.y, crop.w, crop.h, 0, 0, w, h); else x.drawImage(img, 0, 0, w, h);
  return c;
}
function gray(c) {
  const w = c.width, h = c.height, d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    // 朱墨（赤）は墨として扱わない：赤みが強い画素は明るく
    const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2];
    g[i] = (r - Math.max(gg, b) > 70) ? 255 : r * .299 + gg * .587 + b * .114;
  }
  return g;
}
/* 写真の明るさのむらを補正（影の入った半紙対策）：大きなぼかしとの差 */
function flatten(g, w, h) {
  const s = Math.max(8, Math.round(Math.max(w, h) / 12)), I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row } }
  const o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.max(0, x - s), x1 = Math.min(w, x + s + 1), y0 = Math.max(0, y - s), y1 = Math.min(h, y + s + 1);
    const m = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
    // 周りの紙の明るさ（墨を含むので少し持ち上げる）に対する比
    o[y * w + x] = Math.max(0, Math.min(255, g[y * w + x] / Math.max(40, Math.min(255, m * 1.08)) * 255));
  }
  return o;
}

/* 連結成分 */
function label(m, w, h) {
  const lab = new Int32Array(w * h), st = new Int32Array(w * h), comps = []; let id = 0;
  for (let i = 0; i < w * h; i++) {
    if (!m[i] || lab[i]) continue; id++; let sp = 0, a = 0, sx = 0, sy = 0, x0 = w, y0 = h, x1 = 0, y1 = 0; st[sp++] = i; lab[i] = id;
    while (sp) {
      const p = st[--sp], x = p % w, y = (p - x) / w; a++; sx += x; sy += y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; const q = yy * w + xx; if (m[q] && !lab[q]) { lab[q] = id; st[sp++] = q } } }
    }
    comps.push({ id, a, cx: sx / a, cy: sy / a, x0, y0, x1, y1 });
  }
  return { lab, comps };
}
function clean(m, w, h, frac = .004) {
  const { lab, comps } = label(m, w, h); let t = 0; for (const c of comps) t += c.a;
  const min = Math.max(6, t * frac), keep = new Uint8Array(comps.length + 1); for (const c of comps) keep[c.id] = c.a >= min ? 1 : 0;
  const o = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) o[i] = keep[lab[i]]; return o;
}
/* 紙の端に触れる大きな黒い部分（机・影）を落とす */
function dropBorder(m, w, h) {
  const { lab, comps } = label(m, w, h), bad = new Uint8Array(comps.length + 1);
  for (const c of comps) {
    const cw = c.x1 - c.x0 + 1, ch = c.y1 - c.y0 + 1, tb = c.y0 <= 2 || c.y1 >= h - 3, lr = c.x0 <= 2 || c.x1 >= w - 3;
    if ((tb || lr) && (cw > w * .5 || ch > h * .5)) bad[c.id] = 1;
    // 上下の端に触れる横に細長い墨（紙の端・下敷き・影）、左右の端に触れる縦に細長い墨
    else if (tb && cw > w * .12 && cw > ch * 3.5) bad[c.id] = 1;
    else if (lr && ch > h * .12 && ch > cw * 3.5) bad[c.id] = 1;
  }
  for (let i = 0; i < w * h; i++) if (bad[lab[i]]) m[i] = 0; return m;
}
function binarize(g, w, h, thr, opt = {}) {
  const m = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) m[i] = g[i] < thr ? 1 : 0;
  if (opt.border) dropBorder(m, w, h);
  return clean(m, w, h, opt.frac ?? .004);
}
function maskCanvas(m, w, h, ink = 20) {
  const c = mk(w, h), x = c.getContext('2d'), im = x.createImageData(w, h);
  for (let i = 0; i < w * h; i++) { const v = m[i] ? ink : 255; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255 }
  x.putImageData(im, 0, 0); return c;
}
/* 写真一式：濃淡・自動しきい値・マスク */
function photoSet(canvas, opt = {}) {
  const w = canvas.width, h = canvas.height; let g = gray(canvas);
  if (opt.flat) g = flatten(g, w, h);
  const ph = { canvas, w, h, g, auto: otsu(g) }; return ph;
}
function applyThr(ph, thr, opt = {}) {
  ph.thr = thr; ph.m = binarize(ph.g, ph.w, ph.h, thr, opt); ph.src = maskCanvas(ph.m, ph.w, ph.h);
  let ink = 0; for (const v of ph.m) ink += v; ph.ratio = ink / (ph.w * ph.h); return ph;
}
function photoMsg(ph) {
  return ph.ratio > .4 ? '墨と判定された部分が多すぎます。「墨の判定」を左へ動かしてください。'
    : ph.ratio < .004 ? '墨がほとんど見つかりません。「墨の判定」を右へ動かしてください。'
      : '紙の影や罫線が残るときは「墨の判定」で調整してください。';
}

/* 線の太さ（面積×2÷輪郭長） */
function strokeWidth(m, w, h, box) {
  const { x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1 } = box || {}; let A = 0, P = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * w + x; if (!m[i]) continue; A++;
    if (x == 0 || y == 0 || x == w - 1 || y == h - 1 || !m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w]) P++;
  }
  return { A, P, wd: 2 * A / Math.max(1, P) };
}

/* キャンバス → 画像Blob */
const toBlob = (c, type = 'image/jpeg', q = .9) => new Promise(r => c.toBlob(r, type, q));
function thumbURL(c, max = 640) { const k = Math.min(1, max / Math.max(c.width, c.height)), t = mk(Math.round(c.width * k), Math.round(c.height * k)); t.getContext('2d').drawImage(c, 0, 0, t.width, t.height); return t.toDataURL('image/jpeg', .82) }
function imgFromURL(url) { const i = new Image(); i.src = url; return i.decode().then(() => i) }

/* 小さなIndexedDB（展覧会の画像用）。使えなければlocalStorageへ */
const DB = (() => {
  let dbp = null;
  const open = () => dbp ||= new Promise((res, rej) => { try { const r = indexedDB.open('shodo-tensaku', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) } catch (e) { rej(e) } });
  const tx = async (mode, f) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction('kv', mode), s = t.objectStore('kv'), r = f(s); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error) }) };
  return {
    async get(k) { try { return await tx('readonly', s => s.get(k)) } catch (e) { try { return JSON.parse(localStorage.getItem('sh:' + k)) } catch (_) { return null } } },
    async set(k, v) { try { await tx('readwrite', s => s.put(v, k)) } catch (e) { try { localStorage.setItem('sh:' + k, JSON.stringify(v)) } catch (_) { } } },
  };
})();
const LS = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d } catch (e) { return d } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) { } } };

const GRADES = ['幼児', '小1', '小2', '小3', '小4', '小5', '小6', '中1', '中2', '中3', '高校', '一般'];
const gradeOpts = (sel, withAll) => (withAll ? `<option value="">指定なし</option>` : '') + GRADES.map(g => `<option${g === sel ? ' selected' : ''}>${g}</option>`).join('');

/* 指摘リストの描画 */
function issueList(el, items) {
  el.innerHTML = items.map(i => `<li><div class="no${i.no ? '' : ' g'}${i.ok ? ' ok' : ''}">${esc(i.no || i.tag || '全')}</div><div><b>${esc(i.t)}</b><span>${esc(i.s)}</span></div></li>`).join('');
}

Object.assign(SH, { $, mk, esc, pct, otsu, loadImage, fromImage, gray, flatten, label, clean, binarize, maskCanvas, photoSet, applyThr, photoMsg, strokeWidth, toBlob, thumbURL, imgFromURL, DB, LS, GRADES, gradeOpts, issueList });

/* タブ（#single / #work / #exhibit） */
const TABS = ['single', 'work', 'exhibit'];
function showTab() {
  const t = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'single';
  for (const k of TABS) { $('v-' + k).hidden = k !== t; for (const a of [$('t-' + k), $('b-' + k)]) if (a) { a.classList.toggle('on', k === t); a.setAttribute('aria-current', k === t ? 'page' : 'false') } }
  dispatchEvent(new CustomEvent('sh:tab', { detail: t }));
}
addEventListener('hashchange', () => { showTab(); scrollTo(0, 0) });

/* セグメントの選択状態を aria-pressed にも反映（.on と同期） */
const syncPressed = b => { if (b.parentElement && b.parentElement.classList.contains('seg')) b.setAttribute('aria-pressed', b.classList.contains('on')) };
document.querySelectorAll('.seg button').forEach(syncPressed);
new MutationObserver(ms => { for (const m of ms) if (m.target.tagName === 'BUTTON') syncPressed(m.target) }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] });

/* 点数の朱の輪：点数の割合だけ描く */
for (const id of ['sc', 'wSc']) {
  const n = $(id); if (!n) continue;
  const upd = () => { const v = parseFloat(n.textContent); n.parentElement.style.setProperty('--p', isFinite(v) ? Math.max(0, Math.min(100, v)) : 0) };
  new MutationObserver(upd).observe(n, { childList: true, characterData: true, subtree: true }); upd();
}

/* 表示テーマ：自動→ライト→ダーク */
{
  const b = $('themeBtn'), names = { auto: '自動', light: 'ライト', dark: 'ダーク' };
  const set = m => { if (m === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = m; if (b) b.setAttribute('aria-label', '表示テーマ：' + names[m]); try { localStorage.setItem('shodo-theme', m) } catch (e) { } };
  let m = 'auto'; try { m = localStorage.getItem('shodo-theme') || 'auto' } catch (e) { } set(m);
  if (b) b.onclick = () => { m = m === 'auto' ? 'light' : m === 'light' ? 'dark' : 'auto'; set(m) };
}
SH.showTab = showTab;
}
