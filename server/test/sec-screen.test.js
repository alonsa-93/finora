// Reading the portfolio from the bank's screen: which table is the portfolio (pure), the answer that
// carries the same papers, a whole learning run with a fake bank window, and the reader itself in a
// real browser on pages built the way banks build theirs. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readScreenTables, screenHoldings, cellNumber, columnKind } from '../sec-screen.js';
import { anchorToAnswers, attachSecurities, findHoldings, readWithRecipe, cleanRecipe } from '../sec-learn.js';
import { findBrowser } from '../browser.js';

const TODAY = '2026-12-20';

// The portfolio table of a trading screen, as read from it: two-line headers, the paper's number
// under its name, buy / sell badges in the name cell, the price in agorot.
const tradeScreen = () => ({
  kind: 'grid',
  headers: ['שם\nנייר', 'שער\nאחרון', 'שינוי יומי\n%', 'שינוי יומי\nבמטבע הנייר', 'כמות\nבתיק', 'שווי אחזקה\nבמטבע הנייר', 'שווי אחזקה\n(₪)'],
  rows: [
    ['קמ\nקרן כספית שקלית לדוגמה\n5100001', '102.5', '0.01%', '4.10 ₪', '40,000', '41,000.00 ₪', '41,000.00 ₪'],
    ['קמ\nקרן מחקה ת"א 125\n5100002', '310.25', '0.53%', '120.00 ₪', '8,000', '24,820.00 ₪', '24,820.00 ₪'],
    ['קמ\nקרן מחקה ת"א 35\n5100003', '240.4', '0.85%', '210.00 ₪', '10,500', '25,242.00 ₪', '25,242.00 ₪'],
  ],
});
// What such a site sends for it: short field names that say little, more fields than the screen shows.
const tradeAnswer = () => ({
  url: 'https://trade.bank.co.il/api/pf/v3/positions?acc=12-345-678901&d=20261220&_=1797584514136', method: 'GET', body: null, xsrf: false,
  json: { status: 'OK', data: [{ acc: '12-345-678901', pos: [
    { pid: 5100001, nm: 'קרן כספית שקלית לדוגמה', q: 40000, lp: 102.5, mv: 41000, mvc: 41000, ap: 103.1, chg: 0.01 },
    { pid: 5100002, nm: 'קרן מחקה ת"א 125', q: 8000, lp: 310.25, mv: 24820, mvc: 24820, ap: 290.2, chg: 0.53 },
    { pid: 5100003, nm: 'קרן מחקה ת"א 35', q: 10500, lp: 240.4, mv: 25242, mvc: 25242, ap: 201.5, chg: 0.85 },
  ] }] },
});
// The ticker of market indices every screen of such a site carries: a name, a number, a "value".
const indicesAnswer = () => ({
  url: 'https://trade.bank.co.il/api/market/indices', method: 'GET', body: null, xsrf: false,
  json: { securities: Array.from({ length: 40 }, (_, i) => ({ securityName: `ת"א-מדד ${i}`, indexUnits: 130 + i, changeValue: (i % 7) / 3, lastRate: 4000 + i })) },
});

test('screen: a cell as a bank writes it becomes a number', () => {
  assert.equal(cellNumber('41,000.00 ₪'), 41000);
  assert.equal(cellNumber('40,000'), 40000);
  assert.equal(cellNumber('-1,204.5 ש"ח'), -1204.5);
  assert.equal(cellNumber('1,204.5-'), -1204.5);
  assert.equal(cellNumber('(1,204.5)'), -1204.5);
  assert.equal(cellNumber('0.35%'), 0.35);
  assert.equal(cellNumber('הראל'), null);
  assert.equal(cellNumber(''), null);
});

