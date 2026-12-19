/* 展覧会分析：展覧会ごとの特徴（事実・見立て・重み・目安）、受賞作の登録と実測、臨書と局、学年別課題、AI分析、名前から調べる */
{
const { $, mk, esc, fromImage, photoSet, applyThr, imgFromURL, thumbURL, toBlob, DB, LS, GRADES } = SH;
const PRIZES = ['最高賞', '特別賞', '金賞', '銀賞', '銅賞', '特選', '秀作', '入選'];
const upper = p => PRIZES.indexOf(p) >= 0 && PRIZES.indexOf(p) <= 5;
const METRICS = [['fill', '字の大きさ（紙面比）'], ['stroke', '線の太さ（字の大きさ比）'], ['ink', '墨量'], ['density', '墨の濃さ'], ['kasure', 'かすれ'], ['nijimi', 'にじみ'], ['yokuyo', '抑揚'], ['centerDev', '中心線のずれ']];
let ST = { custom: [], edits: {}, works: {}, ai: {} }, cur = LS.get('shodo-ex-cur', 'shogaten');
const save = () => DB.set('exh', ST);

/* ---------- 展覧会の一覧と統合 ---------- */
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); if (!s.length) return null; const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo) };
function measured(id) {
  const ws = (ST.works[id] || []).filter(w => w.met); if (ws.length < 3) return null;
  const up = ws.filter(w => upper(w.prize)), base = up.length >= 3 ? up : ws, t = {};
  // 点数が少ないと範囲が狭くなりすぎるので、観点ごとに最低限の幅（計測の誤差・紙や撮影の違いの分）をとる
  const MINW = { fill: .08, stroke: .015, ink: .06, kasure: .06, nijimi: .05, yokuyo: .1, centerDev: .04 }, f = n => +n.toFixed(3);
  for (const [k] of METRICS) {
    if (k === 'density') continue; const v = base.map(w => w.met[k]).filter(x => x != null); if (v.length < 3) continue;
    if (k === 'centerDev') { t[k] = f(Math.max(q(v, .8), MINW[k])); continue }
    let a = q(v, .2), b = q(v, .8); const need = (MINW[k] || 0) - (b - a);
    if (need > 0) { a -= need / 2; b += need / 2 } t[k] = [f(Math.max(0, a)), f(b)];
  }
  return { t, n: base.length };
}
function merge(e) {
  const ed = ST.edits[e.id] || {}, me = measured(e.id), ai = ST.ai[e.id];
  return { ...e, view: ed.view || e.view, weights: { ...e.weights, ...(ed.weights || {}) }, notes: ed.notes || '', targets: { ...e.targets, ...(me ? me.t : {}) }, measured: me ? me.n : 0, aiSummary: ai ? ai.overview : '' };
}
SH.EXH = {
  list: () => [...KB.EX, ...ST.custom].map(merge),
  get: id => { const e = [...KB.EX, ...ST.custom].find(x => x.id === id); return e ? merge(e) : null },
};
const changed = () => { save(); dispatchEvent(new Event('sh:exh')); render() };

