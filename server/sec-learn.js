// Reading the securities portfolio from the bank's own site.
//
// The scraper library reads accounts and transactions only. The portfolio lives on another screen of
// the same site, and its data service is not documented anywhere, so Finora learns it once, from the
// user's own session:
//   learn - a visible sync. After the usual login and fetch the window stays open, the user opens
//           the portfolio screen, and Finora listens to the data the site loads (read-only: nothing
//           is clicked, typed or sent by Finora). When one of the answers holds a list that looks
//           like holdings, the window closes and the list is shown for the user to confirm.
//   read  - every later sync asks the site for that same answer again, inside the logged-in page,
//           and reads the list with the recipe that was confirmed.
// A failure here never fails the sync: transactions and balances are stored as always.
//
// The first half of this file is pure (no browser) and unit-tested: finding the list, the recipe,
// reading with it, and the masked outline kept for support.
import { scrub } from './errors.js';

const MAX_ROWS = 500;
const MAX_CAPTURES = 250;
const MAX_BODY = 2_000_000;
export const LEARN_WAIT_MS = 5 * 60 * 1000;

// ---------------------------------------------------------------------------------------------
// Finding the holdings inside an answer

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const toNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || !/^\s*-?[\d,]+(?:\.\d+)?\s*%?\s*$/.test(v)) return null;
  const n = Number(v.replace(/[,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const get = (o, path) => path.split('.').reduce((x, k) => (isObj(x) ? x[k] : undefined), o);

/** Primitive fields of a row, one level of nesting flattened ("price.value"). */
function fieldsOf(row) {
  const out = new Map();
  for (const [k, v] of Object.entries(row)) {
    if (isObj(v)) { for (const [k2, v2] of Object.entries(v)) if (!isObj(v2) && !Array.isArray(v2)) out.set(`${k}.${k2}`, v2); }
    else if (!Array.isArray(v)) out.set(k, v);
  }
  return out;
}

// What a field is, by its name. English as banks write their data keys, and Hebrew just in case.
const NAME_HINTS = {
  name: /name|title|desc|שם|תיאור/i,
  id: /isin|symbol|ticker|(?:security|paper|stock|fund|bond|asset|instrument).{0,12}(?:id|num|no|code)|(?:id|num|no|code).{0,6}(?:security|paper)|מספר/i,
  quantity: /quantity|qty|units|nominal|holding(?:s)?(?:amount|qty|quantity)?$|amountheld|par(?:value)?$|balance$|כמות|יחידות/i,
  price: /price|rate|quote|gate|שער/i,
  value: /value|worth|שווי/i,
  cost: /cost|purchase|buy|invest|acquisition|עלות|קני/i,
  profit: /profit|gain|loss|pnl|earn|רווח|הפסד/i,
  returnPct: /perc|pct|yield|return|change|תשואה|אחוז/i,
  currency: /curr|מטבע/i,
};
const NOT_VALUE = /price|rate|quote|cost|purchase|buy|profit|gain|loss|perc|pct|yield|change|date|time|id$|code|num/i;

/** Columns of an array of objects: name -> values, with what kind of thing each holds. */
function columnsOf(rows) {
  const cols = new Map();
  rows.forEach((r, i) => { for (const [k, v] of fieldsOf(r)) { if (!cols.has(k)) cols.set(k, new Array(rows.length).fill(null)); cols.get(k)[i] = v; } });
  const out = [];
  for (const [key, values] of cols) {
    const present = values.filter((v) => v !== null && v !== undefined && v !== '');
    if (present.length < Math.max(1, rows.length * 0.6)) continue;
    const nums = values.map(toNum);
    const numeric = present.every((v) => toNum(v) !== null);
    const texty = present.filter((v) => typeof v === 'string' && /[A-Za-zא-ת]{2,}/.test(v)).length >= present.length * 0.8;
    out.push({ key, last: key.split('.').pop(), values, nums, numeric, texty, distinct: new Set(present.map(String)).size, n: present.length });
  }
  return out;
}

const close = (a, b) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.02);
/** In how many rows `f(row)` holds, as a share of the rows where every operand is known. */
function agree(n, test) {
  let ok = 0; let seen = 0;
  for (let i = 0; i < n; i += 1) { const r = test(i); if (r === null) continue; seen += 1; if (r) ok += 1; }
  return seen >= Math.max(1, n * 0.6) ? ok / seen : 0;
}

/**
 * Try to read an array of objects as a list of holdings.
 * @returns {{ map, score, holdings }|null} map: field paths for name, id, quantity, price, value, cost,
 *   unitCost, profit, returnPct, currency (those found); priceScale: 1 or 100 (a price in agorot)
 */
export function readAsHoldings(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_ROWS || !rows.every(isObj)) return null;
  // The shape is worked out on the first rows (and the widest tables are trimmed): enough to tell,
  // and it keeps the search for "quantity x price = value" small.
  const sample = rows.slice(0, 60);
  const cols = columnsOf(sample);
  const n = sample.length;
  const numeric = cols.filter((c) => c.numeric).slice(0, 30);
  const hint = (c, kind) => NAME_HINTS[kind].test(c.last) || NAME_HINTS[kind].test(c.key);
  const map = {};
  let score = 0;

  // The paper's name: text, different in (nearly) every row.
  const names = cols.filter((c) => c.texty && !c.numeric && c.distinct >= Math.max(1, Math.ceil(n * 0.7)))
    .sort((a, b) => (hint(b, 'name') ? 2 : 0) + (/secur|paper|stock|fund|נייר/i.test(b.key) ? 1 : 0) - ((hint(a, 'name') ? 2 : 0) + (/secur|paper|stock|fund|נייר/i.test(a.key) ? 1 : 0)));
  if (!names.length) return null;
  map.name = names[0].key;
  if (hint(names[0], 'name')) score += 1;

  // Quantity x price = value: the relation that tells a holdings list from any other table.
  let rel = null;
  for (const q of numeric) for (const p of numeric) {
    if (q === p) continue;
    for (const v of numeric) {
      if (v === q || v === p) continue;
      for (const scale of [1, 100]) {
        const a = agree(n, (i) => (q.nums[i] === null || p.nums[i] === null || v.nums[i] === null || v.nums[i] === 0 ? null : close((q.nums[i] * p.nums[i]) / scale, v.nums[i])));
        if (a < 0.8) continue;
        // q and p are interchangeable in the product: names decide, then "a price has decimals"
        const natural = (hint(q, 'quantity') ? 2 : 0) + (hint(p, 'price') ? 2 : 0) - (hint(q, 'price') ? 2 : 0) - (hint(p, 'quantity') ? 2 : 0)
          + (hint(v, 'value') ? 1 : 0);
        const s = a * 4 + natural + (scale === 100 ? 0.1 : 0);
        if (!rel || s > rel.s) rel = { q, p, v, scale, s };
      }
    }
  }
  if (rel) {
    map.quantity = rel.q.key; map.price = rel.p.key; map.value = rel.v.key; map.priceScale = rel.scale;
    score += 4;
  } else {
    // No such relation in the data (a list without prices): go by the names alone.
    const pick = (kind, not = null) => numeric.filter((c) => hint(c, kind) && !(not && not.test(c.last)) && !Object.values(map).includes(c.key))
      .sort((a, b) => a.key.length - b.key.length)[0];
    const v = pick('value', NOT_VALUE);
    if (!v) return null;
    map.value = v.key; score += 1;
    const q = pick('quantity'); if (q) { map.quantity = q.key; score += 1; }
    const p = pick('price'); if (p) { map.price = p.key; map.priceScale = 1; score += 0.5; }
  }
  const used = () => new Set(Object.values(map));
  const val = cols.find((c) => c.key === map.value);
  const qty = cols.find((c) => c.key === map.quantity);
  const free = () => numeric.filter((c) => !used().has(c.key));

  // What it cost. A column named like a cost is a total (near the value) or a price per unit (near
  // the price): whichever it is closer to. Without such a name: two columns where value - a = b.
  const prc = cols.find((c) => c.key === map.price);
  const scale = map.priceScale || 1;
  const far = (a, b) => {   // the typical distance between two columns, in orders of magnitude
    const d = [];
    for (let i = 0; i < n; i += 1) if (a.nums[i] > 0 && b.nums[i] > 0) d.push(Math.abs(Math.log10(a.nums[i] / b.nums[i])));
    return d.length >= Math.max(1, n * 0.6) ? d.sort((x, y) => x - y)[d.length >> 1] : Infinity;
  };
  let costOf = null;   // row index -> what the paper cost, or null
  const named = free().filter((x) => hint(x, 'cost')).sort((a, b) => far(a, val) - far(b, val))[0];
  if (named) {
    const asTotal = far(named, val);
    const asUnit = prc && qty ? far(named, prc) : Infinity;
    if (asUnit < asTotal && asUnit < 1) { map.unitCost = named.key; costOf = (i) => (named.nums[i] === null || qty.nums[i] === null ? null : (qty.nums[i] * named.nums[i]) / scale); score += 1; }
    else if (asTotal < 1.3) { map.cost = named.key; costOf = (i) => named.nums[i]; score += 1; }
  }
  if (!costOf) {
    search: for (const c of free()) for (const p of free()) {
      if (c === p) continue;
      if (agree(n, (i) => (c.nums[i] === null || p.nums[i] === null || val.nums[i] === null || p.nums[i] === 0 ? null : c.nums[i] > 0 && close(val.nums[i] - c.nums[i], p.nums[i]))) >= 0.8) {
        map.cost = c.key; map.profit = p.key; costOf = (i) => c.nums[i]; score += 1.5;
        break search;
      }
    }
  }
  if (costOf && !map.profit) {
    const p = free().find((c) => agree(n, (i) => (c.nums[i] === null || costOf(i) === null || val.nums[i] === null ? null : close(val.nums[i] - costOf(i), c.nums[i]))) >= 0.8);
    if (p) { map.profit = p.key; score += 0.5; }
  }
  if (!map.profit) {
    const p = free().find((c) => hint(c, 'profit') && !hint(c, 'returnPct'));
    if (p) { map.profit = p.key; score += 0.5; }
  }
  // The return in percent: the column that equals (value - cost) / cost, else one named like it.
  const small = (c) => c.nums.every((x) => x === null || Math.abs(x) < 10000);
  let pctCol = costOf ? free().find((c) => small(c) && agree(n, (i) => {
    const k = costOf(i);
    return c.nums[i] === null || k === null || k <= 0 || val.nums[i] === null ? null : Math.abs(((val.nums[i] - k) / k) * 100 - c.nums[i]) <= Math.max(0.6, Math.abs(c.nums[i]) * 0.03);
  }) >= 0.8) : null;
  if (!pctCol) pctCol = free().filter((c) => small(c) && hint(c, 'returnPct')).sort((a, b) => (hint(b, 'profit') ? 1 : 0) - (hint(a, 'profit') ? 1 : 0))[0];
  if (pctCol) { map.returnPct = pctCol.key; score += 0.5; }
  const idCol = cols.filter((c) => !used().has(c.key) && c.key !== map.name && c.distinct >= Math.ceil(n * 0.9) && hint(c, 'id'))
    .sort((a, b) => a.key.length - b.key.length)[0];
  if (idCol) { map.id = idCol.key; score += 0.5; }
  const cur = cols.find((c) => !c.numeric && hint(c, 'currency') && c.values.every((v) => v == null || /^[A-Za-z]{3}$/.test(String(v))));
  if (cur) map.currency = cur.key;
  if (/secur|paper|stock|fund|holding|portfolio|invest|bond|נייר/i.test([...cols.map((c) => c.key)].join(' '))) score += 1;

  const holdings = rowsToHoldings(rows, map);
  if (!holdings.length) return null;
  return { map, score, holdings };
}

/** Rows -> holdings with a confirmed map (values in shekels as the bank gives them). */
export function rowsToHoldings(rows, map) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows.slice(0, MAX_ROWS) : []) {
    if (!isObj(r)) continue;
    const name = String(get(r, map.name) ?? '').trim();
    const value = toNum(get(r, map.value));
    if (!name || value === null) continue;
    const quantity = map.quantity ? toNum(get(r, map.quantity)) : null;
    let cost = map.cost ? toNum(get(r, map.cost)) : null;
    if (cost === null && map.unitCost && quantity !== null) {
      const u = toNum(get(r, map.unitCost));
      if (u !== null) cost = (quantity * u) / (map.priceScale || 1);
    }
    out.push({
      id: map.id ? String(get(r, map.id) ?? '').trim() : '', name, quantity,
      price: map.price ? toNum(get(r, map.price)) : null, value,
      cost: cost !== null && cost > 0 ? cost : null,
      profit: map.profit ? toNum(get(r, map.profit)) : null,
      returnPct: map.returnPct ? toNum(get(r, map.returnPct)) : null,
      currency: map.currency ? String(get(r, map.currency) || '').toUpperCase() : 'ILS',
    });
  }
  return out;
}

