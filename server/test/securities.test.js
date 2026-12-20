// The card cycle (a card's month runs from its charge day), the securities figures, and the step
// that learns the bank's portfolio screen. Run: npm test
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.FINORA_DATA_DIR = mkdtempSync(join(tmpdir(), 'finora-test-'));
process.env.FINORA_QUIET = '1';

let db; let store; let repo; let analytics; let cats; let sec; let learn;
before(async () => {
  const { openDb } = await import('../db.js');
  db = openDb('real');
  store = await import('../store.js');
  repo = await import('../repo.js');
  analytics = await import('../analytics.js');
  cats = await import('../categories.js');
  sec = await import('../securities.js');
  learn = await import('../sec-learn.js');
});

const NOW = '2026-12-18T08:00:00.000Z';
const TODAY = '2026-12-18';
const t = (o) => ({
  identifier: null, processedDate: o.date, memo: null, originalAmount: o.amount, originalCurrency: 'ILS',
  instNumber: null, instTotal: null, status: 'completed', providerCategory: null, ...o,
});
let accN = 0;
function account(type, connectionId = null) {
  accN += 1;
  return store.upsertAccount(db, { connectionId, companyId: type === 'card' ? 'max' : 'hapoalim', type, accountNumber: `s${accN}`, balance: null, now: NOW });
}
function connection(companyId = 'hapoalim') {
  return Number(db.prepare(`INSERT INTO connections (company_id, nickname, cred_blob, cred_uuid, created_at, last_status)
    VALUES (?, ?, ?, ?, ?, 'ok')`).run(companyId, 'בדיקה', Buffer.from('x'), 'u', NOW).lastInsertRowid);
}

// ---- the card cycle -------------------------------------------------------------------------------

test('cycle: the charge day comes from the card\'s own bills; a row belongs to the cycle that bills it', () => {
  const rows = [];
  for (let m = 6; m <= 11; m += 1) {
    rows.push({ accountId: 1, date: `2026-${String(m).padStart(2, '0')}-20`, processedDate: `2026-${String(m + 1).padStart(2, '0')}-10` });
  }
  rows.push({ accountId: 1, date: '2026-11-25', processedDate: '2026-11-26' });   // an immediate debit: not the charge day
  rows.push({ accountId: 2, date: '2026-11-25', processedDate: '2026-12-10' });   // too few rows to tell
  const days = analytics.cardChargeDays(rows, [{ id: 1, type: 'card' }, { id: 2, type: 'card' }, { id: 3, type: 'bank' }]);
  assert.deepEqual([...days.entries()], [[1, 10]]);

  // no charge day: the calendar month
  assert.deepEqual(analytics.periodOf('2026-12-05', '2026-12-05', null), { month: '2026-12', day: 5 });
  // billed on the 10th: 10.12 opens the December cycle, 9.12 still closes November's
  assert.deepEqual(analytics.periodOf('2026-12-10', '2027-01-10', 10), { month: '2026-12', day: 1 });
  assert.equal(analytics.periodOf('2026-12-09', '2026-12-10', 10).month, '2026-11');
  assert.equal(analytics.periodOf('2026-12-18', null, 10).month, '2026-12', 'not billed yet: by the purchase date');
  assert.equal(analytics.periodOf('2026-12-03', null, 10).month, '2026-11');
  // the 10th was not a business day and the bill came on the 12th: still that bill's cycle
  assert.equal(analytics.periodOf('2026-10-09', '2026-10-12', 10).month, '2026-09');
  // a purchase the company moved to the next bill follows the bill, not its date
  assert.equal(analytics.periodOf('2026-11-08', '2026-12-10', 10).month, '2026-11');
  assert.deepEqual(analytics.cycleRange('2026-12', 10), { from: '2026-12-10', to: '2027-01-09' });
});

