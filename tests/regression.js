#!/usr/bin/env node
/*
 * 書道添削 回帰テスト
 *   使い方: node regression.js [htmlのパス] [--strict] [--headed]
 *     htmlのパス 省略時はリポジトリ直下の index.html
 *     --strict   「既知の不具合チェック」も合否判定に含める（修正確認用）
 *   主要シナリオが1つでも FAIL なら終了コード1。
 *   スクリーンショットはこのスクリプトと同じディレクトリに reg-*.png で保存。
 *
 * セレクタ方針: まずロール/ラベル/見出しテキストで探し、見つからなければ現行の id にフォールバック。
 */
const path = require('path');
const { chromium, devices } = require('playwright');

const args = process.argv.slice(2);
const STRICT = args.includes('--strict');
const HEADED = args.includes('--headed');
const htmlArg = args.find(a => !a.startsWith('--')) || require('path').join(__dirname, '..', 'index.html');
const URL = 'file://' + path.resolve(htmlArg);
const OUT = __dirname;
const shot = name => path.join(OUT, `reg-${name}.png`);

/* ------------------------------------------------------------ 結果集計 */
const results = [];
function record(group, name, ok, detail = '') {
  results.push({ group, name, ok, detail });
  const tag = ok ? 'PASS' : group === 'main' || STRICT ? 'FAIL' : 'KNOWN-FAIL';
  console.log(`${tag.padEnd(10)} ${name}${detail ? '  — ' + detail : ''}`);
}
async function scenario(group, name, fn) {
  try {
    const r = await fn();
    if (r && typeof r === 'object') record(group, name, !!r.ok, r.detail || '');
    else record(group, name, !!r);
  } catch (e) {
    record(group, name, false, 'EXCEPTION: ' + String(e && e.message || e).split('\n')[0]);
  }
}

/* ------------------------------------------------------------ ロケータ（壊れにくさ優先） */
async function first(...locs) {
  for (const l of locs) { try { if (await l.count()) return l.first(); } catch (_) {} }
  return locs[locs.length - 1];
}
const section = (page, heading) => page.locator('section').filter({ has: page.getByRole('heading', { name: heading, exact: true }) });
const userSec = page => section(page, 'あなたの字');
const modelSec = page => section(page, 'お手本');
async function getBtn(page, scope, name, id) { return first(scope.getByRole('button', { name, exact: true }), page.locator('#' + id)); }
async function padCanvas(page) { return first(page.locator('#uCv'), userSec(page).locator('canvas:visible').last()); }
async function modelCanvas(page) { return first(page.locator('#mCv'), modelSec(page).locator('canvas').first()); }
async function charInput(page) { return first(page.locator('#mChar'), page.getByLabel('文字', { exact: false })); }

/* 点数（数値 or null）を読む。#sc を優先、無ければ「NN点」をテキストから探す */
async function readScore(page) {
  return page.evaluate(() => {
    const el = document.getElementById('sc');
    let t = el ? el.textContent : '';
    if (!el) { const m = document.body.innerText.match(/(\d{1,3})\s*点/); t = m ? m[1] : ''; }
    t = (t || '').trim();
    return /^\d{1,3}$/.test(t) ? +t : null;
  });
}
async function readSummary(page) {
  return page.evaluate(() => (document.getElementById('summary') || {}).textContent || '');
}
/* 添削の debounce と計算を待ち、点数が 600ms 安定するまで待つ */
async function settleScore(page, timeout = 6000) {
  const t0 = Date.now(); let prev = Symbol(), stableSince = Date.now();
  await page.waitForTimeout(350);
  // 改修版は書き終えてから約1.2秒待って添削する。添削待ちの間は #res[aria-busy=true]
  while (Date.now() - t0 < timeout && await page.evaluate(() => !!document.querySelector('[aria-busy="true"]'))) await page.waitForTimeout(100);
  while (Date.now() - t0 < timeout) {
    const s = await readScore(page);
    if (s !== prev) { prev = s; stableSince = Date.now(); }
    else if (Date.now() - stableSince >= 600) return s;
    await page.waitForTimeout(100);
  }
  return readScore(page);
}

