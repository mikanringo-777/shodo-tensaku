/* 書道の見方で字を解析する（画面に依存しない計算だけ）
   字は N×N に正規化したマスク（1=墨）で受け取る。
   - 疎密：等分割（横画・縦画の間隔）、白のつぶれ・間延び、懐、3×3の白と墨の配分
   - 筆遣い（画像）：線の端の形（とめ・はらい・打ち込み）をお手本の同じ端と比べる
   - 筆遣い（書いた記録）：起筆・送筆・終筆、ためらい、ふるえ、抑揚、二度書き
   - 気脈：画から次の画への筆の向きと間 */
const AN = {};
{
const N = 240;
AN.N = N;
const D2 = Math.SQRT2;

/* 位置の言葉 */
const loc = (x, y) => ((x < N * .37 ? '左' : x > N * .63 ? '右' : '') + (y < N * .37 ? '上' : y > N * .63 ? '下' : '')) || '中央';
const loc9 = (i) => ['左上', '上', '右上', '左', '中央', '右', '左下', '下', '右下'][i];
AN.loc = loc;

/* 距離変換（3-4チャンファー÷3）。target=1 の画素からの距離 */
function dist(m, target) {
  const d = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) d[i] = m[i] === target ? 0 : 1e6;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x; let v = d[i]; if (!v) continue;
    if (x > 0) v = Math.min(v, d[i - 1] + 1);
    if (y > 0) { v = Math.min(v, d[i - N] + 1); if (x > 0) v = Math.min(v, d[i - N - 1] + D2); if (x < N - 1) v = Math.min(v, d[i - N + 1] + D2) }
    d[i] = v;
  }
  for (let y = N - 1; y >= 0; y--) for (let x = N - 1; x >= 0; x--) {
    const i = y * N + x; let v = d[i]; if (!v) continue;
    if (x < N - 1) v = Math.min(v, d[i + 1] + 1);
    if (y < N - 1) { v = Math.min(v, d[i + N] + 1); if (x < N - 1) v = Math.min(v, d[i + N + 1] + D2); if (x > 0) v = Math.min(v, d[i + N - 1] + D2) }
    d[i] = v;
  }
  return d;
}
AN.dtTo = m => dist(m, 1);           // 背景→墨までの距離
AN.dtIn = m => dist(m, 0);           // 墨の中→背景までの距離（＝線の半幅）

function bbox(m) {
  let x0 = N, y0 = N, x1 = -1, y1 = -1;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (m[y * N + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
const median = a => { if (!a.length) return 0; const s = [...a].sort((p, q) => p - q); return s[s.length >> 1] };

/* 細線化（Zhang-Suen） */
function skeleton(m) {
  const s = Uint8Array.from(m); let ch = true;
  const P = (x, y) => (x < 0 || y < 0 || x >= N || y >= N) ? 0 : s[y * N + x];
  while (ch) {
    ch = false;
    for (const pass of [0, 1]) {
      const del = [];
      for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
        if (!s[y * N + x]) continue;
        const p = [P(x, y - 1), P(x + 1, y - 1), P(x + 1, y), P(x + 1, y + 1), P(x, y + 1), P(x - 1, y + 1), P(x - 1, y), P(x - 1, y - 1)];
        const B = p.reduce((a, b) => a + b, 0); if (B < 2 || B > 6) continue;
        let A = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) A++; if (A !== 1) continue;
        if (pass === 0 ? (p[0] * p[2] * p[4] || p[2] * p[4] * p[6]) : (p[0] * p[2] * p[6] || p[0] * p[4] * p[6])) continue;
        del.push(y * N + x);
      }
      for (const i of del) s[i] = 0; if (del.length) ch = true;
    }
  }
  return s;
}
const NB = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
function nbs(s, i) { const x = i % N, y = (i - x) / N, o = []; for (const [dx, dy] of NB) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < N && yy < N && s[yy * N + xx]) o.push(yy * N + xx) } return o }

/* 線の端：細線の端点から線をたどり、半幅の変わり方で端の形を見る
   tip: 穂先が抜けて細い（はらい・はねの先）／press: 端がふくらむ（打ち込み・とめの押さえ）／flat: どちらでもない */
function ends(m) {
  const s = skeleton(m), di = AN.dtIn(m), out = [], seen = new Uint8Array(N * N);
  const wAll = []; for (let i = 0; i < N * N; i++) if (s[i]) wAll.push(di[i]);
  const wMed = median(wAll) || 1;
  for (let i = 0; i < N * N; i++) {
    if (!s[i] || seen[i]) continue;
    const nb0 = nbs(s, i);
    if (!(nb0.length === 1 || nb0.length === 2 && Math.abs(nb0[0] % N - nb0[1] % N) + Math.abs(Math.floor(nb0[0] / N) - Math.floor(nb0[1] / N)) === 1)) continue;
    // たどる
    const path = [i]; let prev = -1, cur = i; const L = Math.max(14, Math.round(wMed * 7));
    while (path.length < L) {
      let n = nbs(s, cur).filter(q => !path.includes(q) && !nbs(s, q).some(r => r !== cur && path.includes(r) && r !== path[path.length - 1]));
      if (!n.length) break;
      if (n.length > 1) { // 階段状のとなり同士なら4近傍を選ぶ。離れていれば分かれ道
        const adj = n.every(a => n.every(b => a === b || Math.abs(a % N - b % N) <= 1 && Math.abs(((a - a % N) - (b - b % N)) / N) <= 1));
        if (!adj || n.length > 2) break;
        n = n.filter(q => Math.abs(q - cur) === 1 || Math.abs(q - cur) === N).concat(n);
      }
      prev = cur; cur = n[0]; path.push(cur);
    }
    if (path.length < 8) continue;
    for (const p of path.slice(0, 3)) seen[p] = 1;
    const ws = path.map(p => di[p]);
    // 細線の端点は墨の端から半幅ぶん内側にある。端の太さは端点付近、胴体は後半の中央値
    const tipW = Math.max(...ws.slice(0, Math.max(2, Math.round(path.length * .15)))), body = median(ws.slice(Math.round(path.length * .45))) || 1;
    const nearMax = Math.max(...ws.slice(0, Math.round(path.length * .4)));
    const x = i % N, y = (i - x) / N, bx = path[path.length - 1] % N, by = (path[path.length - 1] - bx) / N;
    const r = tipW / body, bulge = nearMax / body;
    out.push({ x, y, dx: x - bx, dy: y - by, r, bulge, body, kind: r < .62 ? 'tip' : bulge > 1.22 ? 'press' : 'flat' });
  }
  return { ends: out, wMed, skel: s };
}
AN.ends = ends;