test('screen: a column is known by its header, at any bank', () => {
  const kinds = (list) => list.map(columnKind);
  assert.deepEqual(kinds(['שם נייר', 'מס\' נייר', 'כמות בתיק', 'שער אחרון', 'שווי אחזקה (₪)']), ['name', 'id', 'quantity', 'price', 'value']);
  assert.deepEqual(kinds(['שם הנייר', 'מספר נייר', 'יחידות', 'שער', 'שווי בש"ח']), ['name', 'id', 'quantity', 'price', 'value']);
  assert.deepEqual(kinds(['שער עלות', 'עלות', 'רווח/הפסד', 'רווח/הפסד ב-%', 'תשואה']), ['unitCost', 'cost', 'profit', 'returnPct', 'returnPct']);
  assert.deepEqual(kinds(['שינוי יומי %', 'שינוי יומי במטבע הנייר', 'שינוי מעלות', 'סוג פעולה', '']), [null, null, 'profit', null, null]);
  assert.deepEqual(kinds(['Security name', 'Quantity', 'Last price', 'Market value']), ['name', 'quantity', 'price', 'value']);
});

test('screen: the portfolio table is read as the user sees it', () => {
  const r = screenHoldings(tradeScreen());
  assert.equal(r.holdings.length, 3);
  assert.deepEqual(r.holdings[0], { id: '5100001', name: 'קרן כספית שקלית לדוגמה', quantity: 40000, price: 102.5, value: 41000, cost: null, profit: null, returnPct: null, currency: 'ILS' });
  assert.equal(Math.round(r.holdings.reduce((s, h) => s + h.value, 0) * 100), 9106200, 'the total the bank shows');
  assert.equal(r.checked, true, 'quantity x price (in agorot) = value');
  assert.equal(r.priceScale, 100);
});

test('screen: a classic table with cost and profit, a total line, and tables that are not a portfolio', () => {
  const r = screenHoldings({ kind: 'table', headers: ['שם נייר', 'מס\' נייר', 'כמות', 'שער', 'שווי בש"ח', 'שער עלות', 'רווח/הפסד', 'רווח/הפסד ב-%'], rows: [
    ['לאומי', '604611', '182', '5,475', '9,964.50', '4,395.60', '1,964.50', '24.56%'],
    ['טבע', '629014', '41', '6,439', '2,639.99', '7,561', '460.01-', '14.84%-'],
    ['סה"כ', '', '', '', '12,604.49', '', '1,504.49', ''],
  ] });
  assert.equal(r.holdings.length, 2, 'the total line is not a paper');
  assert.deepEqual(r.holdings.map((h) => Math.round(h.cost)), [8000, 3100], 'a price per unit becomes what the paper cost');
  assert.deepEqual(r.holdings.map((h) => h.profit), [1964.5, -460.01]);
  assert.deepEqual(r.holdings.map((h) => h.returnPct), [24.56, -14.84]);

  // trades, an index ticker, and a table with no worth: none is a portfolio
  assert.equal(screenHoldings({ kind: 'grid', headers: ['שם נייר', 'סוג פעולה', 'תאריך ערך', 'כמות', 'שער', 'שווי'], rows: [['לאומי', 'קנייה', '17/12/2026', '10', '5,475', '547.5']] }), null);
  assert.equal(screenHoldings({ kind: 'grid', headers: ['מדד', 'שער', 'שינוי'], rows: [['ת"א-35', '4,259.45', '0.1%']] }), null);
  assert.equal(screenHoldings({ kind: 'table', headers: ['שם נייר', 'שער', 'שינוי יומי'], rows: [['לאומי', '5,475', '0.2%']] }), null);

  // the profit and its percent in one cell ("שינוי מעלות")
  const one = screenHoldings({ kind: 'grid', headers: ['שם נייר', 'כמות', 'שער אחרון', 'שווי', 'שינוי מעלות'], rows: [['קרן כספית\n5100001', '100', '102.5', '102.50 ₪', '5.60 ₪ (5.6%)']] });
  assert.equal(one.holdings[0].profit, 5.6);
  assert.equal(one.holdings[0].returnPct, 5.6);
});