/** Every array of objects inside a JSON value, with the path that leads to it. */
function arraysIn(json, path = [], out = [], depth = 0) {
  if (depth > 6 || out.length > 400) return out;
  if (Array.isArray(json)) {
    if (json.length && json.every(isObj)) out.push({ path, rows: json });
    json.slice(0, 20).forEach((v, i) => { if (isObj(v) || Array.isArray(v)) arraysIn(v, [...path, i], out, depth + 1); });
  } else if (isObj(json)) {
    for (const [k, v] of Object.entries(json)) if (isObj(v) || Array.isArray(v)) arraysIn(v, [...path, k], out, depth + 1);
  }
  return out;
}
const at = (json, path) => path.reduce((x, k) => (x == null ? undefined : x[k]), json);

/** Minimum for "this is a list of holdings": in practice the q x p = v relation and one more sign.
 * The user sees the list and confirms it before anything is kept. */
const GOOD = 4.5;

/** The holdings lists inside one captured answer: [{ score, holdings, recipe }]. */
export function candidatesIn(c, today) {
  const out = [];
  for (const a of arraysIn(c.json)) {
    if (a.path.some((k) => typeof k === 'number')) continue;   // a list inside one row of another list: not reachable by a fixed path
    const r = readAsHoldings(a.rows);
    if (!r) continue;
    const score = r.score + Math.min(1, a.rows.length / 10) + (/secur|portfolio|capital|invest|holding|paper/i.test(c.url) ? 1 : 0);
    if (score >= GOOD) out.push({ score, holdings: r.holdings, recipe: { ...templateOf(c, today), path: a.path, map: r.map } });
  }
  return out;
}