/* ---------- 描画 ---------- */
function renderList() {
  $('exList').innerHTML = SH.EXH.list().map(e => `<button class="btn${e.id === cur ? ' on' : ''}" data-ex="${esc(e.id)}">${esc(e.name)}<small>${esc(e.org || '')}${(ST.works[e.id] || []).length ? `・受賞作${ST.works[e.id].length}点` : ''}</small></button>`).join('');
}
function render() {
  renderList();
  const e = SH.EXH.get(cur);
  $('exEmpty').hidden = !!e; $('exBody').hidden = !e; if (!e) return;
  const ws = ST.works[e.id] || [], ai = ST.ai[e.id];
  const isCustom = ST.custom.some(c => c.id === e.id);
  $('exBody').innerHTML = `
  <div class="ph"><div><h2>${esc(e.name)}</h2><p class="note" style="margin:4px 0 0">${esc(e.org || '')} ${(e.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</p></div>
    <div class="ctl" style="margin:0">${e.awards ? `<a class="btn" href="${esc(safeURL(e.awards))}" target="_blank" rel="noopener">受賞作・結果の公開ページ</a>` : ''}${isCustom ? '<button class="btn" data-act="del">この展覧会を削除</button>' : ''}</div></div>

  <div class="grid2">
    <div class="panel"><h3>要項の事実</h3>
      ${e.facts.length ? `<ul class="facts">${e.facts.map(f => `<li>${esc(f.t)}${f.src ? ` <a href="${esc(safeURL(f.src))}" target="_blank" rel="noopener" class="src">出典</a>` : ''}</li>`).join('')}</ul>` : '<p class="note">まだありません。</p>'}
      <p class="note">要項は年度ごとに変わります。出品前に最新の要項を確かめてください。</p>
    </div>
    <div class="panel"><h3>現場の見立て（審査の傾向）</h3>
      <p class="note" style="margin-top:0">先生の経験で書き換えられます。AIの分析と添削の採点に使います。</p>
      <textarea id="exView" rows="5">${esc(e.view.join('\n'))}</textarea>
      <div class="ctl"><button class="btn" data-act="saveView">見立てを保存</button></div>
    </div>
  </div>

  <div class="panel"><h3>審査で重く見られる観点</h3>
    <div class="axes">${KB.AX.map(a => `<label class="axis"><span><b>${a}</b><small>${esc(KB.AXD[a])}</small></span><input type="range" min="1" max="5" step="1" value="${e.weights[a]}" data-ax="${a}" aria-label="${a}の重み"><output>${e.weights[a]}</output></label>`).join('')}</div>
    <p class="note">作品添削で「目標の展覧会」に選ぶと、この重みで講評・採点します。</p>
  </div>

  <div class="panel"><h3>入賞作の数値の目安</h3>
    <p class="note" style="margin-top:0">${e.measured ? `登録した受賞作（${upperCount(ws) >= 3 ? '上位賞' : '全体'}${e.measured}点）の実測による範囲です。` : '初期の目安です。受賞作を3点以上登録すると、実測の範囲に置き換わります。'}</p>
    <div class="tbl"><table><thead><tr><th>観点</th><th class="n">入賞作の範囲</th></tr></thead><tbody>${METRICS.filter(([k]) => e.targets[k] != null).map(([k, n]) => `<tr><td>${n}</td><td class="n">${Array.isArray(e.targets[k]) ? `${pc(k, e.targets[k][0])}〜${pc(k, e.targets[k][1])}` : `${pc(k, e.targets[k])}以内`}</td></tr>`).join('')}</tbody></table></div>
  </div>

  <div class="panel"><h3>上位に入るための指導ポイント</h3><ol class="plain">${e.points.map(p => `<li>${esc(p)}</li>`).join('')}</ol></div>

  <h3>受賞作</h3>
  <div class="ctl" style="margin-top:0">
    <label class="file btn pri">受賞作の画像を追加（複数可）<input type="file" id="exFiles" accept="image/*" multiple></label>
    <span class="note" style="margin:0">公開ページのスクリーンショットでかまいません。1作品ずつ範囲を選んで登録します。</span>
  </div>
  <div class="works">${ws.map(w => `<div class="wcard" data-w="${esc(w.id)}"><div class="im"><img src="${esc(w.thumb)}" alt="受賞作"></div><div class="f">
    <select data-f="prize" aria-label="賞">${PRIZES.map(p => `<option${p === w.prize ? ' selected' : ''}>${p}</option>`).join('')}</select>
    <div class="row"><select data-f="grade" aria-label="学年">${GRADES.map(g => `<option${g === w.grade ? ' selected' : ''}>${g}</option>`).join('')}</select><input data-f="kadai" value="${esc(w.kadai || '')}" placeholder="課題・古典" aria-label="課題"></div>
    <div class="row"><small class="note" style="margin:0;flex:1">${w.met ? `大きさ${pc('fill', w.met.fill)}・線${pc('stroke', w.met.stroke)}` : '計測できませんでした'}</small><button class="btn" data-act="rmw">削除</button></div></div></div>`).join('') || '<p class="note">まだ登録がありません。</p>'}</div>

  ${ws.length >= 2 ? `<h3>受賞作の数値傾向</h3>${statsTable(ws)}` : ''}

  <div class="panel"><h3>臨書：おすすめの古典と局（高校生以上）</h3>
    <div class="cards">${e.rinsho.map(k => KB.CL[k]).filter(Boolean).map(c => `<div class="panel"><h4>${esc(c.n)}</h4><p class="note" style="margin:0">${esc(c.who)}・${esc(c.sho)}・難しさ${'●'.repeat(c.lv)}${'○'.repeat(5 - c.lv)}</p><p>${esc(c.feat)}</p><p><b>学ぶこと：</b>${esc(c.learn)}</p><b>局の候補</b><ul>${c.kyoku.map(k => `<li><b>${esc(k.w)}</b><br><span class="note">${esc(k.why)}</span></li>`).join('')}</ul></div>`).join('')}</div>
    <details><summary>局（臨書する部分）の選び方</summary><dl class="dl">${KB.KYOKU.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl></details>
  </div>

  <div class="panel"><h3>学年別の課題の考え方</h3><dl class="dl">${Object.entries(KB.GRADE_TIPS).map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl></div>

  <div class="panel ai"><h3>AIによる傾向分析・学年別課題・上位への指導</h3>
    <p class="note" data-ai-note></p>
    <label class="form"><span class="note" style="margin:0">募集要項のメモ（今年の課題・用紙・部門など）</span><textarea id="exNotes" rows="3">${esc(e.notes)}</textarea></label>
    <div class="ctl"><button class="btn pri" id="exAiGo">受賞作と特徴から分析する</button><button class="btn" id="exAiStop" hidden>止める</button></div>
    <p class="status" id="exAiStatus"></p>
    <div id="exAiOut">${ai ? aiHTML(ai) : ''}</div>
  </div>`;
  wire(e);
}
const upperCount = ws => ws.filter(w => upper(w.prize)).length;
const pc = (k, v) => v == null ? '—' : k === 'stroke' || k === 'centerDev' ? (v * 100).toFixed(1) + '%' : k === 'yokuyo' ? v.toFixed(2) : Math.round(v * 100) + '%';
const safeURL = u => /^https?:\/\//.test(String(u)) ? u : '#';
const med = a => q(a, .5);
function statsTable(ws) {
  const up = ws.filter(w => w.met && upper(w.prize)), lo = ws.filter(w => w.met && !upper(w.prize)), all = ws.filter(w => w.met);
  const rows = METRICS.map(([k, n]) => {
    const a = med(up.map(w => w.met[k])), b = med(lo.map(w => w.met[k])), c = med(all.map(w => w.met[k]));
    let d = ''; if (a != null && b != null && b > 0) { const r = a / b; if (r > 1.12) d = `上位が約${r.toFixed(1)}倍`; else if (r < .89) d = `上位が約${Math.round((1 - r) * 100)}%少ない`; else d = 'ほぼ同じ' }
    return `<tr><td>${n}</td><td class="n">${pc(k, a)}</td><td class="n">${pc(k, b)}</td><td class="n">${pc(k, c)}</td><td>${d}</td></tr>`;
  }).join('');
  const byG = {}; for (const w of all) (byG[w.grade] ||= []).push(w);
  return `<div class="tbl"><table class="stack"><thead><tr><th>観点</th><th class="n">上位賞（${up.length}）</th><th class="n">それ以外（${lo.length}）</th><th class="n">全体（${all.length}）</th><th>差</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="note">上位賞＝最高賞〜特選。中央値で比べています。学年：${Object.entries(byG).map(([g, a]) => `${esc(g)} ${a.length}点`).join('、')}</p>`;
}
function aiHTML(r) {
  const li = a => (a || []).map(x => `<li>${esc(x)}</li>`).join('');
  return `<p class="lead">${esc(r.overview)}</p>
  <h4>書風の傾向</h4><ul>${li(r.style_trends)}</ul>
  <h4>上位作品に共通すること</h4><ul>${(r.winning_traits || []).map(t => `<li><b>${esc(t.point)}</b><br><span class="note">${esc(t.evidence)}</span></li>`).join('')}</ul>
  <h4>審査で見られる観点</h4><ul>${li(r.judging_points)}</ul>
  <h4>学年別のおすすめ課題</h4><div class="tbl"><table class="stack"><thead><tr><th>学年</th><th>課題</th><th>理由・書き方</th></tr></thead><tbody>${(r.grade_kadai || []).map(g => `<tr><td>${esc(g.grade)}</td><td class="big">${(g.kadai || []).map(esc).join('<br>')}</td><td>${esc(g.reason)}</td></tr>`).join('')}</tbody></table></div>
  <h4>臨書（高校生以上）：古典と局</h4><ul>${(r.rinsho || []).map(x => `<li><b>${esc(x.classic)}</b>　${esc(x.kyoku)}<br><span class="note">${esc(x.why)}</span></li>`).join('')}</ul>
  <h4>上位に入るための指導計画</h4><ol class="plan">${(r.coaching_plan || []).map(p => `<li><b>${esc(p.when)}：${esc(p.goal)}</b><br>${esc(p.practice)}</li>`).join('')}</ol>
  ${(r.cautions || []).length ? `<h4>注意点</h4><ul>${li(r.cautions)}</ul>` : ''}
  ${(r.sources || []).length ? `<h4>出典</h4><ul>${r.sources.filter(s => /^https?:/.test(s.url || '')).map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title || s.url)}</a></li>`).join('')}</ul>` : ''}`;
}

/* ---------- 操作 ---------- */
function wire(e) {
  const body = $('exBody');
  body.querySelectorAll('input[data-ax]').forEach(r => r.oninput = () => {
    r.nextElementSibling.textContent = r.value;
    (ST.edits[e.id] ||= {}).weights = { ...(ST.edits[e.id].weights || {}), [r.dataset.ax]: +r.value }; save(); dispatchEvent(new Event('sh:exh'));
  });
  body.querySelector('[data-act=saveView]').onclick = ev => { (ST.edits[e.id] ||= {}).view = $('exView').value.split('\n').map(s => s.trim()).filter(Boolean); save(); ev.target.textContent = '保存しました'; dispatchEvent(new Event('sh:exh')) };
  $('exNotes').onchange = () => { (ST.edits[e.id] ||= {}).notes = $('exNotes').value; save() };
  const del = body.querySelector('[data-act=del]'); if (del) del.onclick = () => { if (del.dataset.sure) { ST.custom = ST.custom.filter(c => c.id !== e.id); delete ST.works[e.id]; delete ST.ai[e.id]; cur = 'shogaten'; changed() } else { del.dataset.sure = 1; del.textContent = 'もう一度押すと削除' } };
  body.querySelectorAll('.wcard').forEach(card => {
    const w = (ST.works[e.id] || []).find(x => x.id === card.dataset.w);
    card.querySelectorAll('[data-f]').forEach(inp => inp.onchange = () => { w[inp.dataset.f] = inp.value; changed() });
    card.querySelector('[data-act=rmw]').onclick = () => { ST.works[e.id] = ST.works[e.id].filter(x => x !== w); changed() };
  });
  $('exFiles').onchange = ev => addFiles(e.id, [...ev.target.files]);
  const run = SH.AI.runner($('exAiGo'), $('exAiStop'), $('exAiStatus'));
  $('exAiGo').hidden = !SH.AI.mode();
  $('exAiGo').onclick = () => run(signal => analyzeAI(e, signal));
}
$('exList').onclick = ev => { const b = ev.target.closest('[data-ex]'); if (!b) return; cur = b.dataset.ex; LS.set('shodo-ex-cur', cur); render() };
$('exAdd').onclick = () => {
  const name = $('exName').value.trim(); if (!name) { $('exName').focus(); return }
  const id = 'c' + Date.now().toString(36);
  ST.custom.push({ id, name: name + ($('exYear').value.trim() ? `（${$('exYear').value.trim()}）` : ''), org: '', tags: ['登録'], facts: [], view: [], weights: { 規範性: 3, 古典性: 3, 迫力: 3, 墨量: 3, 線質: 3, 構成: 3 }, targets: { fill: [.55, .72], stroke: [.07, .11], ink: [.22, .36], kasure: [0, .12], nijimi: [0, .1], yokuyo: [.26, .5], centerDev: .1 }, points: [], rinsho: ['kyuseikyu', 'shuuou', 'ganrin'] });
  cur = id; LS.set('shodo-ex-cur', cur); $('exName').value = ''; $('exYear').value = ''; changed();
};

/* 名前から調べる（AI＋ウェブ検索） */
const { S: J } = SH.AI;
const R_SCHEMA = J.obj({
  name: J.str('展覧会の正式名称'), org: J.str('主催'),
  facts: J.arr(J.obj({ t: J.str('要項などで確かめた事実（部門・対象・用紙・課題・規定・審査の方法）'), src: J.str('出典URL') }), '確かめた事実（出典つき）'),
  awards: J.str('受賞作・結果を公開しているページのURL（なければ空）'),
  view: J.arr(J.str('傾向の見立て'), '審査の傾向の見立て（講評や受賞作から読み取れること。推測であることが分かる書き方で）'),
  weights: J.obj(Object.fromEntries(KB.AX.map(a => [a, J.int(KB.AXD[a] + 'の重さ', 1, 5)]))),
  points: J.arr(J.str('指導ポイント'), '上位に入るための具体的な指導ポイント（4〜6個）'),
  rinsho: J.arr(J.en(Object.keys(KB.CL), '古典のID'), `この展覧会に向く古典（次のIDから3〜6個：${Object.entries(KB.CL).map(([k, v]) => `${k}=${v.n}`).join('、')}）`),
  fill: J.int('入賞作で本文が紙面に占める割合の目安（%）', 30, 95), stroke: J.int('線の太さ÷字の大きさの目安（%）', 4, 20), kasure: J.int('かすれの多さの目安（%）', 0, 30),
});
$('exSearch').onclick = () => searchRun(async signal => {
  const name = $('exQuery').value.trim(); if (!name) { $('exQuery').focus(); throw { code: 'x', message: '名前を入れてください' } }
  const r = await SH.AI.research(`書道展「${name}」について調べ、書道教室の先生が生徒を上位入賞させるための資料を作ってください。部門・対象・用紙・課題・審査、受賞作の公開場所、講評や受賞作から読み取れる審査の傾向（書写的な正確さ重視か、本格的な表現重視か、大きさ・墨量・線質・構成のどれが評価されるか）を調べてください。`, R_SCHEMA, { signal });
  const id = 'c' + Date.now().toString(36), f = (v, d) => Number.isFinite(+v) ? +v / 100 : d;
  ST.custom.push({ id, name: String(r.name || name), org: String(r.org || ''), tags: ['ウェブで調査'], facts: (r.facts || []).filter(x => x && x.t).map(x => ({ t: String(x.t), src: /^https?:/.test(x.src || '') ? x.src : '' })), awards: /^https?:/.test(r.awards || '') ? r.awards : '', view: (r.view || []).map(String), weights: Object.fromEntries(KB.AX.map(a => [a, Math.max(1, Math.min(5, +(r.weights || {})[a] || 3))])), points: (r.points || []).map(String), rinsho: (r.rinsho || []).filter(k => KB.CL[k]),
    targets: { fill: [Math.max(.3, f(r.fill, .62) - .08), Math.min(.95, f(r.fill, .62) + .08)], stroke: [f(r.stroke, .09) * .8, f(r.stroke, .09) * 1.25], ink: [.22, .38], kasure: [Math.max(0, f(r.kasure, .06) - .05), f(r.kasure, .06) + .06], nijimi: [0, .1], yokuyo: [.26, .5], centerDev: .1 } });
  cur = id; LS.set('shodo-ex-cur', cur); $('exQuery').value = ''; changed(); return r;
});
const searchRun = SH.AI.runner($('exSearch'), $('exSearchStop'), $('exSearchStatus'));

/* AI分析 */
const A_SCHEMA = J.obj({
  overview: J.str('この展覧会の傾向の総括（3〜4文）'),
  style_trends: J.arr(J.str('傾向'), '書風・書体・用紙・字数・墨量・線質の傾向'),
  winning_traits: J.arr(J.obj({ point: J.str('上位作品に共通すること'), evidence: J.str('根拠（どの受賞作のどこに見えるか、数値の差など）') }), '上位作品に共通すること（3〜6個）'),
  judging_points: J.arr(J.str('観点'), '審査で見られていると考えられる観点'),
  grade_kadai: J.arr(J.obj({ grade: J.str('学年（例：小1・2、中学、高校）'), kadai: J.arr(J.str('課題の語句や古典の局'), '課題'), reason: J.str('なぜこの課題か、どう書けば上位に入れるか') }), '学年別のおすすめ課題（幼児〜高校）'),
  rinsho: J.arr(J.obj({ classic: J.str('古典名'), kyoku: J.str('局（どの部分か）'), why: J.str('この展覧会で評価される理由') }), '高校生以上の臨書：古典と局（2〜4個）'),
  coaching_plan: J.arr(J.obj({ when: J.str('時期（例：締切8週前）'), goal: J.str('目標'), practice: J.str('具体的な練習') }), '上位に入るための指導計画（4〜6段階）'),
  cautions: J.arr(J.str('注意点'), '規定・落款・用紙などの注意点'),
});
async function analyzeAI(e, signal) {
  const ws = ST.works[e.id] || [], n = Math.min(ws.length, SH.AI.maxImages()), imgs = [], desc = [];
  const pick = [...ws].sort((a, b) => PRIZES.indexOf(a.prize) - PRIZES.indexOf(b.prize)).slice(0, n);
  for (const w of pick) { const im = await imgFromURL(w.thumb), c = mk(im.width, im.height); c.getContext('2d').drawImage(im, 0, 0); imgs.push(await toBlob(c)); desc.push(`${imgs.length}枚目：${w.prize}・${w.grade}${w.kadai ? '・' + w.kadai : ''}（計測：${w.met ? Object.entries(w.met).map(([k, v]) => `${k}=${v}`).join(' ') : 'なし'}）`) }
  const task = `書道展「${e.name}」の傾向を分析し、書道教室の先生が生徒を上位入賞させるための資料を作ってください。