test('screen: the answer that carries the papers on the screen becomes the recipe, whatever its fields are called', () => {
  const screen = screenHoldings(tradeScreen()).holdings;
  assert.equal(findHoldings([indicesAnswer()], TODAY), null, 'a list of indices alone is never taken for a portfolio');
  const tied = anchorToAnswers([indicesAnswer(), tradeAnswer(), indicesAnswer()], screen, TODAY);
  assert.equal(tied.matched, 3);
  assert.deepEqual(tied.recipe.path, ['data', 0, 'pos'], 'a list inside the first account is reachable once the screen named it');
  assert.equal(tied.recipe.map.id, 'pid');
  assert.equal(tied.recipe.map.name, 'nm');
  assert.equal(tied.recipe.map.quantity, 'q');
  assert.equal(tied.recipe.map.price, 'lp');
  assert.ok(['mv', 'mvc'].includes(tied.recipe.map.value));
  assert.equal(tied.recipe.map.priceScale, 100);
  assert.match(tied.recipe.url, /d=\{ymd\}&_=\{now\}$/, 'today and the cache-buster are placeholders');
  assert.deepEqual(tied.holdings.map((h) => h.value), [41000, 24820, 25242]);
  // the stored recipe reads tomorrow's answer
  const stored = cleanRecipe(JSON.parse(JSON.stringify(tied.recipe)));
  const later = tradeAnswer().json;
  later.data[0].pos[0].mv = 41100; later.data[0].pos[0].mvc = 41100;
  assert.equal(readWithRecipe(later, stored)[0].value, 41100);
  assert.equal(cleanRecipe({ ...tied.recipe, path: ['data', 9999, 'pos'] }), null);

  // prices ticked between the answer and the look at the screen: still the same list
  const moved = screen.map((h) => ({ ...h, price: h.price * 1.002, value: h.value * 1.002 }));
  assert.equal(anchorToAnswers([tradeAnswer()], moved, TODAY).matched, 3);
  // no answer has these papers: nothing is tied (the screen stays the source)
  assert.equal(anchorToAnswers([indicesAnswer()], screen, TODAY), null);
});

// ---- a whole learning run ---------------------------------------------------------------------------
function fakeBankWindow() {
  const on = {};
  const emit = (ev, x) => (on[ev] || []).slice().forEach((f) => f(x));
  const add = (ev, f) => { (on[ev] = on[ev] || []).push(f); };
  let shown = { where: 'login.bank.co.il/home', tables: [] };
  const page = {
    url: () => 'https://login.bank.co.il/ng-portals/rb/he/homepage',
    on: add, once: add,
    browser: () => ({ once: (ev, f) => add(`browser:${ev}`, f), pages: async () => [page] }),
    browserContext: () => ctx,
    frames: () => [{ evaluate: async () => shown }],
    show(tables) { shown = { where: 'trade.bank.co.il/portfolio/12-345-678901', tables }; },
    answer(a) {
      emit('response', { url: () => a.url, headers: () => ({ 'content-type': 'application/json' }), text: async () => JSON.stringify(a.json),
        request: () => ({ resourceType: () => 'xhr', method: () => a.method, postData: () => a.body, headers: () => ({}) }) });
    },
    closeByUser: () => { emit('close'); emit('browser:disconnected'); },
  };
  const ctx = { on: () => {}, off: () => {} };
  return page;
}
const tick = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });

