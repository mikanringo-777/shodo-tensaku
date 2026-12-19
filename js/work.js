/* 作品添削：半紙・条幅全体の配置、墨量・線質、目標の展覧会との比較 */
{
const { $, mk, esc, loadImage, photoSet, applyThr, photoMsg, toBlob, LS, gradeOpts } = SH;
const W = { ph: null, lay: null, iq: null, met: null, view: 'marks', cmp: [] };
const cv = $('wCv'), cx = cv.getContext('2d');
$('wGrade').innerHTML = gradeOpts(LS.get('shodo-grade', '小5'));
$('wGrade').onchange = () => { LS.set('shodo-grade', $('wGrade').value); run() };

/* 目標の展覧会の選択肢（展覧会分析の一覧と共有） */
function fillEx() {
  const sel = $('wEx'), cur = sel.value || LS.get('shodo-work-ex', '');
  const list = SH.EXH ? SH.EXH.list() : [];
  sel.innerHTML = '<option value="">なし</option>' + list.map(e => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join('');
  if (list.some(e => e.id === cur)) sel.value = cur;
}
addEventListener('sh:exh', () => { fillEx(); run() });
$('wEx').onchange = () => { LS.set('shodo-work-ex', $('wEx').value); run() };

async function setImage(canvas) {
  const ph = photoSet(canvas, { flat: true }); $('wThr').value = ph.auto; applyThr(ph, ph.auto, { border: true, frac: .0008 });
  W.ph = ph; $('wMsg').textContent = photoMsg(ph); run();
}
$('wFile').addEventListener('change', async e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  try { await setImage(await loadImage(f, 1100)) } catch (_) { $('wMsg').textContent = 'この画像は読み込めませんでした。JPEGかPNGでお試しください。' }
});
$('wThr').addEventListener('input', () => { if (!W.ph) return; applyThr(W.ph, +$('wThr').value, { border: true, frac: .0008 }); $('wMsg').textContent = photoMsg(W.ph); run() });
for (const id of ['wText', 'wDir', 'wStyle', 'wName']) $(id).addEventListener(id === 'wText' ? 'input' : 'change', () => { clearTimeout(W.t); W.t = setTimeout(run, 300) });
for (const b of $('wView').querySelectorAll('button')) b.onclick = () => { W.view = b.dataset.v; for (const x of $('wView').querySelectorAll('button')) x.classList.toggle('on', x === b); draw() };

/* 見本の作品：半紙に「初日の出」と名前。少しずつ崩してある */
$('wSample').onclick = async () => {
  for (const f of ['Yuji Syuku', 'Yuji Boku']) try { await document.fonts.load(`400 100px "${f}"`, '初日の出山田花子') } catch (e) { }
  const w = 720, h = 990, c = mk(w, h), x = c.getContext('2d');
  x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, w, h); x.fillStyle = '#1A1C20'; x.textAlign = 'center'; x.textBaseline = 'middle';
  const put = (ch, px, py, s, f = 'Yuji Syuku') => { x.font = `400 ${s}px "${f}"`; x.fillText(ch, px, py) };
  put('初', 420, 150, 190); put('日', 432, 380, 170); put('の', 470, 560, 150); put('出', 410, 790, 205);
  x.font = '400 62px "Yuji Syuku"'; ['山', '田', '花', '子'].forEach((ch, i) => x.fillText(ch, 175, 560 + i * 72));
  $('wText').value = '初日の出'; $('wDir').value = 'v'; $('wName').checked = true;
  $('wMsg').textContent = '見本の作品です（3字目を右にずらし、名前を本文より下まで書いてあります）。';
  await setImage(c);
};

function exProfile() { const id = $('wEx').value; return id && SH.EXH ? SH.EXH.get(id) : null }

