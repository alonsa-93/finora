// Securities held at the bank: what went in, what came back, what the portfolio is worth now and
// what it earned. Two sources, each said for what it is:
//  - the money: bank rows in the category "ניירות ערך" (categories.js recognises them by their text;
//    the user can file any row there, or take one out, like any other category). Money that left the
//    account for securities is "deposited"; money that came back (sales, redemptions, dividends) is
//    "withdrawn".
//  - the papers: the holdings as the bank lists them (sec_holdings, filled by the sync once the bank's
//    securities screen was learned: sec-learn.js), with the bank's own cost per paper when it gives one.
// Everything here is read-only maths over those two; amounts are agorot inside, shekels out.
import { toILS, toAgorot } from './money.js';
import { getSetting, setSetting, tx } from './db.js';
import { daysBetween } from './dates.js';
import { companyMeta } from './companies.js';
import { cleanRecipe, maskUrl } from './sec-learn.js';
import { dataDir } from './config.js';
import { log } from './log.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const SEC_CATEGORY = 'investments';
const OPENING_KEY = 'securities.opening';        // agorot put in before the bank history starts
const OPENING_DATE_KEY = 'securities.openingDate';
const MAX_MOVES = 300;

/** What a row is, by its text and direction. Only a label: the sums go by direction alone. */
export function moveKind(description, amount) {
  const s = String(description || '');
  if (/דיביד/.test(s)) return 'dividend';
  if (/ריבית|קופון/.test(s)) return 'interest';
  if (/(?<![א-ת])מס(?![א-ת])|ניכוי\s*במקור/.test(s)) return 'tax';
  if (/עמל|דמי\s*(?:משמרת|ניהול|טיפול)/.test(s)) return 'fee';
  if (/פדיון/.test(s)) return 'redeem';
  if (/מכיר/.test(s)) return 'sell';
  if (/קני|רכיש/.test(s)) return 'buy';
  return amount < 0 ? 'in' : 'out';
}

/**
 * Yearly rate that makes the dated flows worth nothing today (money-weighted return, XIRR).
 * @param flows [{ date, amount }] agorot; money put in is negative, money back (and the value now) positive
 * @returns {number|null} percent a year, or null when it cannot be worked out
 */
export function yearlyReturn(flows, today) {
  const f = flows.filter((x) => x.amount !== 0);
  if (f.length < 2 || !f.some((x) => x.amount < 0) || !f.some((x) => x.amount > 0)) return null;
  const first = f.reduce((d, x) => (x.date < d ? x.date : d), today);
  if (daysBetween(first, today) < 60) return null;      // too short a time to speak of a yearly rate
  const t = f.map((x) => daysBetween(first, x.date) / 365);
  const npv = (r) => f.reduce((s, x, i) => s + x.amount / (1 + r) ** t[i], 0);
  let lo = -0.99;
  let hi = 10;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 100; i += 1) {
    const mid = (lo + hi) / 2;
    if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid;
  }
  return Math.round(((lo + hi) / 2) * 1000) / 10;
}

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

/**
 * @param db open database
 * @param {string} today YYYY-MM-DD
 */