/**
 * The portfolio among the answers captured while the user had it open. A bank may send it in parts
 * (shares in one list, funds in another): every good list is kept, and a list whose papers are all
 * inside a bigger one (a summary beside the detail) is dropped.
 * @param candidates what candidatesIn() found, over all the answers
 * @returns {{ recipes, holdings, score }|null}
 */
export function pickPortfolio(candidates) {
  const sorted = [...candidates].sort((a, b) => b.holdings.length - a.holdings.length || b.score - a.score);
  const kept = [];
  for (const c of sorted) {
    const names = new Set(c.holdings.map((h) => h.name));
    if (kept.some((k) => [...names].every((x) => k.names.has(x)))) continue;
    kept.push({ ...c, names });
    if (kept.length === 6) break;
  }
  if (!kept.length) return null;
  return { recipes: kept.map((k) => k.recipe), holdings: kept.flatMap((k) => k.holdings), score: Math.max(...kept.map((k) => k.score)) };
}

/** @param captures [{ url, method, body, xsrf, json }] */
export function findHoldings(captures, today) {
  return pickPortfolio(captures.flatMap((c) => candidatesIn(c, today)));
}

/** Read an answer with a confirmed recipe. null = the answer no longer has that shape. */
export function readWithRecipe(json, recipe) {
  const rows = at(json, recipe.path || []);
  if (!Array.isArray(rows)) return null;
  if (!rows.length) return [];
  if (!rows.every(isObj)) return null;
  const out = rowsToHoldings(rows, recipe.map || {});
  return out.length ? out : null;
}