test('cycle: the running month counts the card from its last charge, the bank from the 1st; the list behind a figure is the same rows', () => {
  const card = account('card');
  const bank = account('bank');
  const txns = [];
  // six billed cycles (the bill comes on the 10th), then purchases before and after the last charge
  for (let m = 6; m <= 11; m += 1) {
    const mm = String(m).padStart(2, '0');
    const bill = `2026-${String(m + 1).padStart(2, '0')}-10`;
    txns.push(t({ date: `2026-${mm}-15`, processedDate: bill, description: `סופר ${mm}`, amount: -50000 }));
  }
  txns.push(t({ date: '2026-12-05', processedDate: '2026-12-10', description: 'לפני החיוב', amount: -11100 }));
  txns.push(t({ date: '2026-12-10', processedDate: '2027-01-10', description: 'אחרי החיוב א', amount: -20000 }));
  txns.push(t({ date: '2026-12-15', processedDate: '2027-01-10', description: 'אחרי החיוב ב', amount: -30000 }));
  store.ingestTransactions(db, { accountId: card, accountType: 'card', windowStart: '2026-05-01', now: NOW, txns });
  store.ingestTransactions(db, { accountId: bank, accountType: 'bank', windowStart: '2026-05-01', now: NOW, txns: [
    t({ date: '2026-11-28', description: 'משכורת', amount: 1500000 }),
    t({ date: '2026-12-01', description: 'משכורת', amount: 1600000 }),
    t({ date: '2026-12-03', description: 'חברת החשמל', amount: -7000 }),
  ] });

  const ds = repo.loadDataset(db, TODAY);
  assert.equal(ds.chargeDays.get(card), 10);
  const sm = analytics.computeSummary(ds, '2026-12');
  assert.equal(sm.cycle.day, 10);
  assert.equal(sm.cycle.from, '2026-12-10');
  // the card: only what was bought since the 10th; the bank: since the 1st
  assert.equal(sm.totals.expenses, 200 + 300 + 70);
  assert.equal(sm.totals.income, 16000);
  assert.equal(sm.income.items[0].amount, 16000);
  assert.equal(sm.income.months.length, sm.income.averageMonths);

  // the transactions list with cycle=1 is these rows, and nets to the same figure
  const rows = analytics.monthRows(ds, '2026-12', true);
  const names = rows.map((r) => r.description);
  assert.ok(names.includes('אחרי החיוב א') && !names.includes('לפני החיוב'));
  const list = repo.queryTransactions(db, { cycleIds: rows.map((r) => r.id), kind: 'spending', sort: 'date', order: 'desc', limit: 500, offset: 0 });
  assert.equal(list.net.total, sm.totals.expenses, 'the number clicked on is the number landed on');

  // before the charge day of the month the card still stands in the cycle that began last month
  const early = repo.loadDataset(db, '2026-12-05');
  assert.ok(early.lagAccounts.has(card));
  const lagged = analytics.monthRows(early, '2026-12', true).map((r) => r.description);
  assert.ok(lagged.includes('סופר 11') && lagged.includes('לפני החיוב'));
  // the calendar view (annual summary, a chosen period) is unchanged by all this
  assert.equal(analytics.monthTotals(ds, '2026-12', { calendar: true }).expenses, 11100 + 20000 + 30000 + 7000);
});

// ---- securities: the money --------------------------------------------------------------------------

test('securities: bank rows about securities are their own neutral category, not income or expense', () => {
  for (const s of ['קניית ני"ע', 'מכירת ני״ע', 'דמי משמרת ני"ע', 'פדיון מק"מ', 'קנית מניות טבע', 'ניירות ערך - עמלה']) {
    assert.ok(cats.isSecuritiesText(s), s);
  }
  for (const s of ['קרן השתלמות', 'העברה לחשבון', 'משכורת', 'שופרסל']) assert.ok(!cats.isSecuritiesText(s), s);
  const bankRow = cats.categorize({ description: 'מכירת ני"ע', amount: 500000 }, { accountType: 'bank' });
  assert.deepEqual(bankRow, { category: 'investments', source: 'auto', isCardPayment: false });
  // on a card the same words are an ordinary purchase
  assert.notEqual(cats.categorize({ description: 'קניית ני"ע', amount: -100 }, { accountType: 'card' }).category, 'investments');
  // the user's own rule still wins
  const rules = new Map([[cats.normalizeDescription('מכירת ני"ע'), 'salary']]);
  assert.equal(cats.categorize({ description: 'מכירת ני"ע', amount: 500000 }, { accountType: 'bank', rules }).category, 'salary');
});