export function computeSecurities(db, today) {
  const moves = db.prepare(`SELECT t.id, t.date, t.description, t.amount FROM transactions t JOIN accounts a ON a.id = t.account_id
    WHERE t.category = ? AND t.excluded = 0 AND a.type = 'bank' AND t.status <> 'pending' AND t.date <= ?
    ORDER BY t.date ASC, t.id ASC`).all(SEC_CATEGORY, today);
  const holdings = db.prepare(`SELECT h.security_id, h.name, h.quantity, h.price, h.value, h.cost, h.profit, h.return_pct, h.currency, h.as_of
    FROM sec_holdings h ORDER BY h.value DESC, h.name ASC`).all();
  const snapshots = db.prepare(`SELECT date, SUM(value) AS value FROM sec_snapshots GROUP BY date ORDER BY date ASC`).all();
  const historyFrom = db.prepare("SELECT MIN(t.date) AS d FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.type = 'bank'").get()?.d || null;

  const opening = Math.max(0, Number(getSetting(db, OPENING_KEY, '0')) || 0);
  let deposited = 0;
  let withdrawn = 0;
  const byYear = new Map();
  for (const m of moves) {
    const y = byYear.get(m.date.slice(0, 4)) || { deposited: 0, withdrawn: 0 };
    if (m.amount < 0) { deposited -= m.amount; y.deposited -= m.amount; } else { withdrawn += m.amount; y.withdrawn += m.amount; }
    byYear.set(m.date.slice(0, 4), y);
  }
  const putIn = deposited + opening;

  const hasHoldings = holdings.length > 0;
  const value = holdings.reduce((s, h) => s + h.value, 0);
  const withCost = holdings.filter((h) => h.cost != null && h.cost > 0);
  const cost = withCost.reduce((s, h) => s + h.cost, 0);
  const paperProfit = withCost.reduce((s, h) => s + (h.value - h.cost), 0);
  const asOf = hasHoldings ? holdings.reduce((d, h) => (h.as_of > d ? h.as_of : d), '') : null;

  // The whole picture needs both sides: the value now, and what was put in.
  const profit = hasHoldings && putIn > 0 ? value + withdrawn - putIn : null;
  const openingDate = getSetting(db, OPENING_DATE_KEY, '') || historyFrom || (moves[0]?.date ?? today);
  const flows = [
    ...(opening > 0 ? [{ date: openingDate, amount: -opening }] : []),
    ...moves.map((m) => ({ date: m.date, amount: m.amount })),
    ...(hasHoldings ? [{ date: today, amount: value }] : []),
  ];

  return {
    today,
    hasHoldings, hasMoves: moves.length > 0,
    asOf: asOf ? asOf.slice(0, 10) : null,
    value: hasHoldings ? toILS(value) : null,
    deposited: toILS(deposited), withdrawn: toILS(withdrawn), net: toILS(putIn - withdrawn),
    opening: toILS(opening), putIn: toILS(putIn),
    movesFrom: moves[0]?.date || null, historyFrom,
    profit: profit == null ? null : toILS(profit),
    returnPct: profit == null ? null : pct(profit, putIn),
    yearlyPct: hasHoldings && putIn > 0 ? yearlyReturn(flows, today) : null,
    // The papers by themselves, at the bank's own cost: what is held now against what it cost.
    paper: withCost.length ? {
      cost: toILS(cost), profit: toILS(paperProfit), returnPct: pct(paperProfit, cost),
      complete: withCost.length === holdings.length,
    } : null,
    holdings: holdings.map((h) => {
      const p = h.cost != null && h.cost > 0 ? h.value - h.cost : h.profit;
      const r = h.cost != null && h.cost > 0 ? pct(h.value - h.cost, h.cost) : h.return_pct;
      return {
        id: h.security_id, name: h.name, quantity: h.quantity, price: h.price, currency: h.currency,
        value: toILS(h.value), cost: h.cost == null ? null : toILS(h.cost),
        profit: p == null ? null : toILS(p), returnPct: r == null ? null : Math.round(r * 10) / 10,
        share: value > 0 ? Math.round((h.value / value) * 1000) / 10 : null,
      };
    }),
    byYear: [...byYear.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .map(([year, y]) => ({ year, deposited: toILS(y.deposited), withdrawn: toILS(y.withdrawn) })),
    moves: moves.slice(-MAX_MOVES).reverse().map((m) => ({
      id: m.id, date: m.date, description: m.description, amount: toILS(m.amount), kind: moveKind(m.description, m.amount),
    })),
    movesTotal: moves.length,
    snapshots: snapshots.map((s) => ({ date: s.date, value: toILS(s.value) })),
  };
}

/** What was put into securities before the bank history starts (the user's own figure, in shekels). */
export function setOpening(db, ils) {
  const n = Number(ils);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) throw Object.assign(new Error('סכום לא תקין.'), { status: 400 });
  setSetting(db, OPENING_KEY, String(toAgorot(n)));
}

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);

/**
 * Replace the holdings of one connection with what the bank lists now, and keep the day's value for
 * the history. An empty list is a real answer only when `confirmedEmpty`; otherwise it is treated as
 * "nothing read" and the previous holdings stay.
 * @param holdings [{ id, name, quantity, price, value (ILS), cost (ILS)|null, profit (ILS)|null, returnPct|null, currency }]
 * @returns {number} how many papers were stored
 */
