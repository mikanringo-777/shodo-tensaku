/* AI（Claude）に画像を見せて講評をもらう。
   1) claude.ai のアーティファクトとして開いたとき：閲覧者のClaudeで（APIキー不要）
   2) それ以外（index.htmlを直接開いたとき）：設定したAPIキーでClaude APIへ */
{
const { $, esc, LS } = SH;
const MODEL = 'claude-opus-5-5';
const KEY = 'shodo-api-key';
let sample = null, limits = null, ready = null;

/* JSONスキーマを短く書く道具（構造化出力の条件：全項目必須・余分なし） */
const S = {
  str: d => ({ type: 'string', description: d }),
  int: (d, min, max) => ({ type: 'integer', description: d, minimum: min, maximum: max }),
  arr: (items, d) => ({ type: 'array', items, description: d }),
  obj: (props, d) => ({ type: 'object', description: d, properties: props, required: Object.keys(props), additionalProperties: false }),
  en: (vals, d) => ({ type: 'string', enum: vals, description: d }),
};
/* スキーマから「この形のJSONで」という見本を作る（アーティファクト経由のときに使う） */
function example(s) {
  if (s.type === 'object') return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, example(v)]));
  if (s.type === 'array') return [example(s.items)];
  if (s.enum) return s.enum.join('|');
  if (s.type === 'integer') return `${s.minimum ?? 0}〜${s.maximum ?? 100}の整数：${s.description || ''}`;
  return s.description || '';
}

async function init() {
  try {
    if (window.claude?.use) {
      sample = await window.claude.use('sample');
      if (sample) limits = await sample.limits().catch(() => null);
    }
  } catch (e) { sample = null }
  render();
}
const mode = () => sample && limits?.images ? 'artifact' : LS.get(KEY, '') ? 'key' : null;
const maxImages = () => mode() === 'artifact' ? limits.images.maxCount : 20;

/* 状態表示（ヘッダーのボタン） */
function render() {
  const m = mode(), b = $('aiBtn');
  b.textContent = m === 'artifact' ? 'AI講評：使えます' : m === 'key' ? 'AI講評：APIキー設定済み' : 'AI講評の設定';
  b.classList.toggle('on', !!m);
  for (const el of document.querySelectorAll('[data-ai-note]')) el.textContent = m ? '' : 'AI講評を使うには、右上の「AI講評の設定」を開いてください。計算による指摘はAIなしでも表示されます。';
  dispatchEvent(new Event('sh:ai'));
}
$('aiBtn').onclick = () => { $('aiDlg').hidden = false; $('aiKey').value = ''; $('aiState').textContent = mode() === 'artifact' ? 'claude.ai 上で開いているので、あなたのClaudeで講評します。APIキーは不要です。' : LS.get(KEY, '') ? 'APIキーはこのブラウザに保存されています。' : 'APIキーは未設定です。'; $('aiKey').focus() };
$('aiClose').onclick = () => { $('aiDlg').hidden = true };
$('aiSave').onclick = () => { const v = $('aiKey').value.trim(); if (v) LS.set(KEY, v); $('aiDlg').hidden = true; render() };
$('aiDel').onclick = () => { try { localStorage.removeItem(KEY) } catch (e) { } $('aiDlg').hidden = true; render() };
addEventListener('keydown', e => { if (e.key === 'Escape') $('aiDlg').hidden = true });

const SYSTEM = `あなたは経験豊富な書道教室の先生であり、書道展の審査経験もあります。
生徒の作品を見て、先生が朱で書き込むように、具体的で、場所が特定でき、すぐ練習に移せる指摘をします。
見る観点：
・字形：概形（字の外形）、中心線、重心、左右・上下の比率、懐の広さ、点画の長短と角度（横画の右上がり、縦画の垂直、向勢・背勢）
・筆使い：起筆（打ち込みの角度・強さ）、送筆（筆圧と速さの変化、ためらい・ふるえ）、終筆（とめ・はね・はらいの形と方向、穂先の収め方）、線質（生きた線か、かすれ・にじみ・二度書き）
・疎密：点画の間隔の均等さ、白（余白・空間）のつり合い、密にすべき所と疎にすべき所のめりはり
・行書：気脈・筆脈（点画から次の点画へ筆の気持ちが続いているか、空中の筆の通り道が自然か）、連綿、点画の省略と筆順の変化、緩急・リズム、楷書に戻っていないか
・配置（作品）：行の中心線、字間、行間、字の大小の変化、天地左右の余白、名前（落款）の位置と大きさ
指摘は学年に合った言葉づかいにします（小学生には分かりやすく、中学生以上には書道用語も使う）。
良い所もはっきり伝え、優先順位をつけます。画像に写っていないことや、確信のないことは断定しません。`;