// ---- the request to repeat: today's date and "now" inside the address become placeholders ------
const dateForms = (d) => {
  const [y, m, day] = d.split('-');
  return [[`${y}${m}${day}`, '{ymd}'], [`${y}-${m}-${day}`, '{y-m-d}'], [`${day}/${m}/${y}`, '{d/m/y}'], [`${day}.${m}.${y}`, '{d.m.y}'], [`${day}${m}${y}`, '{dmy}']];
};
function templateOf(c, today) {
  let url = String(c.url);
  for (const [text, token] of dateForms(today)) url = url.split(text).join(token).split(encodeURIComponent(text)).join(token);
  url = url.replace(/([?&][^=&]{1,30}=)1[6-9]\d{11}(?=&|$)/g, '$1{now}');   // a cache-buster in milliseconds
  return { url, method: c.method === 'POST' ? 'POST' : 'GET', body: c.method === 'POST' && typeof c.body === 'string' && c.body.length < 4000 ? c.body : null, xsrf: !!c.xsrf };
}
export function fillTemplate(url, today, now = Date.now()) {
  let out = String(url).split('{now}').join(String(now));
  for (const [text, token] of dateForms(today)) out = out.split(token).join(token === '{d/m/y}' ? encodeURIComponent(text) : text);
  return out;
}

