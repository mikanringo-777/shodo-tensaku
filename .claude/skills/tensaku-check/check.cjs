// 書道添削アプリの動作確認。リポジトリ直下で: node .claude/skills/tensaku-check/check.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');

const APP = pathToFileURL(path.resolve(__dirname, '../../../index.html')).href;
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'OK' : 'NG'}  ${name}${info ? `(${info})` : ''}`); };

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [], outside = [];
    page.on('pageerror', e => errors.push(e.message));
    // Google Fonts の読み込み以外の通信は、記録したうえで遮断する
    await page.route(/^(https?|wss?):/, r => {
      const q = r.request(), u = new URL(q.url());
      if (q.method() === 'GET' && FONT_HOSTS.includes(u.hostname)) return r.continue();
      outside.push(`${q.method()} ${u.hostname}`);
      return r.abort();
    });
    page.on('websocket', w => outside.push(`WebSocket ${new URL(w.url()).hostname}`));

    const score = () => page.locator('#sc').textContent();
    const scored = async () => { await page.waitForTimeout(600); const s = await score(); return /^\d+$/.test(s) && +s >= 0 && +s <= 100 ? s : null; };

    await page.goto(APP, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => /^\d+$/.test(document.getElementById('sc').textContent), null, { timeout: 30000 }).catch(() => {});
    let s = await scored();
    check('起動してサンプルを採点', s !== null, `${await score()}点`);
    check('指摘を表示', await page.locator('#issues li').count() > 0);

    // 手書き:横画と縦画の「十」
    await page.fill('#mChar', '十');
    await page.locator('#uCv').scrollIntoViewIfNeeded();
    const b = await page.locator('#uCv').boundingBox();
    for (const [x0, y0, x1, y1] of [[.15, .45, .85, .42], [.5, .12, .5, .88]]) {
      await page.mouse.move(b.x + b.width * x0, b.y + b.height * y0);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width * x1, b.y + b.height * y1, { steps: 20 });
      await page.mouse.up();
    }
    s = await scored();
    check('手書きを採点', s !== null, `${await score()}点`);
    await page.click('#clear');
    await page.waitForTimeout(600);
    check('消すと採点なしに戻る', await score() === '--');

    // 写真:その場で作った画像を使う
    const png = Buffer.from((await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = c.height = 400;
      const x = c.getContext('2d'); x.fillStyle = '#eee'; x.fillRect(0, 0, 400, 400);
      x.fillStyle = '#111'; x.fillRect(60, 170, 280, 30); x.fillRect(185, 50, 30, 300);
      return c.toDataURL('image/png').split(',')[1];
    })), 'base64');
    await page.click('#uT2');
    await page.setInputFiles('#uFile', { name: 'test.png', mimeType: 'image/png', buffer: png });
    s = await scored();
    check('写真を採点', s !== null, `${await score()}点`);

    await page.click('#save');
    const rec = await page.evaluate(() => JSON.parse(localStorage.getItem('shodo-hist-v1') || '[]'));
    check('結果を記録', rec.length === 1 && await page.locator('#hist .hr').count() === 1);
    check('記録は文字・点数・日時だけ', rec.length === 1 && Object.keys(rec[0]).sort().join() === 'c,s,t');
    check('外部送信なし', outside.length === 0, outside.join(', '));
    check('画面のエラーなし', errors.length === 0, errors.join(' / '));
  } finally {
    await browser.close();
  }
  console.log(failed ? `\n不合格:${failed}件` : '\n合格');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('確認できませんでした:', e.message); process.exit(2); });