/* 疎密 ------------------------------------------------------------ */
/* 横画・縦画の位置：長い水平（垂直）の連なりを持つ行（列）を拾い、山の位置を出す */
function barPositions(m, horiz, wd) {
  const minRun = Math.max(10, wd * 3.2), prof = new Float32Array(N);
  for (let a = 0; a < N; a++) {
    let run = 0, sum = 0;
    for (let b = 0; b <= N; b++) {
      const v = b < N && (horiz ? m[a * N + b] : m[b * N + a]);
      if (v) run++; else { if (run >= minRun) sum += run; run = 0 }
    }
    prof[a] = sum;
  }
  // ならして山を探す
  const sm = new Float32Array(N), k = Math.max(2, Math.round(wd * .6));
  for (let a = 0; a < N; a++) { let s = 0, c = 0; for (let d = -k; d <= k; d++) { const q = a + d; if (q >= 0 && q < N) { s += prof[q]; c++ } } sm[a] = s / c }
  const mx = Math.max(...sm); if (mx <= 0) return [];
  const peaks = []; let inP = false, best = -1, bv = 0;
  for (let a = 0; a < N; a++) {
    if (sm[a] > mx * .28) { if (!inP) { inP = true; bv = 0 } if (sm[a] > bv) { bv = sm[a]; best = a } }
    else if (inP) { inP = false; peaks.push({ at: best, v: bv }) }
  }
  if (inP) peaks.push({ at: best, v: bv });
  // 太さより近い山はひとつに
  const out = []; for (const p of peaks) { const l = out[out.length - 1]; if (l && p.at - l.at < wd * 1.6) { if (p.v > l.v) out[out.length - 1] = p } else out.push(p) }
  return out.map(p => p.at);
}
function gaps(pos) { const g = []; for (let i = 1; i < pos.length; i++) g.push(pos[i] - pos[i - 1]); return g }
const cv = a => { if (a.length < 2) return 0; const m = a.reduce((p, q) => p + q, 0) / a.length; return Math.sqrt(a.reduce((p, q) => p + (q - m) ** 2, 0) / a.length) / (m || 1) };

/* 3×3 の区画ごとの「墨の割合」と「白の広さ（墨までの平均距離）」 */
function cells(m, dto, bb) {
  const ink = new Float32Array(9), sp = new Float32Array(9), cnt = new Float32Array(9);
  for (let y = bb.y0; y <= bb.y1; y++) for (let x = bb.x0; x <= bb.x1; x++) {
    const c = Math.min(2, Math.floor((x - bb.x0) / bb.w * 3)) + 3 * Math.min(2, Math.floor((y - bb.y0) / bb.h * 3)), i = y * N + x;
    cnt[c]++; if (m[i]) ink[c]++; else sp[c] += dto[i];
  }
  for (let c = 0; c < 9; c++) { const bg = cnt[c] - ink[c]; ink[c] /= Math.max(1, cnt[c]); sp[c] /= Math.max(1, bg) }
  return { ink, sp };
}

/* 白のつぶれ：墨にはさまれた細い白（両側が墨で、すき間が線幅より狭い） */
function pinches(m, dto, wd) {
  const p = new Uint8Array(N * N), lim = Math.max(1.5, wd * .45);
  for (let y = 2; y < N - 2; y++) for (let x = 2; x < N - 2; x++) {
    const i = y * N + x; if (m[i] || dto[i] > lim) continue;
    const r = Math.ceil(dto[i]) + 2;
    const both = (dx, dy) => { let a = 0, b = 0; for (let k = 1; k <= r; k++) { const xa = x + dx * k, ya = y + dy * k, xb = x - dx * k, yb = y - dy * k; if (!a && xa >= 0 && ya >= 0 && xa < N && ya < N && m[ya * N + xa]) a = 1; if (!b && xb >= 0 && yb >= 0 && xb < N && yb < N && m[yb * N + xb]) b = 1 } return a && b };
    if (both(1, 0) || both(0, 1) || both(1, 1) || both(1, -1)) p[i] = 1;
  }
  return p;
}
function blobs(mask, minA) {
  const lab = new Int32Array(N * N), out = []; let id = 0;
  for (let i = 0; i < N * N; i++) {
    if (!mask[i] || lab[i]) continue; id++; const st = [i]; lab[i] = id; let a = 0, sx = 0, sy = 0;
    while (st.length) { const p = st.pop(), x = p % N, y = (p - x) / N; a++; sx += x; sy += y; for (const [dx, dy] of NB) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; const q = yy * N + xx; if (mask[q] && !lab[q]) { lab[q] = id; st.push(q) } } }
    if (a >= minA) out.push({ a, x: sx / a, y: sy / a });
  }
  return out.sort((p, q) => q.a - p.a);
}

/* 囲まれた白（口・日などの内側）：字の外につながらない背景 */
function holes(m) {
  const out = new Uint8Array(N * N), st = [];
  for (let i = 0; i < N; i++) for (const p of [i, (N - 1) * N + i, i * N, i * N + N - 1]) if (!m[p] && !out[p]) { out[p] = 1; st.push(p) }
  while (st.length) { const p = st.pop(), x = p % N, y = (p - x) / N; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; const q = yy * N + xx; if (!m[q] && !out[q]) { out[q] = 1; st.push(q) } } }
  const h = new Uint8Array(N * N); for (let i = 0; i < N * N; i++) h[i] = !m[i] && !out[i] ? 1 : 0;
  return blobs(h, 12);
}