/* 画像と指示を送り、JSONを受け取る */
async function json(task, images, schema, opt = {}) {
  const m = mode(); if (!m) throw { code: 'no_ai', message: 'AIが設定されていません' };
  images = images.filter(Boolean).slice(0, maxImages());
  if (m === 'artifact') {
    const prompt = `${SYSTEM}\n\n${task}\n\n次の形のJSONだけで答えてください（説明文は不要）。各値は日本語で：\n${JSON.stringify(example(schema), null, 1)}`;
    return sample.json(prompt, { images, modelTier: 'complex', signal: opt.signal, onText: opt.onText, cache: false });
  }
  const { default: Anthropic } = await import('https://esm.sh/@anthropic-ai/sdk@1.19.0');
  const client = new Anthropic({ apiKey: LS.get(KEY, ''), dangerouslyAllowBrowser: true });
  const content = [];
  for (const b of images) content.push({ type: 'image', source: { type: 'base64', media_type: b.type || 'image/jpeg', data: await b64(b) } });
  content.push({ type: 'text', text: task });
  const stream = client.beta.messages.stream({
    model: MODEL, max_tokens: 32000,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort: 'high', format: { type: 'json_schema', schema } },
    system: SYSTEM,
    messages: [{ role: 'user', content }],
  }, { signal: opt.signal });
  if (opt.onText) stream.on('text', (_d, snap) => opt.onText({ text: snap }));
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw { code: 'refused', message: 'AIが回答を控えました' };
  if (msg.stop_reason === 'max_tokens') throw { code: 'invalid_json', message: '回答が長すぎて途中で切れました' };
  const t = msg.content.filter(c => c.type === 'text').map(c => c.text).join('');
  return JSON.parse(t);
}
const b64 = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(b) });

/* エラーを生徒・先生向けの言葉に */
function errText(e) {
  const c = e?.code || e?.error?.type || e?.status;
  return ({
    no_ai: 'AIが設定されていません。右上の「AI講評の設定」から設定してください。',
    not_granted: 'Claudeの利用が許可されませんでした。', sampling_disabled: 'このアカウントではClaudeを使えません。',
    rate_limited: '利用が混み合っています。しばらくしてからもう一度押してください。', refused: 'AIがこの内容への回答を控えました。画像を変えてお試しください。',
    image_rejected: '画像を読み込めませんでした。JPEGかPNGでお試しください。', invalid_json: '講評の形が崩れました。もう一度押してください。',
    cancelled: '止めました。', 401: 'APIキーが正しくないようです。設定を確かめてください。', authentication_error: 'APIキーが正しくないようです。設定を確かめてください。',
    429: '利用が混み合っています。しばらくしてからもう一度押してください。',
  })[c] || ('AI講評に失敗しました。' + (e?.message ? `（${String(e.message).slice(0, 120)}）` : ''));
}

/* 実行ボタンのまわりをまとめる：考え中表示・止める・エラー */
function runner(btn, stopBtn, status) {
  let ctl = null;
  stopBtn.onclick = () => ctl?.abort();
  return async (fn) => {
    ctl = new AbortController(); btn.disabled = true; stopBtn.hidden = false; status.textContent = '先生（AI）が作品を見ています…（30秒〜2分ほど）';
    const t0 = Date.now(), tick = setInterval(() => { status.textContent = `先生（AI）が作品を見ています…　${Math.round((Date.now() - t0) / 1000)}秒` }, 1000);
    try { const r = await fn(ctl.signal); status.textContent = ''; return r }
    catch (e) { status.textContent = errText(e); return null }
    finally { clearInterval(tick); btn.disabled = false; stopBtn.hidden = true }
  };
}

/* ウェブで調べてJSONで答える（展覧会の名前から傾向を調べる） */
async function research(task, schema, opt = {}) {
  const m = mode(); if (!m) throw { code: 'no_ai', message: 'AIが設定されていません' };
  const prompt = `${SYSTEM}\n\n${task}\n\nウェブで公式の要項・受賞作の公開ページ・講評を調べてから答えてください。確かめられた事実と、推測（傾向の見立て）をはっきり分け、事実には出典URLをつけてください。次の形のJSONだけで答えてください：\n${JSON.stringify(example(schema), null, 1)}`;
  if (m === 'artifact') return sample.json(prompt, { webSearch: true, modelTier: 'complex', signal: opt.signal, cache: false });
  const { default: Anthropic } = await import('https://esm.sh/@anthropic-ai/sdk@1.19.0');
  const client = new Anthropic({ apiKey: LS.get(KEY, ''), dangerouslyAllowBrowser: true });
  const stream = client.beta.messages.stream({
    model: MODEL, max_tokens: 32000,
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    thinking: { type: 'adaptive' }, output_config: { effort: 'high' },
    tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 8 }],
    messages: [{ role: 'user', content: prompt }],
  }, { signal: opt.signal });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === 'refusal') throw { code: 'refused', message: 'AIが回答を控えました' };
  const t = msg.content.filter(c => c.type === 'text').map(c => c.text).join('');
  const f = t.match(/```(?:json)?\s*([\s\S]*?)```/), body = f ? f[1] : t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1);
  try { return JSON.parse(body) } catch (e) { throw { code: 'invalid_json', message: '調べた結果の形が崩れました' } }
}

SH.AI = { S, json, research, mode, maxImages, runner, errText, init };
init();
}