export function storeHoldings(db, connectionId, holdings, { now, today, confirmedEmpty = false } = {}) {
  const rows = [];
  const seen = new Set();
  for (const h of Array.isArray(holdings) ? holdings.slice(0, 500) : []) {
    const value = num(h?.value);
    const name = clean(h?.name, 120);
    if (value == null || value < 0 || value > 1e10 || !name) continue;
    let id = clean(h?.id, 40) || name;
    while (seen.has(id)) id = `${id}*`;
    seen.add(id);
    const cost = num(h?.cost);
    const profit = num(h?.profit);
    rows.push({
      id, name, quantity: num(h?.quantity), price: num(h?.price), value: toAgorot(value),
      cost: cost != null && cost > 0 && cost < 1e10 ? toAgorot(cost) : null,
      profit: profit != null && Math.abs(profit) < 1e10 ? toAgorot(profit) : null,
      returnPct: num(h?.returnPct) != null && Math.abs(num(h.returnPct)) < 1e5 ? num(h.returnPct) : null,
      currency: /^[A-Z]{3}$/.test(String(h?.currency || '')) ? h.currency : 'ILS',
    });
  }
  if (!rows.length && !confirmedEmpty) return 0;
  tx(db, () => {
    db.prepare('DELETE FROM sec_holdings WHERE connection_id = ?').run(connectionId);
    const ins = db.prepare(`INSERT INTO sec_holdings (connection_id, security_id, name, quantity, price, value, cost, profit, return_pct, currency, as_of)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const r of rows) ins.run(connectionId, r.id, r.name, r.quantity, r.price, r.value, r.cost, r.profit, r.returnPct, r.currency, now);
    const total = rows.reduce((s, r) => s + r.value, 0);
    const costs = rows.filter((r) => r.cost != null);
    db.prepare(`INSERT INTO sec_snapshots (connection_id, date, value, cost) VALUES (?, ?, ?, ?)
      ON CONFLICT(connection_id, date) DO UPDATE SET value = excluded.value, cost = excluded.cost`)
      .run(connectionId, today, total, costs.length === rows.length ? costs.reduce((s, r) => s + r.cost, 0) : null);
  });
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
// Learning the bank's portfolio screen (sec-learn.js reads; this keeps what was learned)

const recipesKey = (id) => `securities.recipes:${id}`;
const readKey = (id) => `securities.read:${id}`;     // { at, ok, error?, count? } of the last automatic read
let preview = null;   // found in a learning run, in memory until the user confirms: { connectionId, recipes, holdings, at, source }
let miss = null;      // the last learning run that found nothing: { connectionId, at, answers, file }

/** The confirmed recipes of a connection (none until its portfolio screen was learned). */
export function recipesOf(db, connectionId) {
  const r = getSetting(db, recipesKey(connectionId), null);
  return Array.isArray(r) ? r.map(cleanRecipe).filter(Boolean) : [];
}

/**
 * What a sync brought about the portfolio. Returns a short line for the sync message, or null.
 * learn: the list waits in memory for the user's yes (nothing is stored); read: the holdings are stored.
 */
export function takeSecuritiesResult(db, conn, sec, { mode, now, today }) {
  if (mode === 'learn') {
    // Every learning run leaves the outline of what the site showed and sent: the headers of the
    // tables and the names of the fields, never an amount, a number or a paper's name. It stays on
    // this computer; with it the reading can be fitted to a bank Finora has not met.
    const recipes = sec?.found ? (sec.recipes || []).map(cleanRecipe).filter(Boolean) : [];
    const fromScreen = sec?.source === 'screen';
    const found = Boolean(sec?.found && Array.isArray(sec.holdings) && sec.holdings.length && (recipes.length || fromScreen));
    let file = null;
    try {
      const dir = join(dataDir(), 'support');
      mkdirSync(dir, { recursive: true });
      file = join(dir, 'securities-outline.json');
      writeFileSync(file, JSON.stringify({ at: now, company: conn.company_id, found, source: sec?.source || null, lists: recipes.length,
        papers: found ? sec.holdings.length : 0, onScreen: sec?.onScreen ?? null, checked: sec?.checked ?? null,
        fields: recipes.map((r) => ({ url: maskUrl(r.url), path: r.path, map: r.map })),
        answers: sec?.answers || 0, error: sec?.error || null, outline: sec?.outline || [] }, null, 1));
    } catch (e) { file = null; log.warn(`securities outline not written: ${e?.message}`); }
    if (found) {
      preview = { connectionId: conn.id, recipes, holdings: sec.holdings.slice(0, 500), at: now, source: fromScreen ? 'screen' : 'answers' };
      miss = null;
      log.info(`securities connection=${conn.id} learned source=${preview.source} lists=${recipes.length} papers=${sec.holdings.length} on_screen=${sec.onScreen ?? '-'}`);
      return `זוהו ${sec.holdings.length} ניירות ערך: צריך לאשר אותם בכרטיסיית ניירות הערך`;
    }
    miss = { connectionId: conn.id, at: now, answers: sec?.answers || 0, file };
    log.info(`securities connection=${conn.id} learn found nothing answers=${sec?.answers || 0}`);
    return 'מסך ניירות הערך לא זוהה';
  }
  if (sec?.ok && Array.isArray(sec.holdings)) {
    const count = storeHoldings(db, conn.id, sec.holdings, { now, today, confirmedEmpty: true });
    setSetting(db, readKey(conn.id), { at: now, ok: true, count });
    return null;
  }
  setSetting(db, readKey(conn.id), { at: now, ok: false, error: String(sec?.error || 'NO_ANSWER').slice(0, 60) });
  log.warn(`securities connection=${conn.id} read failed: ${String(sec?.error || 'no answer').slice(0, 120)}`);
  return 'תיק ניירות הערך לא נקרא הפעם';
}

/** For the tab: which bank connections can be learned, which already are, and a list waiting for a yes. */
export function learnStatus(db, { demo = false } = {}) {
  const conns = demo ? [] : db.prepare('SELECT id, company_id, nickname FROM connections ORDER BY id').all()
    .filter((c) => companyMeta(c.company_id).type === 'bank');
  return {
    available: !demo,
    connections: conns.map((c) => ({
      id: c.id, companyId: c.company_id, name: c.nickname || companyMeta(c.company_id).name, companyName: companyMeta(c.company_id).name,
      ready: recipesOf(db, c.id).length > 0, read: getSetting(db, readKey(c.id), null),
    })),
    preview: !demo && preview ? {
      connectionId: preview.connectionId, at: preview.at, count: preview.holdings.length,
      source: preview.source, auto: preview.recipes.length > 0,
      total: preview.holdings.reduce((s, h) => s + (Number(h.value) || 0), 0),
      holdings: preview.holdings.slice(0, 100).map((h) => ({ id: h.id || '', name: h.name, quantity: h.quantity, price: h.price, value: h.value, cost: h.cost })),
    } : null,
    miss: demo ? null : miss,
  };
}

/** The user looked at the list and said it is the portfolio: keep the recipe, store the holdings. */
export function confirmLearn(db, connectionId, { now, today }) {
  if (!preview || preview.connectionId !== connectionId) throw Object.assign(new Error('אין רשימה שמחכה לאישור.'), { status: 409 });
  // Read from the screen with no answer to ask again: the papers are kept as of now, and an older
  // recipe (it was replaced by this reading) goes.
  if (preview.recipes.length) setSetting(db, recipesKey(connectionId), preview.recipes);
  else db.prepare('DELETE FROM settings WHERE key = ?').run(recipesKey(connectionId));
  const count = storeHoldings(db, connectionId, preview.holdings, { now, today });
  setSetting(db, readKey(connectionId), { at: now, ok: true, count, ...(preview.recipes.length ? {} : { manual: true }) });
  preview = null;
  return count;
}
export function discardLearn() { preview = null; }

/** Stop reading a connection's portfolio: the recipe and today's papers go, the past values stay. */
export function forgetLearn(db, connectionId) {
  tx(db, () => {
    db.prepare('DELETE FROM settings WHERE key IN (?, ?)').run(recipesKey(connectionId), readKey(connectionId));
    db.prepare('DELETE FROM sec_holdings WHERE connection_id = ?').run(connectionId);
  });
}