/* 疎密の比較。M=お手本、U=あなた（どちらも {n, wd}） */
AN.sparseDense = function (M, U) {
  const out = { items: [], score: 100, grid: null };
  const bm = bbox(M.n), bu = bbox(U.n), dM = AN.dtTo(M.n), dU = AN.dtTo(U.n);
  // 1) 等分割
  for (const horiz of [true, false]) {
    const pm = barPositions(M.n, horiz, M.wd), pu = barPositions(U.n, horiz, U.wd);
    const gm = gaps(pm), gu = gaps(pu), name = horiz ? '横画' : '縦画';
    if (pu.length >= 3 && pm.length >= 3 && Math.abs(pu.length - pm.length) <= 1) {
      const cu = cv(gu), cm = cv(gm), ru = Math.min(...gu) / Math.max(...gu), rm = Math.min(...gm) / Math.max(...gm);
      if (ru < rm - .15 && ru < .78) {
        const mean = gu.reduce((p, q) => p + q, 0) / gu.length; let iMin = 0, iMax = 0;
        gu.forEach((g, i) => { if (g < gu[iMin]) iMin = i; if (g > gu[iMax]) iMax = i });
        const ord = horiz ? (i => `上から${i + 1}つ目と${i + 2}つ目`) : (i => `左から${i + 1}本目と${i + 2}本目`);
        out.items.push({ k: '疎密', t: `${name}の間隔がそろっていません（等分割）`, s: `${ord(iMin)}の間が狭く（平均の約${Math.round(gu[iMin] / mean * 100)}%）、${ord(iMax)}の間が広い（約${Math.round(gu[iMax] / mean * 100)}%）。${name}どうしの白が同じ幅になるように`, v: 1 + (rm - ru) * 4, x: horiz ? N / 2 : (pu[iMin] + pu[iMin + 1]) / 2, y: horiz ? (pu[iMin] + pu[iMin + 1]) / 2 : N / 2 });
        out.score -= Math.min(18, (rm - ru) * 50);
      } else if (ru > .85) out.good = (out.good || []).concat(`${name}の間隔がほぼ等しく、等分割ができています`);
    }
  }
  // 2) 白のつぶれ：お手本では空いている所が詰まっている
  const wd = Math.max(U.wd, 2), pU = pinches(U.n, dU, wd), pM = pinches(M.n, dM, M.wd);
  const extra = new Uint8Array(N * N); for (let i = 0; i < N * N; i++) extra[i] = pU[i] && dM[i] > 0 && !pM[i] && !M.n[i] ? 1 : 0;
  for (const b of blobs(extra, Math.max(10, wd * 3)).slice(0, 2)) {
    out.items.push({ k: '疎密', t: `${loc(b.x, b.y)}で点画が接近しすぎ、白がつぶれています`, s: '線どうしの間に、線の太さくらいの白を残しましょう。詰まると字が重く見えます', v: 1.2 + b.a / 300, x: b.x, y: b.y });
    out.score -= Math.min(10, 4 + b.a / 60);
  }
  // 3) 3×3の配分：白が狭すぎる（密）／広すぎる（疎）
  const cm = cells(M.n, dM, bm), cu = cells(U.n, dU, bu), grid = [];
  for (let c = 0; c < 9; c++) {
    const r = (cu.sp[c] + .5) / (cm.sp[c] + .5), di = cu.ink[c] - cm.ink[c];
    grid.push({ r, di, mi: cm.ink[c], ui: cu.ink[c] });
  }
  out.grid = grid;
  const ranked = grid.map((g, c) => ({ ...g, c })).filter(g => g.mi > .02 || g.ui > .02);
  const dense = ranked.filter(g => g.r < .66 && g.di > .06).sort((a, b) => a.r - b.r)[0];
  const sparse = ranked.filter(g => g.r > 1.55 && g.di < -.06).sort((a, b) => b.r - a.r)[0];
  const cxy = c => ({ x: bu.x0 + bu.w * ((c % 3) + .5) / 3, y: bu.y0 + bu.h * (Math.floor(c / 3) + .5) / 3 });
  if (dense) { out.items.push({ k: '疎密', t: `${loc9(dense.c)}の部分が混み合っています（密）`, s: `お手本より墨が約${Math.round(dense.di * 100)}ポイント多く、白が狭い。この部分の点画を短く・細めにするか、間をあけましょう`, v: 1 + (1 - dense.r) * 2, ...cxy(dense.c) }); out.score -= Math.min(12, (1 - dense.r) * 25) }
  if (sparse) { out.items.push({ k: '疎密', t: `${loc9(sparse.c)}の部分が空きすぎています（疎）`, s: `お手本より白が${sparse.r >= 2 ? `約${sparse.r.toFixed(1)}倍` : `約${Math.round((sparse.r - 1) * 100)}%`}広い。この部分の点画をもう少し長く・近づけて、間延びを防ぎましょう`, v: 1 + (sparse.r - 1), ...cxy(sparse.c) }); out.score -= Math.min(12, (sparse.r - 1) * 14) }
  // 4) 懐（囲まれた白の広さ）と、囲まれた白どうしのつり合い
  const hm = holes(M.n), hu = holes(U.n);
  const areaM = hm.reduce((p, q) => p + q.a, 0) / (bm.w * bm.h), areaU = hu.reduce((p, q) => p + q.a, 0) / (bu.w * bu.h);
  if (hm.length && hu.length && Math.abs(hm.length - hu.length) <= 1) {
    const q = areaU / Math.max(.001, areaM);
    if (q < .7) { out.items.push({ k: '疎密', t: '懐が狭く、字が窮屈です', s: `囲まれた白がお手本の約${Math.round(q * 100)}%。外側の画を外へ張り出し、内側の画は控えめに`, v: (1 - q) * 3, x: hu[0].x, y: hu[0].y }); out.score -= Math.min(10, (1 - q) * 25) }
    else if (q > 1.45) { out.items.push({ k: '疎密', t: '懐が広すぎて、締まりがありません', s: `囲まれた白がお手本の約${Math.round(q * 100)}%。内側の点画をしっかり書き、全体を引き締めましょう`, v: (q - 1) * 2, x: hu[0].x, y: hu[0].y }); out.score -= Math.min(10, (q - 1) * 14) }
    if (hu.length >= 2 && hm.length >= 2) {
      const ru = hu[1].a / hu[0].a, rm = hm[1].a / hm[0].a;
      if (rm > .6 && ru < rm * .78) { out.items.push({ k: '疎密', t: '中の白（囲まれた部分）の大きさがそろっていません', s: `${loc(hu[1].x, hu[1].y)}の白が${loc(hu[0].x, hu[0].y)}の約${Math.round(ru * 100)}%しかありません。仕切りの画の位置を調整し、白を均等に分けましょう`, v: 1.5, x: hu[1].x, y: hu[1].y }); out.score -= 8 }
    }
  }
  out.score = Math.max(0, Math.round(out.score));
  return out;
};

/* 筆遣い（画像から）：お手本の端と、あなたの同じ場所の端を比べる */
AN.brushFromImage = function (M, U) {
  const em = ends(M.n), eu = ends(U.n), items = [], pairs = [], used = new Set(), R = N * .085;
  let ok = 0, bad = 0;
  for (const a of em.ends) {
    let best = null, bd = R;
    eu.ends.forEach((b, j) => { if (used.has(j)) return; const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < bd) { bd = d; best = j } });
    if (best == null) continue; used.add(best); const b = eu.ends[best]; pairs.push({ m: a, u: b });
    if (a.kind === 'tip' && b.kind !== 'tip') { bad++; items.push({ k: '筆遣い', t: `${loc(b.x, b.y)}の線の端：お手本は穂先を抜いていますが、止まっています`, s: 'はらい（またははね）は、筆圧を抜きながら穂先をまとめて紙から離します。最後まで速さを落とさずに', v: 1.6, x: b.x, y: b.y, ui: 'tip' }) }
    else if (a.kind !== 'tip' && b.kind === 'tip') { bad++; items.push({ k: '筆遣い', t: `${loc(b.x, b.y)}の線の端：ここは止める所ですが、抜けています`, s: 'とめは一度筆を止め、穂先を収めてから離します（起筆なら、筆を置いてから送ります）', v: 1.5, x: b.x, y: b.y, ui: 'stop' }) }
    else if (a.kind === 'press' && b.kind === 'flat' && b.r < a.r * .8) { bad++; items.push({ k: '筆遣い', t: `${loc(b.x, b.y)}の起筆・とめの押さえが弱い`, s: '筆を斜め45°に置いて軽く押さえ（打ち込み）、形を作ってから送筆に移りましょう', v: 1.1, x: b.x, y: b.y, ui: 'press' }) }
    else ok++;
  }
  // 抑揚：線の太さが一本調子か
  const varU = cv(eu.ends.map(e => e.body)), varM = cv(em.ends.map(e => e.body));
  if (eu.ends.length >= 4 && varU < varM * .55 && varM > .12) items.push({ k: '線質', t: '線が一本調子で、抑揚が少ない', s: '太い線・細い線のめりはりをつけましょう。主な画（主画）は太く長く、ほかは控えめに', v: 1, x: N / 2, y: N / 2 });
  const score = Math.max(0, Math.round(100 - bad * 11 - (items.some(i => i.k === '線質') ? 8 : 0)));
  return { items, score, pairs, ok, bad, mEnds: em.ends, uEnds: eu.ends };
};

/* 筆遣い（画面に書いた記録から）
   strokes: [{pts:[{x,y,w,t,v}], sz}]、toN: 座標をN×Nへ写す関数、mEnds: お手本の端 */