/* ------------------------------------------------------------ 描画ヘルパー */
async function strokeMouse(page, canvas, pts, steps = 4) {
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  const W = await canvas.evaluate(c => c.width);
  const f = p => [box.x + p[0] * box.width / W, box.y + p[1] * box.height / W];
  await page.mouse.move(...f(pts[0])); await page.mouse.down();
  for (let i = 1; i < pts.length; i++) await page.mouse.move(...f(pts[i]), { steps });
  await page.mouse.up();
}
async function setChar(page, c) { const ci = await charInput(page); await ci.fill(c); await page.waitForTimeout(900); }
async function readHist(page) { return page.evaluate(() => { try { const v = JSON.parse(localStorage.getItem('shodo-hist-v1')); return Array.isArray(v) ? v : []; } catch (e) { return []; } }); }
async function drawJuu(page) { const pc = await padCanvas(page); await strokeMouse(page, pc, [[100, 270], [500, 260]], 12); await strokeMouse(page, pc, [[300, 80], [300, 520]], 12); }
async function clearPad(page) { await (await getBtn(page, userSec(page), '消す', 'clear')).click(); }
/* お手本キャンバスの墨部分を水平ストロークで塗る（＝なぞり書き） */
async function traceModel(page, step = 7) {
  const mc = await modelCanvas(page);
  const { runs, W } = await mc.evaluate((c, step) => {
    const x = c.getContext('2d'), W = c.width, d = x.getImageData(0, 0, W, c.height).data, runs = [];
    for (let y = 0; y < c.height; y += step) {
      let s = -1;
      for (let X = 0; X <= W; X++) {
        const i = (y * W + X) * 4, ink = X < W && (d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114) < 100;
        if (ink && s < 0) s = X; if (!ink && s >= 0) { runs.push([s, X - 1, y]); s = -1; }
      }
    }
    return { runs, W };
  }, step);
  const pc = await padCanvas(page);
  const PW = await pc.evaluate(c => c.width), k = PW / W;
  for (const [a, b, y] of runs) await strokeMouse(page, pc, [[(a + 3) * k, y * k], [Math.max(a + 3, b - 3) * k, y * k]], Math.max(2, Math.round((b - a) / 8)));
  return runs.length;
}
async function scribble(page) {
  const pc = await padCanvas(page); const pts = [];
  for (let i = 0; i < 8; i++) pts.push([60 + i * 60, i % 2 ? 80 : 520]);
  await strokeMouse(page, pc, pts, 6);
  await strokeMouse(page, pc, [[50, 300], [550, 320]], 10);
}
async function makePng(page, w, h, kind) {
  const b64 = await page.evaluate(([w, h, kind]) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    x.fillStyle = kind === 'black' ? '#000' : '#fff'; x.fillRect(0, 0, w, h);
    if (kind === 'char') { x.fillStyle = '#111'; x.font = `${Math.round(h * .7)}px serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('永', w / 2, h / 2); }
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h, kind]);
  return Buffer.from(b64, 'base64');
}
async function userFileInput(page) { return first(page.locator('#uFile'), userSec(page).locator('input[type=file]')); }
async function userPhotoTab(page) { return first(userSec(page).getByRole('button', { name: '写真から', exact: true }), page.locator('#uT2')); }
async function userPadTab(page) { return first(userSec(page).getByRole('button', { name: 'ここに書く', exact: true }), page.locator('#uT1')); }

/* ページを開いてエラーを収集 */
async function open(browser, opt = {}) {
  const ctx = await browser.newContext(opt.ctx || { viewport: { width: 1300, height: 1000 } });
  if (opt.offline) await ctx.route(/^https?:/, r => r.abort());
  if (opt.hangFonts) await ctx.route(/fonts\.gstatic\.com/, () => { /* 応答しない */ });
  if (opt.storage !== undefined) await ctx.addInitScript(v => { if (!sessionStorage.getItem('__seeded')) { localStorage.setItem('shodo-hist-v1', v); sessionStorage.setItem('__seeded', '1'); } }, opt.storage);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // 外部遮断時のリソース読み込み失敗は除外（アプリの不具合ではない）
    if (/Failed to load resource/.test(t) && (opt.offline || opt.hangFonts)) return;
    errors.push('console.error: ' + t);
  });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  return { ctx, page, errors };
}

/* ------------------------------------------------------------ 本体 */
(async () => {
  console.log(`対象: ${URL}${STRICT ? '  (strict)' : ''}\n`);
  const browser = await chromium.launch({ headless: !HEADED });
  try {
    /* === 主要シナリオ === */
    console.log('== 主要シナリオ ==');
    const { ctx, page, errors } = await open(browser);

    await scenario('main', '読み込み: 未捕捉例外・console.error なし、初期の添削（サンプル）が表示される', async () => {
      const s = await settleScore(page, 15000);
      await page.screenshot({ path: shot('01-load'), fullPage: true });
      return { ok: errors.length === 0 && s !== null, detail: `score=${s} errors=${JSON.stringify(errors)}` };
    });

    await scenario('main', '消す→白紙では点数を出さない（--）', async () => {
      await clearPad(page);
      const s = await settleScore(page);
      return { ok: s === null, detail: `score=${s} summary=${(await readSummary(page)).slice(0, 30)}` };
    });

    await scenario('main', '描画→自動添削で点数・指摘・重ね合わせ図が表示される', async () => {
      // 改修で「書きかけ」判定が入ったため、お手本「十」に十を書く（以前は「永」に十字を書いていた）
      await setChar(page, '十');
      await clearPad(page);
      await drawJuu(page);
      const s = await settleScore(page);
      const sum = await readSummary(page);
      const items = await page.locator('#issues li, ol li').count();
      await page.screenshot({ path: shot('02-draw'), fullPage: true });
      await setChar(page, '永');
      return { ok: s !== null && sum.length > 0, detail: `score=${s} issues=${items}` };
    });

    let traced = null;
    await scenario('main', 'なぞり書き（お手本と同じ形）で高得点（>=85）', async () => {
      await clearPad(page);
      await traceModel(page);
      traced = await settleScore(page, 10000);
      await page.screenshot({ path: shot('03-trace'), fullPage: true });
      return { ok: traced !== null && traced >= 85, detail: `score=${traced}` };
    });

    await scenario('main', '落書き（ジグザグ）で低得点（<60）、なぞり書きより十分低い', async () => {
      await clearPad(page);
      await scribble(page);
      const s = await settleScore(page);
      await page.screenshot({ path: shot('04-scribble'), fullPage: true });
      return { ok: s !== null && s < 60 && (traced === null || traced - s >= 25), detail: `score=${s} (trace=${traced})` };
    });

    await scenario('main', '一画戻す: 全部戻すと点数が消える／余計に押しても例外なし', async () => {
      const undo = await getBtn(page, userSec(page), '一画戻す', 'undo');
      for (let i = 0; i < 5; i++) await undo.click();
      const s = await settleScore(page);
      return { ok: s === null && errors.length === 0, detail: `score=${s}` };
    });

    await scenario('main', '表示切替（重ね/差分/お手本/あなた）で例外なし', async () => {
      const pc = await padCanvas(page);
      await strokeMouse(page, pc, [[100, 300], [500, 300]], 12);
      await settleScore(page);
      for (const n of ['差分', 'お手本', 'あなた', '重ね']) await (await first(page.getByRole('button', { name: n, exact: true }), page.locator(`[data-v]`))).click();
      return { ok: errors.length === 0, detail: JSON.stringify(errors) };
    });

    await scenario('main', '練習の記録: 保存→localStorage に残り、再読み込み後も一覧に表示', async () => {
      // 改修で記録は「一枚ごとに自動」になった。十を書いて自動記録されることを確かめる
      await page.evaluate(() => localStorage.clear());
      await setChar(page, '十'); await clearPad(page); await drawJuu(page);
      const s = await settleScore(page);
      await page.waitForTimeout(200);
      const raw = await page.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return o; });
      const stored = Object.values(raw).join(' ');
      await page.reload(); await settleScore(page, 10000);
      const histText = await page.evaluate(() => { const h = document.getElementById('hist'); return (h || document.body).innerText; });
      await page.screenshot({ path: shot('05-history'), fullPage: true });
      const ok = s !== null && stored.includes(String(s)) && new RegExp(`${s}\\s*点`).test(histText);
      await setChar(page, '永');
      return { ok, detail: `score=${s} stored=${stored.slice(0, 60)}` };
    });

    await scenario('main', '写真読み込み: 文字の写真で添削、白紙は点数なし、非画像はエラーメッセージ', async () => {
      await (await userPhotoTab(page)).click();
      const input = await userFileInput(page);
      await input.setInputFiles({ name: 'char.png', mimeType: 'image/png', buffer: await makePng(page, 600, 600, 'char') });
      const sChar = await settleScore(page);
      await page.screenshot({ path: shot('06-photo'), fullPage: true });
      await input.setInputFiles({ name: 'white.png', mimeType: 'image/png', buffer: await makePng(page, 400, 300, 'white') });
      const sWhite = await settleScore(page);
      await input.setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
      await page.waitForTimeout(600);
      const msg = await userSec(page).innerText();
      const errShown = /読み込めません/.test(msg);
      await (await userPadTab(page)).click();
      return { ok: sChar !== null && sChar >= 60 && sWhite === null && errShown && errors.length === 0, detail: `char=${sChar} white=${sWhite} errMsg=${errShown}` };
    });

    await scenario('main', '巨大画像（6000x4500）の読み込みが 5 秒以内に終わる', async () => {
      await (await userPhotoTab(page)).click();
      const buf = await makePng(page, 6000, 4500, 'char');
      const t0 = Date.now();
      await (await userFileInput(page)).setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: buf });
      const s = await settleScore(page, 8000);
      const ms = Date.now() - t0;
      await (await userPadTab(page)).click();
      return { ok: s !== null && ms < 5000, detail: `score=${s} ${ms}ms` };
    });

    await scenario('main', '添削処理の時間（デスクトップ、中央値 < 300ms）', async () => {
      const ts = await page.evaluate(() => {
        // 改修版は「もう一度添削」ボタンが「もう一枚書く」に変わったため、テスト用に公開された analyze() を直接呼ぶ
        const run = window.__shodo ? () => window.__shodo.analyze() : () => (document.getElementById('again') || [...document.querySelectorAll('button')].find(x => x.textContent.includes('もう一度'))).click();
        const a = []; for (let i = 0; i < 5; i++) { const t0 = performance.now(); run(); a.push(performance.now() - t0); } return a.sort((x, y) => x - y);
      });
      return { ok: ts[2] < 300, detail: `median=${Math.round(ts[2])}ms（同期処理部分のみ）` };
    });
    await ctx.close();

    await scenario('main', 'スマホ（iPhone 13）: キャンバスを指でなぞってもページがスクロールせず、線が描ける', async () => {
      const m = await open(browser, { ctx: { ...devices['iPhone 13'] } });
      await settleScore(m.page, 15000);
      await setChar(m.page, '十'); // 書きかけ判定があるため、縦画＋横画で完成する「十」を書く
      await clearPad(m.page);
      const pc = await padCanvas(m.page);
      await pc.scrollIntoViewIfNeeded(); await m.page.waitForTimeout(300);
      const box = await pc.boundingBox();
      const cdp = await m.ctx.newCDPSession(m.page);
      const y0 = await m.page.evaluate(() => scrollY);
      const x = box.x + box.width / 2;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: box.y + 30 }] });
      for (let i = 1; i <= 15; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: box.y + 30 + (box.height - 60) * i / 15 }] }); await m.page.waitForTimeout(16); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const yh = box.y + box.height * .45;
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 30, y: yh }] });
      for (let i = 1; i <= 15; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + 30 + (box.width - 60) * i / 15, y: yh }] }); await m.page.waitForTimeout(16); }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const s = await settleScore(m.page);
      const y1 = await m.page.evaluate(() => scrollY);
      await m.page.screenshot({ path: shot('07-mobile') });
      const ok = Math.abs(y1 - y0) < 2 && s !== null && m.errors.length === 0;
      await m.ctx.close();
      return { ok, detail: `scrollY ${y0}→${y1} score=${s}` };
    });

    await scenario('main', '外部ネットワーク遮断（Googleフォント不可）でも起動・添削できる', async () => {
      const o = await open(browser, { offline: true });
      const s0 = await settleScore(o.page, 10000);
      await setChar(o.page, '一'); // 一画で完成する字にする（「永」に横画1本は書きかけと判定されるため）
      await clearPad(o.page);
      await strokeMouse(o.page, await padCanvas(o.page), [[100, 300], [500, 300]], 12);
      const s = await settleScore(o.page);
      await o.page.screenshot({ path: shot('08-offline'), fullPage: true });
      const warn = await o.page.evaluate(() => /読み込めませんでした/.test(document.body.innerText));
      const ok = s0 !== null && s !== null && o.errors.length === 0 && warn;
      await o.ctx.close();
      return { ok, detail: `initial=${s0} after=${s} フォント警告=${warn} errors=${JSON.stringify(o.errors)}` };
    });

    /* === 改修で入った新機能（主要シナリオとして合否に含める） === */
    console.log('\n== 新機能 ==');
    const nf = await open(browser);
    await settleScore(nf.page, 15000);
    const P = nf.page;

    await scenario('main', '[新] 初回の見本: 「見本」バッジ・見本の添削例の表示、なぞる案内が出る', async () => {
      const t = await P.evaluate(() => ({ badge: !document.getElementById('sBadge').hidden, tag: /見本の添削例/.test(document.getElementById('grade').textContent), cta: !document.getElementById('cta').hidden, sum: document.getElementById('summary').textContent }));
      return { ok: t.badge && t.tag && t.cta && /見本/.test(t.sum), detail: JSON.stringify(t).slice(0, 120) };
    });

    await scenario('main', '[新] 書きかけ判定: 「十」の横画だけでは点数を出さず、縦画を足すと採点する', async () => {
      await setChar(P, '十'); await clearPad(P);
      const pc = await padCanvas(P);
      await strokeMouse(P, pc, [[100, 270], [500, 260]], 12);
      const s1 = await settleScore(P); const sum1 = await readSummary(P);
      await strokeMouse(P, pc, [[300, 80], [300, 520]], 12);
      const s2 = await settleScore(P);
      return { ok: s1 === null && /書きかけ/.test(sum1) && s2 !== null, detail: `横画のみ=${s1}「${sum1.slice(0, 18)}」 十=${s2}` };
    });

    await scenario('main', '[新] 指摘の出し方: 今日の課題は3件まで、「か所」表記、内訳バーと注記がある', async () => {
      await setChar(P, '永'); await clearPad(P); await scribble(P);
      const s = await settleScore(P);
      const t = await P.evaluate(() => ({ tasks: document.querySelectorAll('#issues li').length, bars: document.querySelectorAll('#bd .bdr').length, note: !document.getElementById('scNote').hidden, txt: document.getElementById('res').innerText }));
      return { ok: s !== null && t.tasks <= 3 && t.bars >= 3 && t.note && !/\d+つ/.test(t.txt), detail: `score=${s} 課題=${t.tasks} 内訳=${t.bars}` };
    });

    await scenario('main', '[新] 「消す」→「元に戻す」で画が戻る', async () => {
      await setChar(P, '十'); await clearPad(P); await drawJuu(P);
      const s1 = await settleScore(P);
      await clearPad(P);
      const s0 = await settleScore(P);
      await P.locator('#toast button').click();
      const s2 = await settleScore(P);
      return { ok: s1 !== null && s0 === null && s2 === s1, detail: `書いた=${s1} 消した=${s0} 戻した=${s2}` };
    });

    await scenario('main', '[新] 自動記録: 一枚につき1件、「記録しない」では記録されない、前回比が出る', async () => {
      await setChar(P, '十'); await clearPad(P); await settleScore(P);
      await P.evaluate(() => localStorage.removeItem('shodo-hist-v1'));
      await drawJuu(P); await settleScore(P);
      const pc = await padCanvas(P); await strokeMouse(P, pc, [[120, 500], [140, 510]], 4); await settleScore(P); // 同じ紙に一画足す
      const n1 = (await readHist(P)).length;
      await P.locator('#again').click(); await drawJuu(P); await settleScore(P);
      const n2 = (await readHist(P)).length; const cmp = await P.evaluate(() => document.getElementById('cmp').textContent);
      await P.locator('#norec').check(); await P.locator('#again').click(); await drawJuu(P); await settleScore(P);
      const n3 = (await readHist(P)).length; await P.locator('#norec').uncheck();
      const thumb = await P.evaluate(() => { const h = JSON.parse(localStorage.getItem('shodo-hist-v1')); return typeof h[0].th === 'string' && h[0].th.startsWith('data:image/jpeg') && h[0].th.length < 20000; });
      return { ok: n1 === 1 && n2 === 2 && n3 === 2 && /前回/.test(cmp) && thumb, detail: `1枚目=${n1} 2枚目=${n2} 記録しない=${n3} 前回比="${cmp.slice(0, 30)}" サムネ=${thumb}` };
    });

    await scenario('main', '[新] 記録の削除と字での絞り込み', async () => {
      const before = (await readHist(P)).length;
      await P.locator('#hist .del').first().click(); await P.waitForTimeout(200);
      const after = (await readHist(P)).length;
      const opts = await P.locator('#hFilter option').allTextContents();
      return { ok: after === before - 1 && opts.includes('十'), detail: `${before}→${after} 絞り込み=${opts.join(',')}` };
    });

    await scenario('main', '[新] 画像で保存: PNG がダウンロードされる', async () => {
      await setChar(P, '十'); await clearPad(P); await drawJuu(P); await settleScore(P);
      const [dl] = await Promise.all([P.waitForEvent('download', { timeout: 8000 }), P.locator('#saveImg').click()]);
      const fp = await dl.path(); const buf = require('fs').readFileSync(fp);
      const png = buf.slice(1, 4).toString() === 'PNG', w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
      return { ok: png && w >= 800 && h >= 800 && buf.length > 20000, detail: `${dl.suggestedFilename()} ${w}x${h} ${buf.length}B` };
    });

    await scenario('main', '[新] 練習コース: 「この字で練習する」で字が入り、合格3回で次のステップへ進む', async () => {
      await P.evaluate(() => localStorage.setItem('shodo-course-v1', JSON.stringify({ step: 0, passed: { '一': 2 } })));
      await P.reload(); await settleScore(P, 15000);
      await P.locator('#cGo').click(); await P.waitForTimeout(1200);
      const ch = await (await charInput(P)).inputValue();
      await clearPad(P); await traceModel(P); const s = await settleScore(P, 15000);
      const c = await P.evaluate(() => JSON.parse(localStorage.getItem('shodo-course-v1')));
      const step = await P.locator('#cStep').innerText();
      await P.screenshot({ path: shot('11-course'), fullPage: false });
      return { ok: ch === '一' && s >= 82 && c.step === 1 && c.passed['一'] === 3 && /十/.test(step), detail: `字=${ch} score=${s} course=${JSON.stringify(c)}` };
    });

    await scenario('main', '[新] 写真の範囲選択: 名前入りの半紙で字だけを囲むと点数が上がり、範囲を覚える', async () => {
      await setChar(P, '永');
      await (await userPhotoTab(P)).click();
      const b64 = await P.evaluate(async () => {
        try { await document.fonts.load('400 100px "Yuji Syuku"', '永山田一年'); } catch (e) {}
        const c = document.createElement('canvas'); c.width = 900; c.height = 1200; const x = c.getContext('2d');
        x.fillStyle = '#f3efe3'; x.fillRect(0, 0, 900, 1200); x.fillStyle = '#111'; x.textAlign = 'center'; x.textBaseline = 'middle';
        x.font = '560px "Yuji Syuku", serif'; x.fillText('永', 420, 560);
        x.font = '90px "Yuji Syuku", serif'; x.save(); x.translate(800, 900); x.fillText('一年', 0, -120); x.fillText('山田', 0, 0); x.restore();
        return c.toDataURL('image/png').split(',')[1];
      });
      await (await userFileInput(P)).setInputFiles({ name: 'hanshi.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
      const s1 = await settleScore(P);
      const ph = P.locator('#uPh'); await ph.scrollIntoViewIfNeeded(); const bb = await ph.boundingBox();
      // 写真(900x1200)は 600x600 の紙に縦合わせで表示される：k=0.5、左右に75pxの余白
      const toPx = (x, y) => [bb.x + (75 + x * .5) * bb.width / 600, bb.y + (y * .5) * bb.height / 600];
      await P.mouse.move(...toPx(90, 220)); await P.mouse.down(); await P.mouse.move(...toPx(720, 900), { steps: 8 }); await P.mouse.up();
      const s2 = await settleScore(P);
      const crop = await P.evaluate(() => localStorage.getItem('shodo-crop-v1'));
      await P.screenshot({ path: shot('12-crop'), fullPage: false });
      await P.locator('#cropAll').click(); const s3 = await settleScore(P);
      const crop2 = await P.evaluate(() => localStorage.getItem('shodo-crop-v1'));
      await (await userPadTab(P)).click();
      return { ok: s1 !== null && s2 !== null && s2 >= 70 && s2 > s1 && !!crop && crop2 === null && s3 === s1, detail: `全体=${s1} 囲む=${s2} 全体に戻す=${s3} 保存=${!!crop}` };
    });

    await scenario('main', '[新] 写真を選ぶ前は「墨の判定」スライダーが押せない', async () => {
      const o = await open(browser); await settleScore(o.page, 15000);
      const d = await o.page.evaluate(() => [document.getElementById('uThr').disabled, document.getElementById('mThr').disabled]);
      await o.ctx.close();
      return { ok: d[0] && d[1], detail: JSON.stringify(d) };
    });
    await scenario('main', '[新] 見本表示中にすぐ写真を読み込んでも、見本扱いにならず記録される', async () => {
      const o = await open(browser); await settleScore(o.page, 15000);
      await (await userPhotoTab(o.page)).click();
      await (await userFileInput(o.page)).setInputFiles({ name: 'char.png', mimeType: 'image/png', buffer: await makePng(o.page, 600, 600, 'char') });
      await o.page.waitForTimeout(400);
      const s = await settleScore(o.page);
      await o.page.waitForTimeout(300);
      const sum = await readSummary(o.page), h = await readHist(o.page);
      const saveDis = await o.page.evaluate(() => document.getElementById('saveImg').disabled);
      await o.ctx.close();
      const ok = s !== null && !/見本/.test(sum) && h.length === 1 && h[0].k === 'photo' && !saveDis;
      return { ok, detail: `score=${s} 記録=${h.length} 画像保存disabled=${saveDis} sum=${sum.slice(0, 30)}` };
    });
    await nf.ctx.close();

    await scenario('main', '[新] スマホ: お手本の小窓・薄いお手本が既定で出て、短いタップは墨にならず、結果バーが画面下に出る', async () => {
      const m = await open(browser, { ctx: { ...devices['iPhone 13'] } });
      await settleScore(m.page, 15000);
      await setChar(m.page, '十'); await clearPad(m.page);
      const pc = await padCanvas(m.page); await pc.scrollIntoViewIfNeeded(); await m.page.waitForTimeout(300);
      const b = await pc.boundingBox(); const cdp = await m.ctx.newCDPSession(m.page);
      const st = await m.page.evaluate(() => ({ mm: getComputedStyle(document.getElementById('mm')).display !== 'none', trace: document.getElementById('trace').checked }));
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + 100, y: b.y + 100 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await m.page.waitForTimeout(200);
      const n = await m.page.evaluate(() => window.__shodo ? window.__shodo.S.strokes.length : -1);
      const T = async (x0, y0, x1, y1) => { await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] }); for (let i = 1; i <= 12; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (x1 - x0) * i / 12, y: y0 + (y1 - y0) * i / 12 }] }); await m.page.waitForTimeout(16); } await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
      await T(b.x + 30, b.y + b.height * .45, b.x + b.width - 30, b.y + b.height * .44);
      await T(b.x + b.width / 2, b.y + 30, b.x + b.width / 2, b.y + b.height - 30);
      const s = await settleScore(m.page);
      const bar = await m.page.evaluate(() => { const e = document.getElementById('mini'), r = e.getBoundingClientRect(); return { show: !e.hidden, fixed: getComputedStyle(e).position === 'fixed', bottom: Math.round(innerHeight - r.bottom) }; });
      await m.page.screenshot({ path: shot('13-mobile-bar') });
      await m.ctx.close();
      return { ok: st.mm && st.trace && n === 0 && s !== null && bar.show && bar.fixed && bar.bottom <= 1, detail: `小窓=${st.mm} 薄いお手本=${st.trace} タップ後の画数=${n} score=${s} bar=${JSON.stringify(bar)}` };
    });

    await scenario('main', '[新] フォントが応答しないとき、数秒で代わりの書体で添削し、利用者に知らせる', async () => {
      const o = await open(browser, { hangFonts: true });
      const t0 = Date.now(); const s = await settleScore(o.page, 8000); const ms = Date.now() - t0;
      const msg = await o.page.locator('#mMsg').innerText();
      await o.ctx.close();
      return { ok: s !== null && ms < 6000 && /読み込めませんでした/.test(msg), detail: `score=${s} ${ms}ms msg=${msg.slice(0, 24)}` };
    });

    /* === 既知の不具合チェック（--strict で合否に含める） === */
    console.log('\n== 既知の不具合チェック（修正されると PASS になる） ==');
    const K = 'known';

    await scenario(K, '[BUG-1] 履歴が壊れた形式（[null] / "abc"）でも起動し、お手本と点数が出る', async () => {
      const out = [];
      for (const v of ['[null]', '"abc"', '{"a":1}', '[{"c":"永","s":80,"t":"x"},5,null]']) {
        const o = await open(browser, { storage: v });
        const s = await settleScore(o.page, 8000);
        // 記録は自動になったので、一画で完成する「一」を書いて保存させる
        await setChar(o.page, '一'); await clearPad(o.page);
        await strokeMouse(o.page, await padCanvas(o.page), [[100, 300], [500, 300]], 12);
        const s2 = await settleScore(o.page);
        const h = await readHist(o.page);
        const hist = await o.page.evaluate(() => document.getElementById('hist').innerText);
        out.push({ v, s, s2, saved: h.length, nan: /NaN/.test(hist), err: o.errors.length });
        await o.ctx.close();
      }
      return { ok: out.every(x => x.s !== null && x.s2 !== null && x.saved >= 1 && !x.nan && x.err === 0), detail: JSON.stringify(out) };
    });

    const k2 = await open(browser);
    await settleScore(k2.page, 15000);
    await scenario(K, '[BUG-2] 小さな点1つだけでは低得点（<40）', async () => {
      await clearPad(k2.page);
      await strokeMouse(k2.page, await padCanvas(k2.page), [[300, 300], [310, 300]]);
      const s = await settleScore(k2.page);
      return { ok: s === null || s < 40, detail: `score=${s}` };
    });
    await scenario(K, '[BUG-2] 別の字（木を書いてお手本は林）は「もう一息」未満（<60）', async () => {
      const ci = await charInput(k2.page);
      await ci.fill('木'); await k2.page.waitForTimeout(1000);
      await clearPad(k2.page); await traceModel(k2.page);
      await ci.fill('林'); await k2.page.waitForTimeout(1000);
      const s = await settleScore(k2.page);
      await ci.fill('永'); await k2.page.waitForTimeout(1000);
      return { ok: s !== null && s < 60, detail: `score=${s}` };
    });
    await scenario(K, '[BUG-2] 真っ黒な写真は低得点（<40）か点数なし', async () => {
      await (await userPhotoTab(k2.page)).click();
      await (await userFileInput(k2.page)).setInputFiles({ name: 'black.png', mimeType: 'image/png', buffer: await makePng(k2.page, 400, 300, 'black') });
      const s = await settleScore(k2.page);
      await (await userPadTab(k2.page)).click();
      return { ok: s === null || s < 40, detail: `score=${s}` };
    });
    await scenario(K, '[BUG-3] 文字を素早く打ち替えても、最後に入力した字がお手本になる', async () => {
      const ci = await charInput(k2.page);
      await k2.page.evaluate(() => { const o = document.fonts.load.bind(document.fonts); window.__origLoad = o; document.fonts.load = (f, t) => new Promise(r => setTimeout(() => r(o(f, t)), t === '山' ? 1500 : 50)); });
      await ci.fill('山'); await k2.page.waitForTimeout(100); await ci.fill('川'); await k2.page.waitForTimeout(2500);
      // 「川」を直接描いた画像と比較
      const same = await k2.page.evaluate(async () => {
        document.fonts.load = window.__origLoad;
        const mc = document.getElementById('mCv'); const d = mc.getContext('2d').getImageData(0, 0, mc.width, mc.height).data;
        // 縦長の墨領域の本数を数える: 中央行で墨のランが3本なら川/山どちらも3本なので、下端の横画の有無で判定（山には底の横画がある）
        let bottomRun = 0; for (let y = Math.round(mc.height * .6); y < mc.height * .9; y++) { let run = 0, max = 0; for (let x = 0; x < mc.width; x++) { const i = (y * mc.width + x) * 4; if (d[i] < 100) { run++; max = Math.max(max, run); } else run = 0; } bottomRun = Math.max(bottomRun, max); }
        return bottomRun < mc.width * .4; // 川なら長い横画は無い
      });
      await ci.fill('永'); await k2.page.waitForTimeout(1000);
      await k2.page.locator('#mCv, section canvas').first().screenshot({ path: shot('09-race') }).catch(() => {});
      return { ok: same, detail: same ? '' : '「川」入力後もお手本が「山」のまま' };
    });
    await scenario(K, '[BUG-4] 2本指で触れても、指の間をつなぐ線が引かれない（マルチタッチ）', async () => {
      const m = await open(browser, { ctx: { ...devices['iPhone 13'] } });
      await settleScore(m.page, 15000); await clearPad(m.page);
      const pc = await padCanvas(m.page); await pc.scrollIntoViewIfNeeded(); await m.page.waitForTimeout(300);
      const b = await pc.boundingBox(); const cdp = await m.ctx.newCDPSession(m.page);
      const A = { x: b.x + 40, y: b.y + 40 }, B = { x: b.x + b.width - 40, y: b.y + b.height - 40 };
      const T = (type, tp) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: tp });
      await T('touchStart', [{ ...A, id: 1 }]); await T('touchStart', [{ ...A, id: 1 }, { ...B, id: 2 }]);
      for (let i = 1; i <= 8; i++) { await T('touchMove', [{ x: A.x + i * 8, y: A.y, id: 1 }, { x: B.x, y: B.y - i * 8, id: 2 }]); await m.page.waitForTimeout(16); }
      await T('touchEnd', []); await m.page.waitForTimeout(300);
      // キャンバス中央（2本指の間）に墨があれば不具合
      const mid = await pc.evaluate(c => { const x = c.getContext('2d'); const d = x.getImageData(c.width / 2 - 10, c.height / 2 - 10, 20, 20).data; let k = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 110) k++; return k; });
      await pc.screenshot({ path: shot('10-multitouch') });
      await m.ctx.close();
      return { ok: mid === 0, detail: `中央の墨画素=${mid}` };
    });
    await scenario(K, '[BUG-5] フォント配信が応答しなくても 5 秒以内に添削が出る', async () => {
      const o = await open(browser, { hangFonts: true });
      const s = await settleScore(o.page, 5000);
      await o.ctx.close();
      return { ok: s !== null, detail: `score=${s}` };
    });
    await scenario(K, '[BUG-6] 書体の選択肢どうしでお手本の漢字が変わる（同じ字形の選択肢がない）', async () => {
      // 改修で、漢字の字形が楷書と同じだった「行書風（Yuji Boku）」は選択肢から外した。残った選択肢がすべて違う画像になることを確かめる
      const sel = await first(k2.page.getByRole('combobox', { name: '書体' }), k2.page.locator('#mFont'));
      const mc = await modelCanvas(k2.page); const imgs = [];
      const n = await sel.evaluate(e => e.options.length);
      for (let i = 0; i < n; i++) { await sel.selectOption({ index: i }); await k2.page.waitForTimeout(1200); imgs.push(await mc.evaluate(c => c.toDataURL())); }
      await sel.selectOption({ index: 0 }); await k2.page.waitForTimeout(800);
      const dup = imgs.some((a, i) => imgs.some((b, j) => j > i && a === b));
      return { ok: n >= 2 && !dup, detail: `選択肢=${n} 重複=${dup}` };
    });
    await scenario(K, '[BUG-7] 指摘件数の表記が自然（「11つ」等にならない）', async () => {
      await clearPad(k2.page); await scribble(k2.page); await settleScore(k2.page);
      const sum = await readSummary(k2.page);
      return { ok: !/\d{2,}つ/.test(sum), detail: sum.slice(0, 40) };
    });
    await scenario(K, '[BUG-8] サンプル表示中は記録されない（自動記録でも）・画像保存も押せない', async () => {
      const o = await open(browser); await settleScore(o.page, 15000);
      await o.page.waitForTimeout(1500);
      const n = (await readHist(o.page)).length;
      const dis = await o.page.locator('#saveImg').isDisabled().catch(() => true);
      await o.ctx.close();
      return { ok: n === 0 && dis, detail: `記録件数=${n} 画像保存disabled=${dis}` };
    });
    await k2.ctx.close();
  } finally {
    await browser.close();
  }

  const mainFail = results.filter(r => r.group === 'main' && !r.ok).length;
  const knownFail = results.filter(r => r.group === 'known' && !r.ok).length;
  const mainN = results.filter(r => r.group === 'main').length, knownN = results.filter(r => r.group === 'known').length;
  console.log(`\n主要シナリオ: ${mainN - mainFail}/${mainN} PASS   既知の不具合チェック: ${knownN - knownFail}/${knownN} PASS`);
  console.log(`スクリーンショット: ${OUT}/reg-*.png`);
  process.exit(mainFail || (STRICT && knownFail) ? 1 : 0);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