function run() {
  if (!W.ph) return;
  const { m, w, h, g } = W.ph;
  const lay = AN.layout(m, w, h, { vertical: $('wDir').value === 'v', text: $('wText').value, name: $('wName').checked });
  W.lay = lay;
  if (!lay) { $('wSc').textContent = '--'; $('wSummary').textContent = '墨が見つかりません。「墨の判定」を動かしてください。'; $('wIssues').innerHTML = ''; draw(); return }
  W.iq = AN.inkQuality(g, m, w, h, W.ph.thr, lay);
  W.met = { ...lay.metrics, stroke: AN.workStroke(m, w, h, lay.chars), kasure: W.iq.kasure, nijimi: W.iq.nijimi, yokuyo: W.iq.yokuyo, density: W.iq.density, junkatsu: W.iq.junkatsu };
  const ex = exProfile();
  W.cmp = ex ? AN.compareTargets(W.met, ex.targets, ex.name) : [];
  // 墨量・線質の指摘（展覧会がなくても、書道として気になる所）
  const items = [...lay.items];
  const iq = W.iq;
  if (iq.density < .55) items.push({ k: '墨量', t: '墨が薄く、線が灰色に見えます', s: '墨をよく磨る（または濃墨を使う）。薄い墨は線に深さが出ず、展覧会では弱く見えます', v: 1.4 });
  if (iq.kasure > .2) items.push({ k: '線質', t: 'かすれが多く、線が弱く見えます', s: '筆に墨を十分含ませ、墨継ぎの間隔を短く。かすれは行の終わりなど、ねらった所だけに', v: 1.3 });
  if (iq.nijimi > .16) items.push({ k: '墨量', t: 'にじみで点画がつぶれています', s: '筆の墨を硯で整えてから書く。紙に合った墨の濃さ（にじみ止めの有無）も確かめましょう', v: 1.2 });
  if (iq.yokuyo < .2 && lay.chars.length >= 2) items.push({ k: '線質', t: '線の太さが一本調子です（抑揚が少ない）', s: '起筆で押さえ、送筆で少し浮かせ、終筆でまた押さえる（または抜く）。主画は太く、ほかは控えめに', v: 1.1 });
  if (lay.chars.length >= 3 && iq.junkatsu < .03 && ex && ex.targets.kasure[1] > .1) items.push({ k: '墨量', t: '潤渇の変化がありません', s: `${ex.name}のような本格派の展覧会では、墨継ぎ直後の潤いと、行の終わりの渇筆の対比が見どころになります`, v: 1.2 });
  for (const c of W.cmp) {
    if (c.st === 'ok' || items.some(i => i.t === c.msg)) continue;
    items.push({ k: '展覧会', t: c.msg, s: `${c.label}：あなたの作品 ${fmt(c.key, c.v)}、${ex.name}の目安 ${fmt(c.key, c.lo)}〜${fmt(c.key, c.hi)}`, v: 1.25 });
  }
  items.sort((a, b) => b.v - a.v);
  let no = 0; for (const i of items) if (i.c || i.name || i.line != null) i.no = ++no;
  W.items = items;
  // 点数：配置と、展覧会の重みによる総合
  const s配置 = lay.score, s墨線 = Math.max(0, 100 - items.filter(i => i.k === '墨量' || i.k === '線質').reduce((p, i) => p + i.v * 9, 0));
  const sFit = W.cmp.length ? Math.round(W.cmp.filter(c => c.st === 'ok').length / W.cmp.length * 100) : null;
  W.scores = { 配置: s配置, 墨量線質: Math.round(s墨線), ...(sFit != null ? { 展覧会適合: sFit } : {}) };
  const total = sFit != null ? Math.round(s配置 * .4 + s墨線 * .3 + sFit * .3) : Math.round(s配置 * .6 + s墨線 * .4);
  $('wSc').textContent = total;
  $('wGradeW').textContent = total >= 90 ? '大変よい' : total >= 75 ? 'よい' : total >= 60 ? 'もう一息' : '練習あるのみ';
  $('wSummary').innerHTML = `${lay.chars.length}字・${lay.lines.length}行${lay.name ? '・名前あり' : ''}を見つけました。` + Object.entries(W.scores).map(([k, v]) => `<span class="tag">${esc(k)} ${v}</span>`).join('');
  $('wIssues').innerHTML = items.slice(0, 10).map(i => `<li><div class="no${i.no ? '' : ' g'}">${i.no || '全'}</div><div><b><span class="cat">${esc(i.k)}</span>${esc(i.t)}</b><span>${esc(i.s)}</span></div></li>`).join('') || '<li><div class="no ok">良</div><div><b>配置は整っています</b><span>中心線・字間・余白に大きな乱れはありません。</span></div></li>';
  renderMargins(); renderChars(); renderCmp(ex); draw();
}
const fmt = (k, v) => k === 'stroke' || k === 'centerDev' ? (v * 100).toFixed(1) + '%' : Math.round(v * 100) + '%';