AN.brushFromStrokes = function (strokes, toN, mEnds) {
  const per = [], items = [];
  const L = pts => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); return s };
  strokes.forEach((s, si) => {
    const p = s.pts; if (p.length < 3) { per.push({ n: si + 1, dot: true, start: '点', mid: '—', end: '点' }); return }
    const len = L(p), dur = Math.max(1, p[p.length - 1].t - p[0].t), sz = s.sz;
    // 距離に沿った位置
    const acc = [0]; for (let i = 1; i < p.length; i++) acc.push(acc[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y));
    const at = f => { let i = acc.findIndex(a => a >= len * f); return i < 0 ? p.length - 1 : i };
    const spd = (a, b) => { const i = at(a), j = Math.max(i + 1, at(b)); return (acc[j] - acc[i]) / Math.max(1, p[j].t - p[i].t) };
    const vMid = spd(.25, .75), vStart = spd(0, .12), vEnd = spd(.85, 1);
    // 起筆：最初に筆を置いてためた時間
    let dwellS = 0; for (let i = 1; i < p.length; i++) { if (Math.hypot(p[i].x - p[0].x, p[i].y - p[0].y) > sz * .35) { dwellS = p[i].t - p[0].t; break } }
    // 終筆：最後にためた時間
    let dwellE = 0; for (let i = p.length - 2; i >= 0; i--) { if (Math.hypot(p[i].x - p[p.length - 1].x, p[i].y - p[p.length - 1].y) > sz * .3) { dwellE = p[p.length - 1].t - p[i].t; break } }
    // 送筆の途中で止まった所
    let stops = 0; for (let i = 1; i < p.length; i++) { const f = acc[i] / len; if (f > .12 && f < .88 && p[i].t - p[i - 1].t > 170) stops++ }
    // ふるえ：向きの細かい揺れ
    let wig = 0, turn = 0; const step = Math.max(1, Math.round(p.length / 40)), ang = [];
    for (let i = step; i < p.length; i += step) ang.push(Math.atan2(p[i].y - p[i - step].y, p[i].x - p[i - step].x));
    for (let i = 1; i < ang.length; i++) { let d = ang[i] - ang[i - 1]; d = Math.atan2(Math.sin(d), Math.cos(d)); wig += Math.abs(d); turn += d }
    const shake = ang.length > 6 ? (wig - Math.abs(turn)) / ang.length : 0;
    // 終わり方
    const n = p.length, a = p[Math.max(0, at(.82))], b = p[n - 1], c = p[Math.max(0, at(.6))];
    const dirEnd = Math.atan2(b.y - a.y, b.x - a.x), dirMid = Math.atan2(a.y - c.y, a.x - c.x);
    let bend = Math.abs(Math.atan2(Math.sin(dirEnd - dirMid), Math.cos(dirEnd - dirMid))) * 180 / Math.PI;
    const tailLen = acc[n - 1] - acc[at(.82)];
    let end = 'とめ';
    if (bend > 55 && tailLen < len * .3 && vEnd > vMid * .8) end = 'はね';
    else if (vEnd > vMid * 1.05 && dwellE < 90) end = 'はらい';
    else if (dwellE < 60 && vEnd > vMid * .6) end = '抜け';
    // 抑揚
    const ws = p.map(q => q.w), wcv = cv(ws);
    const r = { n: si + 1, len, dur, start: dwellS >= 70 || vStart < vMid * .6 ? '打ち込み' : '入りが軽い', mid: stops ? `止まり${stops}回` : shake > .22 ? 'ふるえ' : vMid < .12 ? '遅すぎ' : '安定', end, wcv, shake, stops, dwellS, dwellE, vMid };
    // お手本のこの端はどんな形か（N座標で近い端）
    if (mEnds && toN) {
      const e = toN(b); let best = null, bd = N * .09;
      for (const m of mEnds) { const d = Math.hypot(m.x - e.x, m.y - e.y); if (d < bd) { bd = d; best = m } }
      r.want = best ? (best.kind === 'tip' ? 'はらい/はね' : 'とめ') : null;
      r.ex = e.x; r.ey = e.y;
      if (best && best.kind === 'tip' && (end === 'とめ')) items.push({ k: '筆遣い', t: `第${si + 1}画：終わりを止めていますが、お手本は穂先を抜いています`, s: '払う所は速さを保ったまま、筆圧を少しずつ抜いて穂先をそろえて抜きます', v: 1.7, x: e.x, y: e.y });
      if (best && best.kind !== 'tip' && (end === 'はらい' || end === '抜け')) items.push({ k: '筆遣い', t: `第${si + 1}画：止める所で筆が抜けています`, s: '終筆で一度止め、穂先を収めてから静かに離しましょう', v: 1.6, x: e.x, y: e.y });
    }
    const s0 = toN ? toN(p[0]) : { x: N / 2, y: N / 2 };
    if (r.start === '入りが軽い' && len > sz * 2.5) items.push({ k: '筆遣い', t: `第${si + 1}画：起筆が軽く、筆を置かずに走り出しています`, s: '始筆は筆を斜めに置いて一瞬止め（打ち込み）、それから送ります', v: 1.1, x: s0.x, y: s0.y });
    if (stops) items.push({ k: '筆遣い', t: `第${si + 1}画：送筆の途中で止まっています（ためらい）`, s: '途中で止まると墨がたまり、線の勢いが切れます。どこまで書くか決めてから一気に', v: 1.2 + stops * .3, x: s0.x, y: s0.y });
    else if (r.mid === 'ふるえ') items.push({ k: '線質', t: `第${si + 1}画：線がふるえています`, s: '腕全体で書き、手首だけで小刻みに動かさないように。速さを一定に', v: 1, x: s0.x, y: s0.y });
    per.push(r);
  });
  // 二度書き：前に書いた線をなぞる画
  const drawn = [];
  strokes.forEach((s, si) => {
    const p = s.pts; if (p.length < 3) { drawn.push(...p); return }
    let on = 0; for (const q of p) { if (drawn.some(d => Math.hypot(d.x - q.x, d.y - q.y) < Math.max(d.w, q.w) * .45)) on++ }
    if (on / p.length > .6) { const e = toN ? toN(p[0]) : { x: N / 2, y: N / 2 }; items.push({ k: '筆遣い', t: `第${si + 1}画：前の線をなぞっています（二度書き）`, s: '書道では一度書いた線に筆を重ねません。一画は一回で書き切りましょう', v: 2, x: e.x, y: e.y }) }
    drawn.push(...p);
  });
  // 抑揚
  const wcvs = per.filter(r => !r.dot).map(r => r.wcv);
  if (wcvs.length >= 3 && median(wcvs) < .07) items.push({ k: '線質', t: '筆圧が一定で、線に抑揚がありません', s: '起筆で押さえ、送筆でやや軽く、終筆でまた押さえる（または抜く）。筆圧の変化で線が生きてきます', v: 1, x: N / 2, y: N / 2 });
  const score = Math.max(0, Math.round(100 - items.reduce((p, i) => p + i.v * 6, 0)));
  return { per, items, score };
};