主催：${e.org || '不明'}
要項の事実：${e.facts.map(f => f.t).join(' ／ ') || '不明'}
先生の見立て：${e.view.join(' ／ ') || 'なし'}
重く見られる観点（1〜5）：${KB.AX.map(a => `${a}${e.weights[a]}`).join('、')}
募集要項のメモ：${$('exNotes').value || 'なし'}
登録された受賞作：${desc.length ? '\n' + desc.join('\n') : 'なし（受賞作の画像がないので、事実と見立てと書道の理論から分析してください）'}
アプリにある古典：${Object.values(KB.CL).map(c => `${c.n}（${c.sho}）`).join('、')}
計測値の意味：fill=本文が紙面に占める割合、stroke=線の太さ÷字の大きさ、ink=墨の割合、kasure=かすれ、nijimi=にじみ、yokuyo=抑揚、centerDev=中心線のずれ。
受賞作の画像と数値から読み取れることを根拠に、事実と推測を分けて書いてください。学年別の課題は、この展覧会の課題の決まり（指定課題か自由か）に従ってください。高校生の臨書は、古典名と具体的な局（どの部分か、何字か）まで挙げてください。`;
  const r = await SH.AI.json(task, imgs, A_SCHEMA, { signal });
  ST.ai[e.id] = r; save(); $('exAiOut').innerHTML = aiHTML(r); dispatchEvent(new Event('sh:exh')); return r;
}

/* ---------- 受賞作の登録（切り抜き） ---------- */
const crop = { img: null, r: null, queue: [], ex: null, k: 1 };
const cc = $('cropCv'), cctx = cc.getContext('2d');
async function addFiles(exId, files) { crop.queue = files; crop.ex = exId; next() }
async function next() {
  const f = crop.queue.shift(); if (!f) { $('cropDlg').hidden = true; return }
  try { const url = URL.createObjectURL(f); crop.img = await imgFromURL(url) } catch (e) { return next() }
  const im = crop.img, k = Math.min(1, 1400 / Math.max(im.naturalWidth, im.naturalHeight)); crop.k = k;
  cc.width = Math.round(im.naturalWidth * k); cc.height = Math.round(im.naturalHeight * k); crop.r = null; drawCrop();
  $('cropInfo').textContent = `残り${crop.queue.length}枚`; $('cropDlg').hidden = false;
}
function drawCrop() {
  cctx.drawImage(crop.img, 0, 0, cc.width, cc.height); const r = crop.r; if (!r) return;
  cctx.fillStyle = 'rgba(0,0,0,.45)'; cctx.fillRect(0, 0, cc.width, r.y); cctx.fillRect(0, r.y + r.h, cc.width, cc.height - r.y - r.h); cctx.fillRect(0, r.y, r.x, r.h); cctx.fillRect(r.x + r.w, r.y, cc.width - r.x - r.w, r.h);
  cctx.strokeStyle = '#D9381E'; cctx.lineWidth = 3; cctx.strokeRect(r.x, r.y, r.w, r.h);
}
let drag = null;
const cpos = e => { const b = cc.getBoundingClientRect(); return { x: (e.clientX - b.left) * cc.width / b.width, y: (e.clientY - b.top) * cc.height / b.height } };
cc.addEventListener('pointerdown', e => { e.preventDefault(); cc.setPointerCapture(e.pointerId); drag = cpos(e) });
cc.addEventListener('pointermove', e => { if (!drag) return; const p = cpos(e); crop.r = { x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) }; drawCrop() });
cc.addEventListener('pointerup', () => { drag = null });
$('cropSkip').onclick = next;
$('cropAll').onclick = () => { crop.r = null; commit() };
$('cropOk').onclick = commit;
function commit() {
  const r = crop.r && crop.r.w > 20 && crop.r.h > 20 ? { x: crop.r.x / crop.k, y: crop.r.y / crop.k, w: crop.r.w / crop.k, h: crop.r.h / crop.k } : null;
  const c = fromImage(crop.img, 1000, r);
  let met = null;
  try {
    const ph = photoSet(c, { flat: true }); applyThr(ph, ph.auto, { border: true, frac: .0008 });
    const lay = AN.layout(ph.m, ph.w, ph.h, { vertical: ph.h >= ph.w * .9, name: true });
    if (lay) { const iq = AN.inkQuality(ph.g, ph.m, ph.w, ph.h, ph.thr, lay); met = { fill: lay.metrics.fill, stroke: AN.workStroke(ph.m, ph.w, ph.h, lay.chars), ink: lay.metrics.ink, density: iq.density, kasure: iq.kasure, nijimi: iq.nijimi, yokuyo: iq.yokuyo, centerDev: lay.metrics.centerDev, chars: lay.chars.length } }
  } catch (e) { met = null }
  (ST.works[crop.ex] ||= []).push({ id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), thumb: thumbURL(c, 560), prize: '入選', grade: LS.get('shodo-grade', '高校'), kadai: '', met });
  save(); dispatchEvent(new Event('sh:exh')); render(); next();
}

/* 起動 */
(async () => { const s = await DB.get('exh'); if (s && typeof s === 'object') ST = { custom: [], edits: {}, works: {}, ai: {}, ...s }; dispatchEvent(new Event('sh:exh')); render() })();
addEventListener('sh:ai', () => { const b = $('exAiGo'); if (b) b.hidden = !SH.AI.mode(); $('exSearch').hidden = !SH.AI.mode() });
}