test('securities: deposited, withdrawn, value and return', () => {
  const conn = connection();
  const bank = account('bank', conn);
  store.ingestTransactions(db, { accountId: bank, accountType: 'bank', windowStart: '2025-01-01', now: NOW, txns: [
    t({ date: '2025-12-18', description: 'קניית ני"ע - קרן מחקה', amount: -1000000 }),
    t({ date: '2026-06-18', description: 'קניית ני"ע - לאומי', amount: -500000 }),
    t({ date: '2026-09-01', description: 'מכירת ני"ע - לאומי', amount: 200000 }),
    t({ date: '2026-10-01', description: 'דיבידנד ני"ע', amount: 10000 }),
    t({ date: '2026-10-02', description: 'משכורת', amount: 1500000 }),
  ] });

  let s = sec.computeSecurities(db, TODAY);
  assert.equal(s.hasHoldings, false);
  assert.equal(s.deposited, 15000);
  assert.equal(s.withdrawn, 2100);
  assert.equal(s.profit, null, 'no value yet: no return');
  // the summary of the month does not count the sale as income
  const ds = repo.loadDataset(db, TODAY);
  assert.equal(analytics.monthTotals(ds, '2026-09', { calendar: true }).income, 0);

  assert.equal(sec.storeHoldings(db, conn, [], { now: NOW, today: TODAY }), 0, 'an empty answer never wipes the portfolio');
  const n = sec.storeHoldings(db, conn, [
    { id: '5124573', name: 'קרן מחקה', quantity: 100, price: 120, value: 12000, cost: 10000, profit: 2000, returnPct: 20 },
    { id: '604611', name: 'לאומי', quantity: 50, price: 55, value: 2750, cost: 3000 },
    { name: '', value: 5 }, { name: 'שבור', value: 'x' },
  ], { now: NOW, today: TODAY });
  assert.equal(n, 2);
  s = sec.computeSecurities(db, TODAY);
  assert.equal(s.hasHoldings, true);
  assert.equal(s.value, 14750);
  assert.equal(s.putIn, 15000);
  assert.equal(s.profit, 14750 + 2100 - 15000);
  assert.equal(s.returnPct, Math.round(((14750 + 2100 - 15000) / 15000) * 1000) / 10);
  assert.ok(s.yearlyPct > 0 && s.yearlyPct < 30);
  const leumi = s.holdings.find((h) => h.id === '604611');
  assert.equal(leumi.profit, -250);
  assert.equal(leumi.returnPct, -8.3);
  assert.equal(s.holdings[0].name, 'קרן מחקה', 'the biggest first');
  assert.deepEqual(s.byYear.map((y) => [y.year, y.deposited, y.withdrawn]), [['2026', 5000, 2100], ['2025', 10000, 0]]);
  assert.equal(s.snapshots.at(-1).value, 14750);

  // what was put in before the history starts is the user's to say
  sec.setOpening(db, 4000);
  s = sec.computeSecurities(db, TODAY);
  assert.equal(s.opening, 4000);
  assert.equal(s.putIn, 19000);
  assert.equal(s.profit, 14750 + 2100 - 19000);
  sec.setOpening(db, 0);

  // a second read on the same day replaces the day's snapshot, and a sold paper leaves the list
  sec.storeHoldings(db, conn, [{ id: '5124573', name: 'קרן מחקה', quantity: 100, price: 121, value: 12100, cost: 10000 }], { now: NOW, today: TODAY });
  s = sec.computeSecurities(db, TODAY);
  assert.equal(s.holdings.length, 1);
  assert.equal(s.snapshots.filter((x) => x.date === TODAY).length, 1);
});