/* 気脈（画から画へ）：前の画の終わりの向きが次の画の始まりへ向かっているか、間が空きすぎていないか */
AN.kimyaku = function (strokes, toN, gyosho) {
  const tr = [], items = []; let good = 0;
  for (let i = 1; i < strokes.length; i++) {
    const A = strokes[i - 1].pts, B = strokes[i].pts; if (A.length < 2 || !B.length) continue;
    const e = A[A.length - 1], e0 = A[Math.max(0, A.length - 5)], s = B[0];
    const out = Math.atan2(e.y - e0.y, e.x - e0.x), to = Math.atan2(s.y - e.y, s.x - e.x), d = Math.hypot(s.x - e.x, s.y - e.y);
    const ang = Math.abs(Math.atan2(Math.sin(to - out), Math.cos(to - out))) * 180 / Math.PI;
    const gap = s.t - e.t, sz = strokes[i].sz;
    // 近い所へ移る時は向きの影響が小さい
    const dirOK = !gyosho || ang < 100 || d < sz * 1.2, timeOK = gap < (gyosho ? 650 : 1500); // 楷書は画ごとに止めて向きを変えるのが普通なので、向きは見ない
    const q = (dirOK ? .6 : 0) + (timeOK ? .4 : 0); if (q >= 1) good++;
    const a = toN(e), b = toN(s);
    tr.push({ i, ang, gap, d, ok: dirOK && timeOK, a, b });
    if (gyosho && !timeOK) items.push({ k: '気脈', t: `第${i}画から第${i + 1}画の間で、気持ちが切れています`, s: `筆を離してから約${(gap / 1000).toFixed(1)}秒あいています。空中でも筆の流れを止めず、次の起筆へ続けましょう`, v: 1.3 + Math.min(1.5, gap / 2000), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    if (gyosho && !dirOK) items.push({ k: '気脈', t: `第${i}画の終わりの向きが、次の画へ向いていません`, s: `終筆が次の起筆と反対へ抜けています（約${Math.round(ang)}°ずれ）。終わりの穂先を次の画の始まりへ向けて送りましょう`, v: 1.2 + ang / 180, x: a.x, y: a.y });
  }
  const score = tr.length ? Math.round(good / tr.length * 100) : null;
  if (!gyosho && tr.length) { const slow = tr.filter(t => t.gap > 2500).length; if (slow > tr.length / 2) items.push({ k: '気脈', t: '画と画の間で、毎回長く止まっています', s: '楷書でも、一字は一つの呼吸で書きます。次の画を考えながら止まらないように、書く前に筆順と形を頭に入れておきましょう', v: 1, x: N / 2, y: N / 2 }) }
  return { tr, items, score };
};

/* 作品（半紙全体）の配置を解析する ------------------------------
   m: マスク, w,h, opt: {vertical, text, name}
   戻り値：行（列）・字・指摘・数値 */
AN.layout = function (m, w, h, opt = {}) {
  const V = opt.vertical !== false;
  // 縦書きなら x 方向に列を探す（横書きは軸を入れ替えて同じ処理）
  const A = V ? w : h, B = V ? h : w, get = (a, b) => V ? m[b * w + a] : m[a * w + b];
  const prof = new Float32Array(A); let tot = 0;
  for (let a = 0; a < A; a++) { let s = 0; for (let b = 0; b < B; b++) s += get(a, b); prof[a] = s; tot += s }
  if (tot < 50) return null;
  const thr = Math.max(1, tot / A * .05);
  let runs = []; let st = -1;
  for (let a = 0; a <= A; a++) { const on = a < A && prof[a] > thr; if (on && st < 0) st = a; if (!on && st >= 0) { runs.push([st, a - 1]); st = -1 } }
  // 近すぎる列はつなぐ
  const wid = r => r[1] - r[0] + 1, medW = median(runs.map(wid));
  runs = runs.filter(r => wid(r) > Math.max(3, medW * .15));
  // 各欠片の縦（行方向）の範囲。字の欠片どうしは縦に重なるが、名前の列は本文と縦に重ならないことが多い
  const ext = r => { let b0 = B, b1 = -1; for (let b = 0; b < B; b++) { let on = 0; for (let a = r[0]; a <= r[1] && !on; a++) on = get(a, b); if (on) { if (b < b0) b0 = b; b1 = b } } return [b0, b1] };
  const ovl = (p, q) => { const [p0, p1] = ext(p), [q0, q1] = ext(q), o = Math.min(p1, q1) - Math.max(p0, q0); return o / Math.max(1, Math.min(p1 - p0, q1 - q0)) };
  const merged = []; for (const r of runs) { const l = merged[merged.length - 1]; if (l && r[0] - l[1] < medW * .18 && ovl(l, r) > .3) l[1] = r[1]; else merged.push([...r]) }
  let lines = merged.map(r => ({ a0: r[0], a1: r[1] }));
  if (V) lines.reverse(); // 縦書きは右から
  // 名前の列：最後の列で、他より明らかに細い
  let nameLine = null;
  if (opt.name !== false && lines.length >= 2) { const last = lines[lines.length - 1], mw = median(lines.slice(0, -1).map(l => l.a1 - l.a0)); if (last.a1 - last.a0 < mw * .62) nameLine = lines.pop() }
  // 行どうしが近すぎて1行に見えるとき：本文から行数を見積もり、墨のいちばん薄い所で分ける
  {
    const tl = (opt.text || '').split(/[\n\/／]/).map(s => [...s.replace(/\s/g, '')]).filter(s => s.length), n = tl.reduce((p, q) => p + q.length, 0);
    let want = tl.length > 1 ? tl.length : 0;
    if (!want && n >= 2 && lines.length === 1) {
      const L = lines[0]; let b0 = B, b1 = -1; for (let b = 0; b < B; b++) { let s = 0; for (let a = L.a0; a <= L.a1; a++) s += get(a, b); if (s) { if (b < b0) b0 = b; b1 = b } }
      const ratio = (L.a1 - L.a0 + 1) / Math.max(1, b1 - b0 + 1), c = Math.round(Math.sqrt(ratio * n));
      if (c >= 2) want = Math.min(c, n);
    }
    let guard = 0;
    while (want && lines.length < want && guard++ < 20) {
      let wi = 0; lines.forEach((l, i) => { if (l.a1 - l.a0 > lines[wi].a1 - lines[wi].a0) wi = i });
      const L = lines[wi], w0 = L.a1 - L.a0 + 1; if (w0 < 8) break;
      let bp = -1, bv = 1e9;
      for (let a = L.a0 + Math.round(w0 * .18); a <= L.a1 - Math.round(w0 * .18); a++) { let s = 0; for (let k = -2; k <= 2; k++) s += prof[Math.min(L.a1, Math.max(L.a0, a + k))]; if (s < bv) { bv = s; bp = a } }
      if (bp < 0) break;
      const A1 = { a0: L.a0, a1: bp }, A2 = { a0: bp + 1, a1: L.a1 };
      lines.splice(wi, 1, ...(V ? [A2, A1] : [A1, A2]));
    }
  }
  if (opt.name !== false && lines.length === 1 && !nameLine) { /* 名前なし or 同じ列：何もしない */ }
  // 本文の文字（行ごとに必要なら数をそろえる）
  let textLines = (opt.text || '').split(/[\n\/／]/).map(s => [...s.replace(/\s/g, '')]).filter(s => s.length);
  if (textLines.length === 1 && lines.length > 1) { const all = textLines[0], per = Math.ceil(all.length / lines.length); textLines = lines.map((_, i) => all.slice(i * per, (i + 1) * per)).filter(s => s.length); }
  const total = textLines.reduce((p, q) => p + q.length, 0);
  const chars = [];
  lines.forEach((L, li) => {
    const p2 = new Float32Array(B); for (let b = 0; b < B; b++) { let s = 0; for (let a = L.a0; a <= L.a1; a++) s += get(a, b); p2[b] = s }
    let segs = []; let s0 = -1;
    for (let b = 0; b <= B; b++) { const on = b < B && p2[b] > 0; if (on && s0 < 0) s0 = b; if (!on && s0 >= 0) { segs.push([s0, b - 1]); s0 = -1 } }
    const lw = L.a1 - L.a0 + 1;
    let want = textLines.length === lines.length ? textLines[li].length : textLines.length === 1 && lines.length === 1 ? total : 0;
    if (!want && total && lines.length > 1) { const lens = lines.map(l => l), sumH = 0; want = 0 }
    // 欠片をつなぐ：指定数があれば一番狭いすき間から順に、なければ小さい欠片をとなりへ
    const gapOf = i => segs[i + 1][0] - segs[i][1];
    // 指定数より少ないときは、いちばん長い欠片を墨の薄い所で分ける（字どうしが接近している）
    let g2 = 0;
    while (want && segs.length && segs.length < want && g2++ < 30) {
      let li2 = 0; segs.forEach((g, i) => { if (g[1] - g[0] > segs[li2][1] - segs[li2][0]) li2 = i });
      const [s0, s1] = segs[li2], L2 = s1 - s0 + 1; if (L2 < 8) break;
      const parts = Math.min(want - segs.length + 1, Math.max(2, Math.round(L2 / Math.max(1, lw))));
      let bp = -1, bv = 1e9; const lo = s0 + Math.round(L2 / parts * .6), hi = s0 + Math.round(L2 / parts * 1.4);
      for (let b = Math.max(s0 + 2, lo); b <= Math.min(s1 - 2, hi); b++) { let v = 0; for (let k = -2; k <= 2; k++) v += p2[Math.min(s1, Math.max(s0, b + k))]; if (v < bv) { bv = v; bp = b } }
      if (bp < 0) break; segs.splice(li2, 1, [s0, bp], [bp + 1, s1]);
    }
    if (want && segs.length > want) {
      while (segs.length > want) {
        let bi = 0, bv = 1e9;
        for (let i = 0; i < segs.length - 1; i++) { const merged = segs[i + 1][1] - segs[i][0]; const v = gapOf(i) + Math.max(0, merged - lw * 1.15) * .6; if (v < bv) { bv = v; bi = i } }
        segs.splice(bi, 2, [segs[bi][0], segs[bi + 1][1]]);
      }
    } else if (!want) {
      let ch = true;
      while (ch && segs.length > 1) {
        ch = false;
        for (let i = 0; i < segs.length - 1; i++) {
          const g = gapOf(i), a = segs[i][1] - segs[i][0], b = segs[i + 1][1] - segs[i + 1][0];
          if (g < lw * .1 || ((a < lw * .32 || b < lw * .32) && g < lw * .3 && segs[i + 1][1] - segs[i][0] < lw * 1.25)) { segs.splice(i, 2, [segs[i][0], segs[i + 1][1]]); ch = true; break }
        }
      }
    }
    segs.forEach((sg, ci) => {
      // その字の実際の範囲と重心
      let a0 = 1e9, a1 = -1, sa = 0, sb = 0, n = 0;
      for (let b = sg[0]; b <= sg[1]; b++) for (let a = L.a0; a <= L.a1; a++) if (get(a, b)) { n++; sa += a; sb += b; if (a < a0) a0 = a; if (a > a1) a1 = a }
      const ch = textLines[li]?.[ci] || (textLines.length === 1 && lines.length === 1 ? textLines[0][ci] : '') || '';
      chars.push({ line: li, idx: ci, ch, a0, a1, b0: sg[0], b1: sg[1], ca: sa / n, cb: sb / n, ink: n, size: Math.max(a1 - a0 + 1, sg[1] - sg[0] + 1) });
    });
  });
  if (!chars.length) return null;
  // 名前の範囲
  let name = null;
  if (nameLine) {
    let b0 = 1e9, b1 = -1, a0 = 1e9, a1 = -1, n = 0;
    for (let a = nameLine.a0; a <= nameLine.a1; a++) for (let b = 0; b < B; b++) if (get(a, b)) { n++; if (b < b0) b0 = b; if (b > b1) b1 = b; if (a < a0) a0 = a; if (a > a1) a1 = a }
    name = { a0, a1, b0, b1, ink: n };
  }
  const items = [], kana = c => /[\u3040-\u30ff]/.test(c);
  const size = Math.max(...chars.map(c => c.size)), medSize = median(chars.map(c => c.size));
  const say = (c) => c.ch ? `「${c.ch}」` : `${c.line + 1}行目${c.idx + 1}字目`;
  const dirWord = (d) => V ? (d > 0 ? (V ? '左' : '下') : '右') : (d > 0 ? '下' : '上');
  let score = 100;
  // 1) 行の中心線
  lines.forEach((L, li) => {
    const cs = chars.filter(c => c.line === li); if (cs.length < 2) return;
    const mid = cs.map(c => (c.a0 + c.a1) / 2 * .5 + c.ca * .5), lineC = median(mid), lw = Math.max(...cs.map(c => c.a1 - c.a0 + 1));
    L.center = lineC; L.mid = mid;
    // 行全体の傾き（回帰）
    const bs = cs.map(c => c.cb), mb = bs.reduce((p, q) => p + q, 0) / bs.length, ma = mid.reduce((p, q) => p + q, 0) / mid.length;
    let sxy = 0, sxx = 0; bs.forEach((b, i) => { sxy += (b - mb) * (mid[i] - ma); sxx += (b - mb) ** 2 });
    const slope = sxx ? sxy / sxx : 0; L.slope = slope; L.ma = ma; L.mb = mb;
    const span = (bs[bs.length - 1] - bs[0]) * slope;
    if (Math.abs(span) > lw * .22) { items.push({ k: '配置', t: `${li + 1}行目が${V ? (span > 0 ? '左' : '右') : (span > 0 ? '下' : '上')}へ流れています`, s: `書き始めと書き終わりで、中心が字幅の約${Math.round(Math.abs(span) / lw * 100)}%ずれています。紙を正面に置き、一字ごとに中心線を確かめましょう`, v: Math.abs(span) / lw * 4, line: li }); score -= Math.min(12, Math.abs(span) / lw * 30) }
    cs.forEach((c, i) => {
      const fit = ma + slope * (c.cb - mb), dev = mid[i] - (Math.abs(span) > lw * .22 ? fit : lineC);
      c.dev = dev / lw;
      if (Math.abs(dev) > lw * .12) { items.push({ k: '配置', t: `${say(c)}が中心線から${V ? (dev > 0 ? '左' : '右') : (dev > 0 ? '下' : '上')}にずれています`, s: `字幅の約${Math.round(Math.abs(dev) / lw * 100)}%。字の中心（縦画や重心）を行の中心線に合わせましょう`, v: Math.abs(dev) / lw * 6, c }); score -= Math.min(10, Math.abs(dev) / lw * 40) }
    });
  });
  // 2) 字の大きさ（かなは小さめが自然）
  chars.forEach(c => {
    const exp = kana(c.ch) ? .78 : 1, ref = median(chars.filter(d => kana(d.ch) === kana(c.ch)).map(d => d.size)) || medSize;
    const r = c.size / ref; c.rsize = r;
    if (r > 1.28) { items.push({ k: '配置', t: `${say(c)}が大きすぎます`, s: `ほかの字の約${Math.round(r * 100)}%。画数の多い字でも、まわりと大きさの調子を合わせましょう`, v: (r - 1) * 3, c }); score -= Math.min(8, (r - 1) * 18) }
    else if (r < .72) { items.push({ k: '配置', t: `${say(c)}が小さく、弱く見えます`, s: `ほかの字の約${Math.round(r * 100)}%。${kana(c.ch) ? 'かなは漢字より少し小さくてよいですが、小さすぎます' : '画数の少ない字も、のびやかに書いて存在感を'}`, v: (1 / r - 1) * 3, c }); score -= Math.min(8, (1 / r - 1) * 14) }
  });
  // 3) 字間
  lines.forEach((L, li) => {
    const cs = chars.filter(c => c.line === li); if (cs.length < 3) return;
    const g = []; for (let i = 1; i < cs.length; i++) g.push(cs[i].b0 - cs[i - 1].b1);
    const mg = median(g), lw = Math.max(...cs.map(c => c.a1 - c.a0 + 1));
    g.forEach((v, i) => {
      if (v < Math.min(mg * .45, lw * .05) && v < mg - lw * .06) { items.push({ k: '配置', t: `${say(cs[i])}と${say(cs[i + 1])}の間が詰まっています`, s: 'ほかの字間と比べて狭すぎます。字と字の間の白をそろえましょう', v: 1.4, c: cs[i + 1] }); score -= 6 }
      else if (v > mg + lw * .22 && v > mg * 1.8) { items.push({ k: '配置', t: `${say(cs[i])}と${say(cs[i + 1])}の間が空きすぎています`, s: '行の流れが切れて見えます。字間をそろえ、紙の下まで計画的に配りましょう', v: 1.3, c: cs[i + 1] }); score -= 6 }
    });
    L.gaps = g;
  });
  // 4) 行間（2行以上）
  if (lines.length >= 2) {
    const lg = []; for (let i = 1; i < lines.length; i++) lg.push(Math.abs((V ? lines[i - 1].a0 - lines[i].a1 : lines[i].a0 - lines[i - 1].a1)));
    if (cv(lg) > .3) { items.push({ k: '配置', t: '行間がそろっていません', s: `行と行の間が${lg.map(v => Math.round(v / A * 100) + '%').join('・')}（紙幅比）。行間を均等にしましょう`, v: 1.5 }); score -= 8 }
  }
  // 5) 余白（天地左右）。本文のかたまりで見る
  const ba0 = Math.min(...chars.map(c => c.a0)), ba1 = Math.max(...chars.map(c => c.a1)), bb0 = Math.min(...chars.map(c => c.b0)), bb1 = Math.max(...chars.map(c => c.b1));
  const ten = bb0 / B, chi = 1 - bb1 / B, sideA0 = ba0 / A, sideA1 = 1 - (name ? Math.min(ba1, name.a1) : ba1) / A;
  const all0 = name ? Math.min(ba0, name.a0) : ba0, all1 = name ? Math.max(ba1, name.a1) : ba1;
  const L0 = all0 / A, R0 = 1 - all1 / A; // 縦書きなら左右
  const margins = V ? { 天: ten, 地: chi, 右: R0, 左: L0 } : { 上: L0, 下: R0, 左: ten, 右: chi };
  if (ten < .03) { items.push({ k: '余白', t: `${V ? '天（上）' : '左'}の余白がほとんどありません`, s: '書き出しが紙の端に寄りすぎです。少し内側から書き始めましょう', v: 1.6 }); score -= 7 }
  if (V && chi < .02 && !name) { items.push({ k: '余白', t: '地（下）の余白がありません', s: '最後の字が紙の端にぶつかっています。字の大きさを計画して下に少し余白を', v: 1.5 }); score -= 7 }
  if (Math.abs(L0 - R0) > .08) { items.push({ k: '余白', t: `${V ? (L0 > R0 ? '右' : '左') : (L0 > R0 ? '下' : '上')}に寄っています（${V ? '左右' : '上下'}の余白の差）`, s: `${V ? '左右' : '上下'}の余白が${Math.round(Math.max(L0, R0) * 100)}%と${Math.round(Math.min(L0, R0) * 100)}%。作品全体を紙の中央に置きましょう`, v: Math.abs(L0 - R0) * 12 }); score -= Math.min(10, Math.abs(L0 - R0) * 60) }
  const fill = (ba1 - ba0) * (bb1 - bb0) / (A * B);
  if (fill < .38) { items.push({ k: '余白', t: '字が小さく、紙面が余っています', s: `本文が紙の約${Math.round(fill * 100)}%しか使っていません。字を大きく、紙いっぱいに堂々と`, v: (0.5 - fill) * 8 }); score -= Math.min(12, (0.5 - fill) * 50) }
  // 6) 名前（落款）
  if (name && V) {
    const nh = name.b1 - name.b0, nw = name.a1 - name.a0;
    const lastC = chars.filter(c => c.line === lines.length - 1);
    if (name.b1 > bb1 + medSize * .1) { items.push({ k: '名前', t: '名前が本文より下に出ています', s: '名前の最後は、本文の最後の字と同じか少し上で終えるのが基本です', v: 1.6, name: 1 }); score -= 6 }
    if (name.b0 < bb0 + medSize * .5) { items.push({ k: '名前', t: '名前の書き出しが高すぎます', s: '名前は本文の1字目より下（2字目あたり）から書き始めると落ち着きます', v: 1.3, name: 1 }); score -= 5 }
    if (nw > medSize * .62) { items.push({ k: '名前', t: '名前の字が大きすぎます', s: '名前は本文の字の半分くらいの大きさが目安です。本文より目立たないように', v: 1.3, name: 1 }); score -= 5 }
    else if (nw < medSize * .25) { items.push({ k: '名前', t: '名前の字が小さすぎます', s: '細く小さすぎると作品が締まりません。本文の3〜5割の大きさで、しっかり書きましょう', v: 1, name: 1 }); score -= 4 }
    const gapN = Math.min(...(lastC.length ? lastC : chars).map(c => c.a0)) - name.a1;
    if (gapN < medSize * .08) { items.push({ k: '名前', t: '名前が本文に近すぎます', s: '本文の最後の行と名前の間に、少し白を空けましょう', v: 1.2, name: 1 }); score -= 4 }
  }
  // 数値（展覧会の傾向と比べる用）
  const inkAll = chars.reduce((p, c) => p + c.ink, 0);
  const metrics = {
    chars: chars.length, lines: lines.length, fill: +fill.toFixed(3), ten: +ten.toFixed(3), chi: +chi.toFixed(3), side: +((L0 + R0) / 2).toFixed(3),
    ink: +(inkAll / ((ba1 - ba0 + 1) * (bb1 - bb0 + 1))).toFixed(3),
    sizeVar: +cv(chars.map(c => c.size)).toFixed(3),
    centerDev: +(median(chars.filter(c => c.dev != null).map(c => Math.abs(c.dev))) || 0).toFixed(3),
    name: !!name,
  };
  items.sort((p, q) => q.v - p.v);
  return { V, lines, chars, name, items, score: Math.max(0, Math.round(score)), metrics, margins, w, h };
};

/* 線の太さ（作品全体）：字の大きさに対する比で */
AN.workStroke = function (m, w, h, chars) {
  let A = 0, P = 0; const medS = median(chars.map(c => c.size)) || 1;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (!m[i]) continue; A++; if (!m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w]) P++ }
  return +(2 * A / Math.max(1, P) / medS).toFixed(4);
};