test('learning run: the papers on the screen win over a list of indices, and are tied to their answer', async () => {
  const page = fakeBankWindow();
  const scraper = { page, fetchData: async () => ({ success: true, accounts: [] }) };
  const out = {};
  attachSecurities(scraper, { securities: { mode: 'learn' }, today: TODAY, lookEveryMs: 20 }, out);
  const run = scraper.fetchData();
  await tick(10);
  page.answer({ ...indicesAnswer(), url: 'https://login.bank.co.il/api/market/indices' });   // on the home page, before the user moved
  await tick(60);
  page.answer({ ...tradeAnswer(), url: 'https://trade.bank.co.il/api/pf/v3/positions?acc=12-345-678901&d=20261220' });
  page.show([{ kind: 'grid', headers: ['מדד', 'שער', 'שינוי'], rows: [['ת"א-35', '4,259.45', '0.1%']] }, tradeScreen()]);
  await tick(80);
  page.closeByUser();
  assert.equal((await run).success, true);
  const v = out.value;
  assert.equal(v.found, true);
  assert.equal(v.source, 'screen');
  assert.equal(v.holdings.length, 3);
  assert.equal(v.onScreen, 3);
  assert.equal(v.recipes.length, 1);
  assert.equal(v.recipes[0].map.id, 'pid');
  // the support outline: headers and field names, nothing of the user's
  const text = JSON.stringify(v.outline);
  assert.match(text, /כמות/);
  assert.match(text, /"pid"/);
  for (const secret of ['קרן כספית שקלית', '5100001', '41000', '40000', '12-345-678901']) assert.equal(text.includes(secret), false, secret);
});

test('learning run: a screen with no answer behind it is still read (as of now), and no screen at all is a miss', async () => {
  const page = fakeBankWindow();
  const scraper = { page, fetchData: async () => ({ success: true, accounts: [] }) };
  const out = {};
  attachSecurities(scraper, { securities: { mode: 'learn' }, today: TODAY, lookEveryMs: 20 }, out);
  const run = scraper.fetchData();
  await tick(10);
  page.show([tradeScreen()]);
  await tick(80);
  page.closeByUser();
  await run;
  assert.equal(out.value.found, true);
  assert.equal(out.value.source, 'screen');
  assert.deepEqual(out.value.recipes, []);
  assert.deepEqual(out.value.holdings.map((h) => h.id), ['5100001', '5100002', '5100003']);

  const page2 = fakeBankWindow();
  const s2 = { page: page2, fetchData: async () => ({ success: true, accounts: [] }) };
  const out2 = {};
  attachSecurities(s2, { securities: { mode: 'learn' }, today: TODAY, lookEveryMs: 20 }, out2);
  const run2 = s2.fetchData();
  await tick(10);
  page2.answer({ ...indicesAnswer(), url: 'https://login.bank.co.il/api/market/indices' });
  await tick(60);
  page2.closeByUser();
  await run2;
  assert.equal(out2.value.found, false, 'the indices are not offered as a portfolio');
  assert.equal(out2.value.answers, 1);
});

// ---- the reader in a real browser -------------------------------------------------------------------
// Three ways a site builds the same table. Skipped when this computer has no browser to run them in.
const STYLE = '<style>body{font:14px Arial;direction:rtl;margin:20px} .row{display:flex;height:44px;align-items:center} .c{width:150px} .nm{width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}</style>';
const PAPERS = [
  ['קרן כספית שקלית לדוגמה', '5100001', '102.5', '0.01%', '4.10 ₪', '40,000', '41,000.00 ₪', '41,000.00 ₪'],
  ['קרן מחקה ת"א 125', '5100002', '310.25', '0.53%', '120.00 ₪', '8,000', '24,820.00 ₪', '24,820.00 ₪'],
  ['קרן מחקה ת"א 35', '5100003', '240.4', '0.85%', '210.00 ₪', '10,500', '25,242.00 ₪', '25,242.00 ₪'],
];
const HEADS = [['name', 'שם<br>נייר'], ['last', 'שער<br>אחרון'], ['dp', 'שינוי יומי<br>%'], ['dv', 'שינוי יומי<br>במטבע הנייר'], ['qty', 'כמות<br>בתיק'], ['mvc', 'שווי אחזקה<br>במטבע הנייר'], ['mv', 'שווי אחזקה<br>(₪)']];
const nameCell = (p) => `<span>ק</span><span>מ</span><div class="nm">${p[0]}</div><div>${p[1]}</div>`;
// a grid with the name column pinned in a container of its own, the way trading screens do it
const gridPage = () => `${STYLE}<div style="height:30px">שווי תיק עדכני 91,062.00 ₪</div><div role="treegrid">
  <div role="rowgroup"><div role="row" class="row">${HEADS.map(([id, t]) => `<div role="columnheader" col-id="${id}" class="c">${t}</div>`).join('')}</div></div>
  <div style="display:flex"><div class="pinned">${PAPERS.map((p, i) => `<div role="row" row-index="${i}" class="row"><div role="gridcell" col-id="name" class="c">${nameCell(p)}</div></div>`).join('')}</div>
  <div class="center">${PAPERS.map((p, i) => `<div role="row" row-index="${i}" class="row">${HEADS.slice(1).map(([id], k) => `<div role="gridcell" col-id="${id}" class="c">${p[k + 2]}</div>`).join('')}</div>`).join('')}</div></div></div>`;