function renderMargins() {
  const mg = W.lay.margins;
  $('wMargins').innerHTML = `<table><tbody>${Object.entries(mg).map(([k, v]) => `<tr><th>${esc(k)}</th><td class="n">${Math.round(v * 100)}%</td></tr>`).join('')}
  <tr><th>本文が紙面に占める割合</th><td class="n">${Math.round(W.met.fill * 100)}%</td></tr>
  <tr><th>墨の濃さ</th><td class="n">${Math.round(W.met.density * 100)}%</td></tr>
  <tr><th>かすれ／にじみ</th><td class="n">${Math.round(W.met.kasure * 100)}%／${Math.round(W.met.nijimi * 100)}%</td></tr>
  <tr><th>抑揚</th><td class="n">${W.met.yokuyo.toFixed(2)}</td></tr></tbody></table>
  <p class="note">余白は紙の端からの割合です。写真は紙の端で切り抜くと正確になります。</p>`;
}
function renderChars() {
  const L = W.lay, per = W.iq.per;
  $('wChars').innerHTML = `<div class="tbl"><table class="stack"><thead><tr><th>字</th><th class="n">大きさ</th><th class="n">中心のずれ</th><th class="n">かすれ</th><th class="n">墨の濃さ</th></tr></thead><tbody>${L.chars.map((c, i) => `<tr><td><span class="big">${esc(c.ch || '・')}</span> <small class="note">${c.line + 1}行${c.idx + 1}字</small></td><td class="n">${c.rsize ? Math.round(c.rsize * 100) + '%' : '—'}</td><td class="n ${Math.abs(c.dev || 0) > .12 ? 'warn' : ''}">${c.dev != null ? (c.dev > 0 ? (L.V ? '左' : '下') : (L.V ? '右' : '上')) + Math.round(Math.abs(c.dev) * 100) + '%' : '—'}</td><td class="n">${per[i] ? Math.round(per[i].kas * 100) + '%' : '—'}</td><td class="n">${per[i] ? Math.round(per[i].den * 100) + '%' : '—'}</td></tr>`).join('')}</tbody></table></div>
  <p class="note">大きさは同じ種類（漢字どうし・かなどうし）の中央値との比。中心のずれは字幅に対する割合。</p>`;
}
function renderCmp(ex) {
  $('wCmpBox').hidden = !ex; if (!ex) return;
  const rows = W.cmp.map(c => {
    const max = Math.max(c.hi * 1.6, c.v * 1.15, .01), L = c.lo / max * 100, R = c.hi / max * 100, V = Math.min(100, c.v / max * 100);
    return `<div class="rng"><div><b>${esc(c.label)}</b><small class="${c.st === 'ok' ? 'okc' : 'warn'}">${esc(c.st === 'ok' ? '範囲内' : c.st === 'low' ? '足りない' : '多すぎる')}</small></div><div class="track"><i class="band" style="left:${L}%;width:${Math.max(1, R - L)}%"></i><i class="dot ${c.st}" style="left:${V}%"></i></div><span class="n">${fmt(c.key, c.v)}</span></div>`;
  }).join('');
  $('wCmp').innerHTML = `<p class="note" style="margin-top:0">帯＝${esc(ex.name)}の入賞作の範囲（${ex.measured ? `登録した受賞作${ex.measured}点の実測` : '初期の目安'}）、点＝あなたの作品</p>${rows}
  <h4>この展覧会で上位に入るために</h4><ul>${ex.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`;
}