test('securities: the yearly rate weighs each deposit by how long it was in', () => {
  assert.equal(sec.yearlyReturn([{ date: '2025-12-18', amount: -1000 }, { date: '2026-12-18', amount: 1100 }], '2026-12-18'), 10);
  assert.equal(sec.yearlyReturn([{ date: '2026-12-01', amount: -1000 }, { date: '2026-12-18', amount: 1100 }], '2026-12-18'), null, 'too short to speak of a year');
  assert.equal(sec.yearlyReturn([{ date: '2025-12-18', amount: -1000 }], '2026-12-18'), null);
  const late = sec.yearlyReturn([{ date: '2025-12-18', amount: -1000 }, { date: '2026-11-18', amount: -1000 }, { date: '2026-12-18', amount: 2100 }], '2026-12-18');
  assert.ok(late > 9 && late < 10, `money that came in last month hardly weighs: ${late}`);
});

// ---- learning the bank's portfolio screen -----------------------------------------------------------

const portfolioAnswer = () => ({
  url: 'https://login.bank.co.il/ServerServices/capital-market/portfolio?accountId=12-170-123456&date=20261218&_=1797584514136',
  method: 'GET', body: null, xsrf: false,
  json: { metadata: { messages: [] }, portfolio: { totalValue: 60885, securities: [
    { securityNumber: 5124573, securityName: 'קרן מחקה S&P 500', holdingQuantity: 1486, lastPrice: 2413.9, marketValue: 35870.55, purchaseCost: 30000, profitLoss: 5870.55, profitLossPercent: 19.57, currencyCode: 'ILS' },
    { securityNumber: 1160985, securityName: 'אג"ח ממשלתי שקלי 0330', holdingQuantity: 11800, lastPrice: 105.17, marketValue: 12410.06, purchaseCost: 12000, profitLoss: 410.06, profitLossPercent: 3.42, currencyCode: 'ILS' },
    { securityNumber: 604611, securityName: 'לאומי', holdingQuantity: 182, lastPrice: 5475, marketValue: 9964.5, purchaseCost: 8000, profitLoss: 1964.5, profitLossPercent: 24.56, currencyCode: 'ILS' },
    { securityNumber: 629014, securityName: 'טבע', holdingQuantity: 41, lastPrice: 6439, marketValue: 2639.99, purchaseCost: 3100, profitLoss: -460.01, profitLossPercent: -14.84, currencyCode: 'ILS' },
  ] } },
});
const transactionsAnswer = () => ({
  url: 'https://login.bank.co.il/ServerServices/current-account/transactions?accountId=1', method: 'GET', body: null, xsrf: false,
  json: { transactions: [
    { eventDate: 20261201, activityDescription: 'משכורת', eventAmount: 19120, currentBalance: 30000, valueDate: 20261201, referenceNumber: 123 },
    { eventDate: 20261202, activityDescription: 'שכר דירה', eventAmount: 5200, currentBalance: 24800, valueDate: 20261202, referenceNumber: 124 },
    { eventDate: 20261205, activityDescription: 'ביטוח', eventAmount: 300, currentBalance: 24500, valueDate: 20261205, referenceNumber: 125 }] },
});