const tablePage = () => `${STYLE}<table><thead><tr><th>שם נייר</th><th>מס' נייר</th><th>כמות</th><th>שער</th><th>שווי בש"ח</th></tr></thead><tbody>
  ${PAPERS.map((p) => `<tr><td>${p[0]}</td><td>${p[1]}</td><td>${p[5]}</td><td>${p[2]}</td><td>${p[6]}</td></tr>`).join('')}</tbody></table>`;
// no table and no roles at all: only boxes laid out in lines
const layoutPage = () => `${STYLE}<div><div class="row">${HEADS.map(([, t]) => `<span class="c">${t}</span>`).join('')}</div>
  ${PAPERS.map((p) => `<div class="row"><span class="c">${nameCell(p)}</span>${HEADS.slice(1).map((_, k) => `<span class="c">${p[k + 2]}</span>`).join('')}</div>`).join('')}</div><p style="margin-top:200px">הערה: הנתונים מוצגים בהשהיה של 15 דקות</p>`;

test('screen reader in a real browser: a grid with a pinned column, a plain table, and bare layout', async (t) => {
  const exe = process.env.FINORA_NO_BROWSER_TEST ? null : findBrowser();
  if (!exe) { t.skip('no browser on this computer'); return; }
  let browser; let dir;
  try {
    const { default: puppeteer } = await import('puppeteer-core');
    dir = mkdtempSync(join(tmpdir(), 'finora-screen-'));
    browser = await puppeteer.launch({ executablePath: exe, headless: true, userDataDir: dir, args: ['--no-first-run', '--no-default-browser-check', '--disable-extensions'] });
  } catch (e) { t.skip(`the browser did not start here: ${String(e?.message).slice(0, 80)}`); try { rmSync(dir, { recursive: true, force: true }); } catch { /* left for the OS */ } return; }
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1300, height: 800 });
    const read = async (html) => {
      await page.setContent(`<!doctype html><html dir="rtl"><body>${html}</body></html>`);
      const seen = await page.evaluate(readScreenTables);
      return seen.tables.map(screenHoldings).filter(Boolean).sort((a, b) => b.score - a.score)[0];
    };
    for (const [what, html, kind] of [['grid', gridPage(), 'grid'], ['table', tablePage(), 'table'], ['layout', layoutPage(), 'layout']]) {
      const r = await read(html);
      assert.ok(r, `${what}: a portfolio was read`);
      assert.equal(r.kind, kind, what);
      assert.deepEqual(r.holdings.map((h) => h.id), ['5100001', '5100002', '5100003'], what);
      assert.deepEqual(r.holdings.map((h) => h.name), PAPERS.map((p) => p[0]), `${what}: the whole name, also where the screen cuts it`);
      assert.deepEqual(r.holdings.map((h) => h.quantity), [40000, 8000, 10500], what);
      assert.deepEqual(r.holdings.map((h) => h.price), [102.5, 310.25, 240.4], what);
      assert.deepEqual(r.holdings.map((h) => h.value), [41000, 24820, 25242], what);
      assert.equal(r.checked, true, what);
    }
  } finally {
    try { await browser.close(); } catch { /* already gone */ }
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left for the OS */ }
  }
});