/** A recipe as stored: only the known keys, sizes bounded, same site as the bank's page. */
export function cleanRecipe(r) {
  if (!isObj(r) || typeof r.url !== 'string' || !/^https:\/\//.test(r.url) || r.url.length > 2000) return null;
  if (!Array.isArray(r.path) || r.path.length > 8 || !r.path.every((k) => typeof k === 'string' && k.length < 80)) return null;
  if (!isObj(r.map) || typeof r.map.name !== 'string' || typeof r.map.value !== 'string') return null;
  const map = {};
  for (const k of ['name', 'id', 'quantity', 'price', 'value', 'cost', 'unitCost', 'profit', 'returnPct', 'currency']) {
    if (typeof r.map[k] === 'string' && r.map[k].length < 120) map[k] = r.map[k];
  }
  if (r.map.priceScale === 100) map.priceScale = 100;
  return { url: r.url, method: r.method === 'POST' ? 'POST' : 'GET', body: typeof r.body === 'string' ? r.body.slice(0, 4000) : null, xsrf: r.xsrf === true, path: r.path, map };
}

// ---- the outline kept when nothing was recognised: names of fields, never their values -----------
/** The shape of a JSON value: keys and kinds only. Digits and letters of every value are replaced. */
export function outline(v, depth = 0) {
  if (depth > 6) return '…';
  if (Array.isArray(v)) return v.length ? [outline(v[0], depth + 1), `x${v.length}`] : [];
  if (isObj(v)) return Object.fromEntries(Object.entries(v).slice(0, 80).map(([k, x]) => [k, outline(x, depth + 1)]));
  if (typeof v === 'number') return Number.isInteger(v) ? 'int' : 'dec';
  if (typeof v === 'string') return toNum(v) !== null ? 'num-text' : /[א-ת]/.test(v) ? 'text-he' : v ? 'text' : 'empty';
  return v === null ? 'null' : typeof v;
}
/** An address without what could identify anyone: digits become 9, long tokens are cut. */
export const maskUrl = (u) => String(u).replace(/\d/g, '9').replace(/([A-Za-z0-9_-]{24})[A-Za-z0-9_-]+/g, '$1…').slice(0, 300);

/** What is written for support when the portfolio was not recognised (no values, no numbers, no names). */
export function supportOutline(captures) {
  return captures.slice(-60).map((c) => ({ url: maskUrl(c.url), method: c.method, shape: outline(c.json) }));
}

// ---------------------------------------------------------------------------------------------
// Inside the bank's page (puppeteer)

const sameSite = (url, base) => {
  try {
    const h = new URL(url).hostname;
    const b = new URL(base).hostname.split('.').slice(-3).join('.');
    return h === b || h.endsWith(`.${b}`) || h.split('.').slice(-3).join('.') === b;
  } catch { return false; }
};

/** Listen to the JSON answers the site loads, on this page and on any tab it opens. */
function listen(page, captures, onCapture) {
  const base = page.url();
  const seen = new WeakSet();
  const handler = async (resp) => {
    try {
      const req = resp.request();
      if (!['xhr', 'fetch'].includes(req.resourceType())) return;
      if (!/json/i.test(resp.headers()['content-type'] || '') || !sameSite(resp.url(), base)) return;
      const text = await resp.text();
      if (!text || text.length > MAX_BODY) return;
      const json = JSON.parse(text);
      if (!isObj(json) && !Array.isArray(json)) return;
      const headers = req.headers();
      captures.push({ url: resp.url(), method: req.method(), body: req.postData() || null, xsrf: Object.keys(headers).some((k) => /xsrf/i.test(k)), json });
      if (captures.length > MAX_CAPTURES) captures.shift();
      onCapture();
    } catch { /* an answer that is not JSON after all, or a page that closed */ }
  };
  const watch = (p) => { if (p && !seen.has(p)) { seen.add(p); p.on('response', handler); } };
  watch(page);
  const onTarget = async (t) => { try { watch(await t.page()); } catch { /* not a page */ } };
  const ctx = page.browserContext();
  ctx.on('targetcreated', onTarget);
  return () => { ctx.off('targetcreated', onTarget); };
}

/**
 * Learn: keep every answer the site sends while the user moves around it, until they close the bank
 * window (or `waitMs` passes). It used to end a few seconds after the first list that looked like
 * holdings: a bank's home page can show one, and the window closed before the user could reach the
 * portfolio screen.
 */
async function learn(page, { today, waitMs, signal }) {
  const captures = [];
  const candidates = [];
  let done;
  const finished = new Promise((r) => { done = r; });
  const check = () => {
    const fresh = candidatesIn(captures[captures.length - 1], today);   // each answer is looked at once
    if (fresh.length) candidates.push(...fresh);
  };
  const stop = listen(page, captures, check);
  const timer = setTimeout(done, waitMs);
  const onClose = () => done();
  page.once('close', onClose);
  page.browser().once('disconnected', onClose);
  signal?.addEventListener('abort', onClose, { once: true });
  await finished;
  clearTimeout(timer); stop();
  const found = pickPortfolio(candidates);
  if (found) return { mode: 'learn', found: true, recipes: found.recipes, holdings: found.holdings };
  return { mode: 'learn', found: false, answers: captures.length, outline: supportOutline(captures) };
}

/** Read: ask the site for the learned answers again, from inside the logged-in page. All of them or nothing. */
async function read(page, recipes, today) {
  const holdings = [];
  for (const recipe of recipes) {
    const part = await readOne(page, recipe, today);
    if (!part.ok) return part;
    holdings.push(...part.holdings);
  }
  return { mode: 'read', ok: true, holdings };
}
async function readOne(page, recipe, today) {
  const url = fillTemplate(recipe.url, today);
  if (!sameSite(url, page.url())) return { mode: 'read', ok: false, error: 'OTHER_SITE' };
  const res = await page.evaluate(async (req) => {
    const headers = { accept: 'application/json, text/plain, */*' };
    if (req.method === 'POST') headers['content-type'] = 'application/json;charset=UTF-8';
    if (req.xsrf) {
      const m = /(?:^|;\s*)XSRF-TOKEN=([^;]+)/i.exec(document.cookie);
      if (m) headers['X-XSRF-TOKEN'] = decodeURIComponent(m[1]);
    }
    try {
      const r = await fetch(req.url, { method: req.method, credentials: 'include', headers, body: req.method === 'POST' ? req.body : undefined });
      return { status: r.status, text: (await r.text()).slice(0, 2000000) };
    } catch (e) { return { status: 0, text: '', error: String(e && e.message) }; }
  }, { url, method: recipe.method, body: recipe.body, xsrf: recipe.xsrf });
  if (res.status !== 200) return { mode: 'read', ok: false, error: `HTTP_${res.status}` };
  let json;
  try { json = JSON.parse(res.text); } catch { return { mode: 'read', ok: false, error: 'NOT_JSON' }; }
  const holdings = readWithRecipe(json, recipe);
  if (holdings === null) return { mode: 'read', ok: false, error: 'SHAPE_CHANGED' };
  return { mode: 'read', ok: true, holdings };
}

/**
 * Hook a scraper so the portfolio is learned or read right after its own fetch, while the session
 * is still open. The scrape's result is never changed by this; what was found is left in `out.value`.
 * @param job.securities { mode: 'learn' } | { mode: 'read', recipes }
 */
export function attachSecurities(scraper, job, out) {
  const spec = job.securities;
  const orig = scraper?.fetchData;
  if (!spec || typeof orig !== 'function') return;
  scraper.fetchData = async function fetchDataThenSecurities(...args) {
    const res = await orig.apply(this, args);
    if (res && res.success === false) return res;
    try {
      const page = this.page;
      if (!page) throw new Error('no page');
      if (spec.mode === 'learn') job.onProgress?.('SECURITIES_LEARN');
      out.value = spec.mode === 'learn'
        ? await learn(page, { today: job.today, waitMs: Math.min(LEARN_WAIT_MS, job.learnWaitMs || LEARN_WAIT_MS), signal: job.signal })
        : await read(page, (spec.recipes || []).map(cleanRecipe).filter(Boolean).slice(0, 6), job.today);
    } catch (e) {
      out.value = { mode: spec.mode, ok: false, found: false, error: scrub(e?.message || String(e)) };
    }
    return res;
  };
}
