// 実行: node --test tests/diet-core.test.mjs   （値はすべて架空）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html = fs.readFileSync(new URL('../diet/index.html', import.meta.url), 'utf8');
const src = html.match(/<script id="core">([\s\S]*?)<\/script>/)[1];
const C = vm.runInThisContext(src + ';Core');
const days = o => Object.fromEntries(Object.entries(o).map(([k, w]) => [k, { weight: w, steps: [] }]));

test('日付は現地時間で区切り、月と年をまたげる', () => {
  assert.equal(C.dateKey(new Date(2030, 0, 5, 23, 59)), '2030-01-05');
  assert.equal(C.addDays('2030-01-01', -1), '2029-12-31');
  assert.equal(C.diffDays('2030-02-28', '2030-03-01'), 1);
});
test('7日平均は当日を含む7日間の入力だけで出す', () => {
  const d = days({ '2030-01-01': 90, '2030-01-02': 60, '2030-01-05': 62, '2030-01-08': 64 });
  assert.deepEqual({ ...C.average(d, '2030-01-08') }, { avg: 62, n: 3 });
});
test('変化は両期間に3回以上の記録があるときだけ出す', () => {
  const o = {};
  for (let i = 1; i <= 3; i++) { o['2030-01-0' + i] = 70; o['2030-01-' + (i + 7 < 10 ? '0' : '') + (i + 7)] = 69; }
  assert.equal(C.trend(days(o), '2030-01-10'), -1);
  delete o['2030-01-01'];
  assert.equal(C.trend(days(o), '2030-01-10'), null);
});
test('目標BMI18.5未満は保存できない', () => {
  const g = { height: 160, weight: 55, today: '2030-01-01', goalDate: '2031-01-01' };
  assert.equal(C.checkGoal({ ...g, goal: 47 }).ok, false);   // 18.36
  assert.equal(C.checkGoal({ ...g, goal: 47.4 }).ok, true);  // 18.52
});
test('月2%を超えるペースは警告し、提案日は警告されない', () => {
  const g = { height: 165, weight: 70, goal: 63, today: '2030-01-01' };
  const r = C.checkGoal({ ...g, goalDate: '2030-03-01' });
  assert.equal(r.ok, true); assert.ok(r.suggestedDate > '2030-05-01');
  assert.equal(C.checkGoal({ ...g, goalDate: r.suggestedDate }).suggestedDate, undefined);
});
test('ありえない値や過去の目標日は拒否する', () => {
  const g = { height: 165, weight: 70, goal: 65, today: '2030-01-01', goalDate: '2030-12-01' };
  for (const bad of [{ height: 1.65 }, { weight: NaN }, { goal: 71 }, { goalDate: '2030-01-01' }, { goalDate: '' }])
    assert.equal(C.checkGoal({ ...g, ...bad }).ok, false, JSON.stringify(bad));
});
test('続けた日は累計で数え、写真だけの食事も含む', () => {
  const s = { days: { '2030-01-01': { steps: [false, true] }, '2030-01-03': { steps: [], weight: 60 }, '2030-01-04': { steps: [false] } },
    meals: [{ date: '2030-01-03', items: [] }, { date: '2030-01-09', items: [] }] };
  assert.deepEqual([...C.activeDays(s)], ['2030-01-01', '2030-01-03', '2030-01-09']);
});
test('カロリーは10kcal単位、量の倍率、未入力の件数', () => {
  assert.equal(C.itemKcal({ kcal: 235, size: 's' }), 160);
  assert.equal(C.itemKcal({ kcal: 700, size: 'l' }), 910);
  const r = C.dayFood([{ date: 'a', items: [{ kcal: 700, size: 'm' }, { kcal: 100, size: 's' }] }, { date: 'a', items: [] }, { date: 'b', items: [] }], 'a');
  assert.deepEqual({ ...r }, { kcal: 770, missing: 1, count: 2 });
});
test('全角数字を受け付ける', () => {
  assert.equal(C.num('６０．５'), 60.5); assert.ok(Number.isNaN(C.num('')));
});
test('料理はひらがな・カタカナ・漢字で探せる', () => {
  for (const q of ['おやこ', 'オヤコ', '親子']) assert.ok(C.searchFoods(C.FOODS, q).some(f => f.name === '親子丼'), q);
});
test('料理一覧は約150品で重複がなく、値が妥当', () => {
  assert.ok(C.FOODS.length >= 145, String(C.FOODS.length));
  assert.equal(new Set(C.FOODS.map(f => f.name)).size, C.FOODS.length);
  for (const f of C.FOODS) assert.ok(f.name && f.yomi && f.kcal >= 0 && f.kcal <= 1300, f.name);
});
test('壊れた読み込みデータを拒否し、余計な項目を落とす', () => {
  for (const bad of [null, {}, { app: 'x' }, { app: 'kyou-no-ippo', state: { profile: null } }]) assert.throws(() => C.parseBackup(bad));
  const profile = { reason: '服', height: 165, startWeight: 70, goalWeight: 65, goalDate: '2031-01-01', steps: ['a', 'b', 'c'], rewards: {}, photoId: 'evil' };
  const r = C.parseBackup({ app: 'kyou-no-ippo', photos: { evil: 'https://example.com/x.png' }, state: { profile,
    days: { '2030-01-01': { weight: 'x', steps: [1] }, '__proto__x': {} }, extra: 1, meals: [{ id: 'm', date: '2030-01-01', type: 'zzz', items: [{ name: 'n', kcal: 'NaN', size: 'm' }] }] } });
  assert.equal(r.state.extra, undefined); assert.equal(Object.keys(r.photos).length, 0);
  assert.equal(r.state.profile.photoId, null); assert.equal(r.state.days['2030-01-01'].weight, null);
  assert.equal(r.state.meals[0].items.length, 0); assert.equal(r.state.meals[0].type, '間食');
  assert.throws(() => C.parseBackup({ app: 'kyou-no-ippo', state: { profile: { ...profile, goalWeight: 40 } } }));
});
