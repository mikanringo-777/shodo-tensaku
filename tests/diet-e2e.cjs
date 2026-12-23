// 実行: node tests/diet-e2e.cjs [画面画像の保存先]   （値はすべて架空）
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const shots = process.argv[2], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diet-'));
const page0 = fs.readFileSync(path.join(__dirname, '../diet/index.html'));
(async () => {
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(page0); }).listen(0);
  const url = `http://localhost:${srv.address().port}/`;
  const b = await chromium.launch(), ctx = await b.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, acceptDownloads: true });
  const p = await ctx.newPage(), errs = [], reqs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  ctx.on('request', r => { if (!/^(data|blob):/.test(r.url()) && r.url() !== url) reqs.push(r.url()); });
  p.on('dialog', d => errs.push('標準の確認画面: ' + d.message()));
  const shot = async n => { if (shots) { await p.waitForTimeout(600); await p.screenshot({ path: `${shots}/${n}.png`, fullPage: true }); } };
  const noOverflow = async n => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), n + ' 横にはみ出し');
  const has = t => p.getByText(t).first().waitFor({ timeout: 4000 });
  const act = (a, x = '') => p.locator(`[data-act=${a}]${x}`).first().click();
  // 架空の写真を作る
  const png = path.join(tmp, 'a.png'), bad = path.join(tmp, 'bad.png');
  await p.goto(url);
  const data = await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1200; const x = c.getContext('2d'); x.fillStyle = '#8cc'; x.fillRect(0, 0, 1600, 1200); x.fillStyle = '#e95'; x.arc(800, 600, 400, 0, 7); x.fill(); return c.toDataURL().split(',')[1]; });
  fs.writeFileSync(png, Buffer.from(data, 'base64')); fs.writeFileSync(bad, 'not an image');

  // 初回設定：低すぎる目標は止まり、急なペースは代案が出る
  await noOverflow('setup'); await shot('1-setup');
  await p.fill('#reason', '春に好きな服を着る <img src=x onerror=alert(1)>'); await p.fill('#height', '165'); await p.fill('#now', '７０'); await p.fill('#goal', '45');
  const later = await p.evaluate(() => Core.addDays(today(), 30)); await p.fill('#gdate', later); await p.fill('#r7', '新しいタオル');
  await p.click('form .btn.wide'); await has('BMI 18.5以上');
  await p.fill('#goal', '63'); await p.click('form .btn.wide'); await has('月に体重の2%を超える'); await act('usedate');
  await has('続けた日 1日'); assert.equal(await p.locator('.why img').count(), 0, 'HTMLとして実行された');
  // 今日の一歩、体重（全角）
  await act('step', '[data-i="0"]'); await has('達成です！');
  await p.fill('#weight', '６９．５'); await p.click('[data-form=weight] button'); await has('7日平均 69.5kg');
  // 食事：読めない写真 → 知らせる、写真＋料理2つ＋量
  await act('go', '[data-v=meal]'); await p.fill('#q', 'おやこ'); await act('food');
  await p.setInputFiles('[data-file=meal]', bad); await has('この写真は読み込めませんでした'); assert.equal(await p.locator('.item').count(), 1);
  await p.setInputFiles('[data-file=meal]', png); await p.locator('.pick.has img').waitFor();
  await p.fill('#q', 'みそしる'); await act('food'); await act('size', '[data-i="0"][data-s=l]'); await has('約960kcalで保存する');
  await noOverflow('meal'); await shot('2-meal'); await act('savemeal'); await has('約960kcal');
  // 写真だけ → 未入力の表示、あとから自分の料理を足す
  await act('go', '[data-v=meal]'); await p.setInputFiles('[data-file=meal]', png); await has('写真だけ保存する'); await act('savemeal'); await has('未入力の食事が1件');
  await p.locator('.meal', { hasText: '料理を選ぶ' }).click(); await p.click('summary'); await p.fill('#cn', '自家製カレー'); await p.fill('#ck', '620'); await p.click('[data-form=custom] button'); await has('約620kcalで保存する'); await act('savemeal'); await has('約1,580kcal');
  // 再読み込みしても残る
  await p.reload(); await has('約1,580kcal'); await p.waitForFunction(() => [...document.querySelectorAll('.meal img')].every(i => i.naturalWidth === 800));
  // 別のタブで同時に記録しても消えない
  const p2 = await ctx.newPage(); await p2.goto(url); await p2.locator('[data-act=step][data-i="1"]').waitFor();
  await act('step', '[data-i="2"]'); await p2.locator('[data-act=step][data-i="1"]').click(); await p2.waitForTimeout(200); await p2.close(); await p.reload();
  await p.locator('[data-act=step]').first().waitFor(); assert.equal(await p.locator('[data-act=step][aria-pressed=true]').count(), 3);
  // タイマー
  await act('crave'); await has('まず10分だけ'); await shot('3-crave'); await act('calm');
  // 架空の過去の記録を入れて、節目・おかえり・グラフを確認
  await p.evaluate(async () => { await change(s => { for (let i = 2; i < 45; i++) if (i % 5) s.days[Core.addDays(today(), -i)] = { weight: 69.5 + i * .04 + Math.sin(i * 2) * .5, steps: [true, i % 2 > 0, false] }; }); lastCount = null; setPage('today'); });
  await has('7日達成しました'); await act('claim'); await has('14日達成しました'); await act('claim'); await has('30日達成しました'); await act('claim'); await p.locator('.gift').waitFor({ state: 'detached', timeout: 4000 });
  await noOverflow('today'); await shot('4-today');
  await act('go', '[data-v=log]'); await p.locator('#chart').click(); await has('7日平均 6'); await noOverflow('log'); await shot('5-log');
  // 書き出し → 全削除 → 読み込み
  await act('go', '[data-v=settings]'); const dl = p.waitForEvent('download'); await act('export'); const f = await dl;
  assert.match(f.suggestedFilename(), /^diet-private-\d{4}-\d\d-\d\d\.json$/); const file = path.join(tmp, f.suggestedFilename()); await f.saveAs(file);
  await p.setInputFiles('[data-file=import]', bad); await has('ファイルを読めませんでした');
  await act('wipe'); await p.click('#no'); await has('設定'); await act('wipe'); await p.click('#yes'); await has('はじめに教えてください'); await p.setInputFiles('[data-file=import]', file); await has('約1,580kcal');
  await p.waitForFunction(() => [...document.querySelectorAll('.meal img')].length === 2 && [...document.querySelectorAll('.meal img')].every(i => i.naturalWidth === 800));
  assert.deepEqual(reqs, [], '外部への通信'); assert.deepEqual(errs, [], 'エラー');
  // 通信しようとしても止まる
  assert.equal(await p.evaluate(() => fetch('/x').then(() => 'sent', () => 'blocked')), 'blocked');
  // 間があいた人への表示（昨日と今日の記録なし）
  await p.evaluate(async () => { await change(s => { delete s.days[today()]; s.meals = []; }); lastCount = null; setPage('today'); }); await has('おかえりなさい');
  await b.close(); srv.close(); fs.rmSync(tmp, { recursive: true }); console.log('すべて成功');
})().catch(e => { console.error(e); process.exit(1); });