test('learning: the holdings list is found among the site\'s answers, and can be read again later', () => {
  assert.equal(learn.findHoldings([transactionsAnswer()], TODAY), null, 'a list of transactions is not a portfolio');
  const found = learn.findHoldings([transactionsAnswer(), portfolioAnswer()], TODAY);
  assert.equal(found.recipes.length, 1);
  const r = found.recipes[0];
  assert.deepEqual(r.path, ['portfolio', 'securities']);
  assert.equal(r.map.priceScale, 100, 'the price is in agorot: quantity x price / 100 = value');
  assert.deepEqual(found.holdings[0], { id: '5124573', name: 'קרן מחקה S&P 500', quantity: 1486, price: 2413.9, value: 35870.55, cost: 30000, profit: 5870.55, returnPct: 19.57, currency: 'ILS' });
  // the day's date and the cache stamp are placeholders, filled again on every read
  assert.ok(r.url.includes('date={ymd}') && r.url.includes('_={now}'));
  assert.equal(learn.fillTemplate(r.url, '2027-01-05', 111), 'https://login.bank.co.il/ServerServices/capital-market/portfolio?accountId=12-170-123456&date=20270105&_=111');

  // the recipe survives being stored (settings are JSON) and reads a later answer of the same shape
  const stored = learn.cleanRecipe(JSON.parse(JSON.stringify(r)));
  const later = portfolioAnswer().json;
  later.portfolio.securities.pop();
  assert.equal(learn.readWithRecipe(later, stored).length, 3);
  assert.deepEqual(learn.readWithRecipe({ portfolio: { securities: [] } }, stored), [], 'everything was sold: an empty portfolio');
  assert.equal(learn.readWithRecipe({ portfolio: {} }, stored), null, 'the site changed: say so instead of guessing');
  assert.equal(learn.cleanRecipe({ url: 'javascript:alert(1)', method: 'GET', path: [], map: {} }), null);
  assert.equal(learn.cleanRecipe({ url: 'https://x.co.il/a', method: 'DELETE', path: ['a'], map: { name: 'n', value: 'v' } }).method, 'GET', 'nothing but a read is ever replayed');
});

test('learning: short field names, numbers as text, shekel prices and a price per unit instead of a total cost', () => {
  const found = learn.findHoldings([{ url: 'https://x.bank.co.il/api/v2/data', method: 'POST', body: '{"view":"all"}', xsrf: true, json: { d: { rows: [
    { nm: 'Apple Inc', sym: 'AAPL', q: '10', px: '250.5', mv: '2,505.00', avgBuy: '200', chg: '25.25' },
    { nm: 'Tesla', sym: 'TSLA', q: '4', px: '400', mv: '1,600.00', avgBuy: '450', chg: '-11.11' },
    { nm: 'Nvidia', sym: 'NVDA', q: '7', px: '130', mv: '910.00', avgBuy: '100', chg: '30' }] } } }], TODAY);
  const r = found.recipes[0];
  assert.equal(r.method, 'POST');
  assert.equal(r.xsrf, true);
  assert.equal(r.map.priceScale, 1);
  assert.equal(r.map.unitCost, 'avgBuy');
  assert.deepEqual(found.holdings.map((h) => [h.name, h.value, h.cost, h.returnPct]), [['Apple Inc', 2505, 2000, 25.25], ['Tesla', 1600, 1800, -11.11], ['Nvidia', 910, 700, 30]]);
});

test('learning: a portfolio sent in parts is kept whole, and a summary beside the detail is not counted twice', () => {
  const a = portfolioAnswer();
  const b = { url: 'https://login.bank.co.il/ServerServices/capital-market/funds?date=20261218', method: 'GET', body: null, xsrf: false, json: { funds: [
    { paperName: 'קרן כספית שקלית', units: 2000, unitPrice: 104.2, worth: 2084, buyCost: 2000 },
    { paperName: 'קרן אג"ח כללי', units: 500, unitPrice: 310, worth: 1550, buyCost: 1500 },
    { paperName: 'קרן מניות חו"ל', units: 300, unitPrice: 1250, worth: 3750, buyCost: 3000 }] } };
  const summary = { ...a, url: 'https://login.bank.co.il/ServerServices/capital-market/summary', json: { top: a.json.portfolio.securities.slice(0, 3) } };
  const found = learn.findHoldings([summary, a, b], TODAY);
  assert.equal(found.recipes.length, 2);
  assert.equal(found.holdings.length, 7);
});