/* 画像の線質：かすれ（墨の中の明るい部分）と、にじみ（輪郭のがたつき） */
AN.texture = function (g, m, w, h, thr) {
  let ink = 0, light = 0, edge = 0, rough = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (!m[i]) continue; ink++;
    if (g[i] > thr * .72) light++;
    const nb = m[i - 1] + m[i + 1] + m[i - w] + m[i + w]; if (nb < 4) { edge++; const nb8 = nb + m[i - w - 1] + m[i - w + 1] + m[i + w - 1] + m[i + w + 1]; if (nb8 <= 3) rough++ }
  }
  return { kasure: +(light / Math.max(1, ink)).toFixed(3), rough: +(rough / Math.max(1, edge)).toFixed(3) };
};

/* 墨量・線質（作品の写真から）
   g: 明るさ（0=黒,255=紙）, m: 墨マスク, chars: 切り出した字（layoutの結果。縦書きならa=x,b=y） */
AN.inkQuality = function (g, m, w, h, thr, lay) {
  const V = lay ? lay.V : true;
  // 1) 墨の濃さ：墨の部分の平均の暗さ（紙の白に対して）
  let sum = 0, n = 0; const paper = [];
  for (let i = 0; i < w * h; i += 7) if (!m[i]) paper.push(g[i]);
  const P = median(paper) || 240;
  for (let i = 0; i < w * h; i++) if (m[i]) { sum += g[i]; n++ }
  const density = n ? 1 - (sum / n) / P : 0;
  // 2) かすれ：線の中（墨の穴をふさいだ範囲）にある白っぽい部分
  let eA = 0, eP = 0; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; if (!m[i]) continue; eA++; if (!m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w]) eP++ }
  const wd = 2 * eA / Math.max(1, eP), R0 = Math.max(2, Math.min(8, Math.round(wd * .3))), close = new Uint8Array(w * h), dil = new Uint8Array(w * h);
  const dilate = (src, out, rr) => { // 正方形の膨張（行→列の順に、累積和で）
    const r = rr || R0, tmp = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) { let c = 0; for (let x = -r; x < w + r; x++) { const ad = x + r, rm = x - r - 1; if (ad < w && src[y * w + ad]) c++; if (rm >= 0 && src[y * w + rm]) c--; if (x >= 0 && x < w) tmp[y * w + x] = c > 0 ? 1 : 0 } }
    for (let x = 0; x < w; x++) { let c = 0; for (let y = -r; y < h + r; y++) { const ad = y + r, rm = y - r - 1; if (ad < h && tmp[ad * w + x]) c++; if (rm >= 0 && tmp[rm * w + x]) c--; if (y >= 0 && y < h) out[y * w + x] = c > 0 ? 1 : 0 } }
  };
  dilate(m, dil); const inv = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) inv[i] = dil[i] ? 0 : 1;
  const er = new Uint8Array(w * h); dilate(inv, er); for (let i = 0; i < w * h; i++) close[i] = er[i] ? 0 : 1;
  let inside = 0, light = 0, edge = 0, halo = 0;
  const kas = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) { if (!close[i] && !m[i]) continue; inside++; if (!m[i]) { light++; kas[i] = 1 } }
  // 3) にじみ：墨の輪郭から2〜3px外の帯（輪郭のぼけを除く）が、紙より目立って暗い割合
  const d1 = new Uint8Array(w * h), d3 = new Uint8Array(w * h); dilate(m, d1, 1); dilate(m, d3, 3);
  const inkG = n ? sum / n : 0, hT = P - (P - inkG) * .22;
  for (let i = 0; i < w * h; i++) { if (!d3[i] || d1[i] || close[i]) continue; edge++; if (g[i] < hT) halo++ }
  const kasure = light / Math.max(1, inside), nijimi = halo / Math.max(1, edge);
  // 4) 抑揚：細線上の線の太さのばらつき（縮小して計算）
  const k = Math.min(1, 240 / Math.max(w, h)), sw = Math.max(8, Math.round(w * k)), sh = Math.max(8, Math.round(h * k));
  const sm = new Uint8Array(N * N);
  for (let y = 0; y < Math.min(N, sh); y++) for (let x = 0; x < Math.min(N, sw); x++) { const X = Math.floor(x / k), Y = Math.floor(y / k); sm[y * N + x] = m[Math.min(h - 1, Y) * w + Math.min(w - 1, X)] }
  const sk = skeleton(sm), di = AN.dtIn(sm), ws = [];
  for (let i = 0; i < N * N; i++) if (sk[i] && di[i] >= 1) ws.push(di[i]);
  const yokuyo = cv(ws);
  // 5) 潤渇の変化：字ごとのかすれと濃さのばらつき
  const per = [];
  if (lay) for (const c of lay.chars) {
    let a = 0, l = 0, s2 = 0, n2 = 0;
    const x0 = V ? c.a0 : c.b0, x1 = V ? c.a1 : c.b1, y0 = V ? c.b0 : c.a0, y1 = V ? c.b1 : c.a1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const i = y * w + x; if (close[i] || m[i]) { a++; if (kas[i]) l++ } if (m[i]) { s2 += g[i]; n2++ } }
    per.push({ kas: l / Math.max(1, a), den: n2 ? 1 - (s2 / n2) / P : 0 });
  }
  const junkatsu = per.length >= 2 ? Math.max(...per.map(p => p.kas)) - Math.min(...per.map(p => p.kas)) : 0;
  return { density: +density.toFixed(3), kasure: +kasure.toFixed(3), nijimi: +nijimi.toFixed(3), yokuyo: +yokuyo.toFixed(3), junkatsu: +junkatsu.toFixed(3), per };
};