function draw() {
  if (!W.ph) { cv.hidden = true; $('wEmpty').hidden = false; return }
  cv.hidden = false; $('wEmpty').hidden = true;
  const { w, h } = W.ph; cv.width = w; cv.height = h;
  cx.drawImage(W.view === 'mask' ? W.ph.src : W.ph.canvas, 0, 0);
  const L = W.lay; if (!L || W.view === 'photo') return;
  const s = Math.max(w, h) / 900, V = L.V, P = (a, b) => V ? [a, b] : [b, a];
  // 字の枠
  cx.lineWidth = 2 * s; cx.strokeStyle = 'rgba(43,80,163,.7)';
  for (const c of L.chars) { const [x0, y0] = P(c.a0, c.b0), [x1, y1] = P(c.a1, c.b1); cx.strokeRect(x0, y0, x1 - x0, y1 - y0) }
  if (L.name) { const [x0, y0] = P(L.name.a0, L.name.b0), [x1, y1] = P(L.name.a1, L.name.b1); cx.setLineDash([6 * s, 5 * s]); cx.strokeRect(x0 - 4 * s, y0 - 4 * s, x1 - x0 + 8 * s, y1 - y0 + 8 * s); cx.setLineDash([]) }
  // 行の中心線（理想＝まっすぐ）と実際の中心
  L.lines.forEach((ln, li) => {
    if (ln.center == null) return; const cs = L.chars.filter(c => c.line === li), b0 = cs[0].b0 - 20 * s, b1 = cs[cs.length - 1].b1 + 20 * s;
    cx.save(); cx.setLineDash([12 * s, 8 * s]); cx.strokeStyle = 'rgba(217,56,30,.75)'; cx.lineWidth = 2.5 * s; cx.beginPath(); const [ax, ay] = P(ln.center, b0), [bx, by] = P(ln.center, b1); cx.moveTo(ax, ay); cx.lineTo(bx, by); cx.stroke(); cx.restore();
    cx.fillStyle = '#2B50A3'; cs.forEach((c, i) => { const [x, y] = P(ln.mid[i], c.cb); cx.beginPath(); cx.arc(x, y, 6 * s, 0, 7); cx.fill() });
  });
  // 番号
  cx.font = `700 ${20 * s}px "Zen Kaku Gothic New",sans-serif`; cx.textAlign = 'center'; cx.textBaseline = 'middle';
  for (const it of W.items || []) {
    if (!it.no) continue; let x, y;
    if (it.c) { const [x1, y1] = P(it.c.a1, it.c.b0); x = x1 + 18 * s; y = y1 + 6 * s }
    else if (it.name) { const [x1, y1] = P(L.name.a1, L.name.b1); x = x1 + 18 * s; y = y1 }
    else { const ln = L.lines[it.line], cs = L.chars.filter(c => c.line === it.line); const [x1, y1] = P(ln.a1, cs[0].b0); x = x1 + 18 * s; y = y1 }
    x = Math.min(w - 18 * s, Math.max(18 * s, x)); y = Math.min(h - 18 * s, Math.max(18 * s, y));
    cx.fillStyle = '#D9381E'; cx.beginPath(); cx.arc(x, y, 16 * s, 0, 7); cx.fill(); cx.fillStyle = '#fff'; cx.fillText(it.no, x, y + s);
  }
}