test('learning: what is kept when nothing was recognised has the shape of the answers and none of their content', () => {
  const out = JSON.stringify(learn.supportOutline([portfolioAnswer(), transactionsAnswer()]));
  for (const secret of ['123456', '35870', 'קרן מחקה', 'לאומי', 'משכורת', '19120', '5124573']) assert.ok(!out.includes(secret), secret);
  assert.ok(out.includes('securityName') && out.includes('marketValue'), 'the names of the fields are what support needs');
});

test('learning: reading the portfolio never changes or fails the sync it rides on', async () => {
  const good = { success: true, accounts: [{ accountNumber: '1' }] };
  // no page at all: the sync result is untouched and the failure is only noted
  const out = { value: null };
  const scraper = { fetchData: async () => good };
  learn.attachSecurities(scraper, { securities: { mode: 'read', recipes: [] }, today: TODAY }, out);
  assert.equal(await scraper.fetchData(), good);
  assert.equal(out.value.ok, false);

  // a failed scrape is returned as it is and the portfolio is not attempted
  const out2 = { value: null };
  const bad = { success: false, errorType: 'INVALID_PASSWORD' };
  const s2 = { page: {}, fetchData: async () => bad };
  learn.attachSecurities(s2, { securities: { mode: 'read', recipes: [] }, today: TODAY }, out2);
  assert.equal(await s2.fetchData(), bad);
  assert.equal(out2.value, null);

  // a page that answers: the recipe is replayed inside it and the holdings come back
  const a = portfolioAnswer();
  const recipe = learn.findHoldings([a], TODAY).recipes[0];
  const asked = [];
  const page = { url: () => 'https://login.bank.co.il/portal', evaluate: async (_fn, req) => { asked.push(req); return { status: 200, text: JSON.stringify(a.json) }; } };
  const out3 = { value: null };
  const s3 = { page, fetchData: async () => good };
  learn.attachSecurities(s3, { securities: { mode: 'read', recipes: [recipe] }, today: '2027-01-05' }, out3);
  assert.equal(await s3.fetchData(), good);
  assert.equal(out3.value.ok, true);
  assert.equal(out3.value.holdings.length, 4);
  assert.equal(asked[0].method, 'GET');
  assert.ok(asked[0].url.includes('date=20270105'));

  // a recipe that points at another site is never asked
  const out4 = { value: null };
  const s4 = { page, fetchData: async () => good };
  learn.attachSecurities(s4, { securities: { mode: 'read', recipes: [{ ...recipe, url: 'https://evil.example.com/x?date={ymd}' }] }, today: TODAY }, out4);
  await s4.fetchData();
  assert.deepEqual([out4.value.ok, out4.value.error], [false, 'OTHER_SITE']);
  assert.equal(asked.length, 1);

  // the site answers with a login page: said plainly, nothing stored
  const page5 = { url: () => 'https://login.bank.co.il/portal', evaluate: async () => ({ status: 200, text: '<html>login</html>' }) };
  const out5 = { value: null };
  const s5 = { page: page5, fetchData: async () => good };
  learn.attachSecurities(s5, { securities: { mode: 'read', recipes: [recipe] }, today: TODAY }, out5);
  await s5.fetchData();
  assert.equal(out5.value.error, 'NOT_JSON');
});