/* 展覧会の目安と比べて言葉にする（墨量・線質・構成の数値） */
AN.compareTargets = function (met, tg, exName) {
  const out = [], names = {
    fill: ['字の大きさ（本文が紙面に占める割合）', '字が小さく、紙面が余っています', '字が大きすぎて窮屈です'],
    stroke: ['線の太さ（字の大きさ比）', '線が細く、弱く見えます', '線が太すぎて、つぶれて見えます'],
    ink: ['墨量（本文の範囲の墨の割合）', '墨量が少なく、紙面が白っぽく見えます', '墨量が多すぎて、重く暗く見えます'],
    kasure: ['かすれ', 'かすれ（渇筆）が少なく、潤渇の変化がありません', 'かすれが多く、線が弱く見えます'],
    nijimi: ['にじみ', 'にじみが少なく、墨の潤いが感じられません', 'にじみが多く、点画がつぶれています'],
    yokuyo: ['抑揚（線の太さの変化）', '線が一本調子で、抑揚が足りません', '太細の差が大きすぎ、線が不安定です'],
  };
  for (const k in names) {
    const v = met[k], t = tg[k]; if (v == null || !t) continue;
    const [lo, hi] = t, nm = names[k];
    const st = v < lo ? 'low' : v > hi ? 'high' : 'ok';
    out.push({ key: k, label: nm[0], v, lo, hi, st, msg: st === 'ok' ? `${exName}の入賞作の範囲内です` : (st === 'low' ? nm[1] : nm[2]) });
  }
  if (tg.centerDev != null && met.centerDev != null) {
    const st = met.centerDev > tg.centerDev ? 'high' : 'ok';
    out.push({ key: 'centerDev', label: '中心線のずれ（字幅比）', v: met.centerDev, lo: 0, hi: tg.centerDev, st, msg: st === 'ok' ? '範囲内です' : `${exName}の目安より中心線がぶれています` });
  }
  return out;
};
}
if (typeof module !== 'undefined') module.exports = AN;