/* AI講評（作品全体） */
const { S: J } = SH.AI;
const SCHEMA = J.obj({
  summary: J.str('総評（3文程度。作品全体の印象、最大の長所、最大の課題）'),
  scores: J.obj(Object.fromEntries(KB.AX.map(a => [a, J.int(KB.AXD[a], 0, 100)]))),
  priorities: J.arr(J.obj({ category: J.en(['配置', '余白', '名前', '字形', '疎密', '筆遣い', '線質', '墨量', '気脈', '古典性']), where: J.str('どこか（例：2字目「日」、1行目の下半分、名前）'), problem: J.str('何が問題か'), fix: J.str('どう直すか（筆・墨・紙面計画まで具体的に）') }), '優先して直すこと（大事な順に3〜6個）'),
  good: J.arr(J.str('良い所'), '良い所（1〜3個）'),
  exhibition: J.str('目標の展覧会で上位に入るための見立て（展覧会がなければ、どんな展覧会に向くか）'),
  rinsho: J.arr(J.obj({ classic: J.str('古典名'), kyoku: J.str('臨書するとよい部分（局）'), why: J.str('この生徒に必要な理由') }), 'この生徒の課題を伸ばす古典と局（0〜3個。高校生以上や臨書の作品では必ず）'),
  practice: J.arr(J.str('練習'), '次の1〜2週間の練習メニュー'),
});
const aiRun = SH.AI.runner($('wAiGo'), $('wAiStop'), $('wAiStatus'));
$('wAiGo').onclick = () => aiRun(async signal => {
  if (!W.ph || !W.lay) throw { code: 'x', message: '作品の写真がありません' };
  const ex = exProfile(), imgs = [await toBlob(W.ph.canvas)];
  const mk2 = mk(W.ph.w, W.ph.h), save = W.view; W.view = 'marks'; draw(); mk2.getContext('2d').drawImage(cv, 0, 0); W.view = save; draw(); imgs.push(await toBlob(mk2));
  const facts = (W.items || []).slice(0, 12).map(i => `・[${i.k}] ${i.t}：${i.s}`).join('\n');
  const exText = ex ? `目標の展覧会：${ex.name}（${ex.org || ''}）
要項の事実：${ex.facts.map(f => f.t).join(' ／ ')}
現場の見立て：${ex.view.join(' ／ ')}
審査で重い観点（1〜5）：${KB.AX.map(a => `${a}${ex.weights[a]}`).join('、')}
入賞作の数値の目安：${Object.entries(ex.targets).map(([k, v]) => `${k}=${Array.isArray(v) ? v.join('〜') : v}`).join('、')}${ex.measured ? `（登録した受賞作${ex.measured}点の実測）` : '（初期の目安）'}
${ex.aiSummary ? '受賞作の分析結果：' + ex.aiSummary : ''}` : '目標の展覧会：なし';
  const task = `書道作品（${$('wDir').value === 'v' ? '縦書き' : '横書き'}、${$('wStyle').value === 'gyosho' ? '行書' : '楷書'}）を講評してください。
本文：${$('wText').value || '（画像から読み取ってください）'}　学年：${$('wGrade').value}　名前：${$('wName').checked ? 'あり' : 'なし'}
画像1：作品の写真。画像2：アプリの計測（青枠＝切り出した字、朱の点線＝行の中心線、青点＝各字の中心、朱の番号＝指摘）。
計測値：${JSON.stringify(W.met)}
アプリの指摘（参考。画像で確かめ、違えば画像を優先）：
${facts}
${exText}
配置だけでなく、墨量（濃さ・潤渇・にじみ）、線質（線の強さ・深さ・抑揚・速度感、起筆送筆終筆）、疎密、${$('wStyle').value === 'gyosho' ? '気脈、' : ''}古典性まで、書道の専門家として理論的に見てください。展覧会の観点に沿って採点してください。`;
  const r = await SH.AI.json(task, imgs, SCHEMA, { signal });
  renderAI(r); return r;
});
function renderAI(r) {
  const li = a => (a || []).map(x => `<li>${esc(x)}</li>`).join('');
  $('wAiOut').innerHTML = `<p class="lead">${esc(r.summary)}</p>
  <div class="sub">${Object.entries(r.scores || {}).map(([k, v]) => `<span>${esc(k)}<b>${esc(v)}</b></span>`).join('')}</div>
  <h4>優先して直すこと</h4><ol class="issues">${(r.priorities || []).map((p, i) => `<li><div class="no">${i + 1}</div><div><b><span class="cat">${esc(p.category)}</span>${esc(p.where)}：${esc(p.problem)}</b><span>${esc(p.fix)}</span></div></li>`).join('')}</ol>
  <h4>良い所</h4><ul>${li(r.good)}</ul>
  <h4>展覧会に向けて</h4><p>${esc(r.exhibition)}</p>
  ${(r.rinsho || []).length ? `<h4>おすすめの臨書</h4><ul>${r.rinsho.map(x => `<li><b>${esc(x.classic)}</b>　${esc(x.kyoku)}<br><span class="note">${esc(x.why)}</span></li>`).join('')}</ul>` : ''}
  <h4>次の練習</h4><ul>${li(r.practice)}</ul>`;
}
addEventListener('sh:ai', () => { $('wAiGo').hidden = !SH.AI.mode() });
addEventListener('sh:tab', e => { if (e.detail === 'work') fillEx() });
fillEx();
}