// A bank page as puppeteer shows it: answers arrive while the user moves around; the user closes it.
function fakeBankPage() {
  const on = {};
  const emit = (ev, x) => (on[ev] || []).slice().forEach((f) => f(x));
  const add = (ev, f) => { (on[ev] = on[ev] || []).push(f); };
  const browser = { once: (ev, f) => add(`browser:${ev}`, f) };
  const page = {
    url: () => 'https://login.bank.co.il/ng-portals/rb/he/homepage',
    on: add, once: add, browser: () => browser,
    browserContext: () => ({ on: () => {}, off: () => {} }),
    answer(json, url) {
      emit('response', {
        url: () => url,
        headers: () => ({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify(json),
        request: () => ({ resourceType: () => 'xhr', method: () => 'GET', postData: () => null, headers: () => ({}) }),
      });
    },
    closeByUser: () => { emit('close'); emit('browser:disconnected'); },
  };
  return page;
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test('learning: the bank window stays open past a list on the home page, until the user closes it', async () => {
  const page = fakeBankPage();
  const scraper = { page, fetchData: async () => ({ success: true, accounts: [] }) };
  const out = {};
  learn.attachSecurities(scraper, { securities: { mode: 'learn' }, today: TODAY }, out);
  let ended = false;
  const run = scraper.fetchData().then((r) => { ended = true; return r; });
  await tick();
  // the home page shows two of the papers right after the login
  const full = portfolioAnswer().json;
  const papers = full.portfolio.securities;
  const homeRows = papers.slice(0, 2);
  page.answer({ widget: { securities: homeRows } }, 'https://login.bank.co.il/ServerServices/home/summary');
  await tick(4000);   // longer than the old pause after a find
  assert.equal(ended, false, 'still open: the user has not reached the portfolio yet');
  // the user opens the portfolio screen, then closes the window
  page.answer(full, 'https://login.bank.co.il/ServerServices/capital-market/portfolio?date=20261220');
  await tick();
  page.closeByUser();
  const res = await run;
  assert.equal(res.success, true, 'closing the window does not fail the sync');
  assert.equal(out.value.found, true);
  assert.equal(out.value.holdings.length, papers.length, 'the whole portfolio, and the home-page summary is not counted twice');
  assert.equal(out.value.recipes.length, 1);
  assert.match(out.value.recipes[0].url, /capital-market/);
});

test('learning: closing the window before any list was seen is a miss with an outline, and the sync still succeeds', async () => {
  const page = fakeBankPage();
  const scraper = { page, fetchData: async () => ({ success: true, accounts: [] }) };
  const out = {};
  learn.attachSecurities(scraper, { securities: { mode: 'learn' }, today: TODAY }, out);
  const run = scraper.fetchData();
  await tick();
  page.answer(transactionsAnswer().json, 'https://login.bank.co.il/ServerServices/current-account/transactions');
  await tick();
  page.closeByUser();
  assert.equal((await run).success, true);
  assert.equal(out.value.found, false);
  assert.equal(out.value.answers, 1);
});

test('learning: nothing is kept until the user confirms; a failed read leaves the last portfolio in place', () => {
  const conn = connection();
  const c = { id: conn, company_id: 'hapoalim' };
  const a = portfolioAnswer();
  const found = learn.findHoldings([a], TODAY);
  const note = sec.takeSecuritiesResult(db, c, { mode: 'learn', found: true, recipes: found.recipes, holdings: found.holdings }, { mode: 'learn', now: NOW, today: TODAY });
  assert.match(note, /4/);
  assert.deepEqual(sec.recipesOf(db, conn), [], 'not stored before the yes');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sec_holdings WHERE connection_id = ?').get(conn).n, 0);
  let st = sec.learnStatus(db);
  assert.equal(st.preview.connectionId, conn);
  assert.equal(st.preview.count, 4);
  assert.throws(() => sec.confirmLearn(db, conn + 999, { now: NOW, today: TODAY }));

  sec.confirmLearn(db, conn, { now: NOW, today: TODAY });
  assert.equal(sec.recipesOf(db, conn).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sec_holdings WHERE connection_id = ?').get(conn).n, 4);
  st = sec.learnStatus(db);
  assert.equal(st.preview, null);
  assert.equal(st.connections.find((x) => x.id === conn).ready, true);

  // a later sync reads it; one that fails is recorded and the papers stay as they were
  sec.takeSecuritiesResult(db, c, { mode: 'read', ok: false, error: 'HTTP_403' }, { mode: 'read', now: NOW, today: TODAY });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sec_holdings WHERE connection_id = ?').get(conn).n, 4);
  assert.equal(sec.learnStatus(db).connections.find((x) => x.id === conn).read.ok, false);
  sec.takeSecuritiesResult(db, c, { mode: 'read', ok: true, holdings: found.holdings.slice(0, 2) }, { mode: 'read', now: NOW, today: TODAY });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sec_holdings WHERE connection_id = ?').get(conn).n, 2);
  assert.equal(sec.learnStatus(db).connections.find((x) => x.id === conn).read.ok, true);

  // a learning run that recognised nothing leaves only the outline file, without any content
  const conn2 = connection();
  sec.takeSecuritiesResult(db, { id: conn2, company_id: 'hapoalim' }, { mode: 'learn', found: false, answers: 2, outline: learn.supportOutline([transactionsAnswer()]) }, { mode: 'learn', now: NOW, today: TODAY });
  const miss = sec.learnStatus(db).miss;
  assert.equal(miss.connectionId, conn2);
  assert.ok(existsSync(miss.file));
  const text = readFileSync(miss.file, 'utf8');
  assert.ok(!text.includes('משכורת') && !text.includes('19120'));

  // forgetting: the recipe and today's papers go, the connection itself is untouched
  sec.forgetLearn(db, conn);
  assert.deepEqual(sec.recipesOf(db, conn), []);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM connections WHERE id = ?').get(conn).n, 1);
  // demo mode never offers learning
  assert.deepEqual(sec.learnStatus(db, { demo: true }), { available: false, connections: [], preview: null, miss: null });
});

test('learning: a portfolio read from the screen with no answer behind it is kept as of now, not as an automatic read', () => {
  const conn = connection();
  const c = { id: conn, company_id: 'hapoalim' };
  const onScreen = [
    { id: '5100001', name: 'קרן כספית שקלית לדוגמה', quantity: 40000, price: 102.5, value: 41000, cost: null, profit: null, returnPct: null, currency: 'ILS' },
    { id: '5100002', name: 'קרן מחקה ת"א 125', quantity: 8000, price: 310.25, value: 24820, cost: null, profit: null, returnPct: null, currency: 'ILS' },
  ];
  sec.takeSecuritiesResult(db, c, { mode: 'learn', found: true, source: 'screen', recipes: [], holdings: onScreen, onScreen: 2, checked: true,
    outline: { screen: [{ kind: 'grid', headers: ['שם נייר', 'כמות בתיק'], rows: 2 }], answers: [], otherSites: [] } }, { mode: 'learn', now: NOW, today: TODAY });
  let st = sec.learnStatus(db);
  assert.equal(st.preview.source, 'screen');
  assert.equal(st.preview.auto, false);
  assert.equal(Math.round(st.preview.total * 100), 6582000);
  assert.equal(st.preview.holdings[0].price, 102.5);
  // the outline of a run that found the portfolio is kept too, and has nothing of the user's in it
  const file = join(process.env.FINORA_DATA_DIR, 'support', 'securities-outline.json');
  const text = readFileSync(file, 'utf8');
  assert.match(text, /"found": true/);
  assert.ok(text.includes('כמות בתיק') && !text.includes('קרן כספית שקלית') && !text.includes('5100001') && !text.includes('41000'));

  sec.confirmLearn(db, conn, { now: NOW, today: TODAY });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sec_holdings WHERE connection_id = ?').get(conn).n, 2);
  st = sec.learnStatus(db).connections.find((x) => x.id === conn);
  assert.equal(st.ready, false, 'nothing to ask the site again');
  assert.equal(st.read.manual, true);
  assert.equal(st.read.count, 2);
  assert.equal(sec.computeSecurities(db, TODAY).hasHoldings, true);
});
