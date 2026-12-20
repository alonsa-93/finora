// Reading the portfolio the way the bank shows it on the screen.
//
// Every bank sends its data in its own shape, but all of them show the user the same table: a row
// per paper, under headers a person can read ("שם נייר", "כמות", "שער", "שווי"). So the learning
// run (sec-learn.js) looks at the tables on the screen while the user has the bank window open, and
// recognises the portfolio by those headers. What the user confirms is then exactly what they saw.
//
//   readScreenTables - runs inside the bank's page. Reads the tables (HTML tables, ARIA grids, and
//                      as a last resort text laid out as a table); changes nothing.
//   screenHoldings   - pure: is this table a portfolio, and which papers does it hold.

/**
 * Runs inside the page (self-contained: it is sent there as text, so no outer names).
 * @returns {{ where: string, tables: Array<{ kind: 'table'|'grid'|'layout', headers: string[], rows: string[][] }> }}
 */
export function readScreenTables() {
  const MAX_TABLES = 12; const MAX_ROWS = 300; const MAX_COLS = 40;
  const out = [];
  const vis = (el) => { try { return el.getClientRects().length > 0; } catch { return false; } };
  const text = (el) => String(el.innerText || el.textContent || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 200);
  const push = (kind, headers, rows) => {
    if (out.length >= MAX_TABLES || headers.length < 2 || !rows.length) return;
    out.push({ kind, headers: headers.slice(0, MAX_COLS), rows: rows.slice(0, MAX_ROWS).map((r) => r.slice(0, MAX_COLS)) });
  };

  // 1. HTML tables
  for (const t of document.querySelectorAll('table')) {
    if (!vis(t)) continue;
    const trs = [...t.querySelectorAll('tr')].filter((tr) => tr.closest('table') === t && vis(tr));
    const head = trs.find((tr) => tr.querySelector('th')) || trs[0];
    if (!head) continue;
    push('table', [...head.children].map(text), trs.filter((tr) => tr !== head && tr.querySelector('td')).map((tr) => [...tr.children].map(text)));
  }

  // 2. Grids built from other elements (role="grid" / "row" / "gridcell"). A grid may keep a pinned
  //    column in a container of its own: the cells of one row are joined by the row's index, and a
  //    cell belongs to the header with the same column id.
  const GRID = '[role="grid"],[role="treegrid"],[role="table"]';
  let roots = [...document.querySelectorAll(GRID)].filter((r) => r.tagName !== 'TABLE' && vis(r) && !(r.parentElement && r.parentElement.closest(GRID)));
  if (!roots.length && document.querySelector('[role="columnheader"]')) roots = [document.body];
  const colKey = (el, i) => el.getAttribute('col-id') || el.getAttribute('aria-colindex') || el.getAttribute('data-field') || el.getAttribute('data-colindex') || `#${i}`;
  for (const root of roots) {
    const heads = [...root.querySelectorAll('[role="columnheader"]')].filter(vis);
    if (heads.length < 2) continue;
    const cols = []; const title = new Map();
    heads.forEach((el, i) => { const k = colKey(el, i); if (!title.has(k)) { title.set(k, text(el)); cols.push(k); } });
    const rows = new Map();
    [...root.querySelectorAll('[role="row"]')].forEach((rowEl, ri) => {
      const cells = [...rowEl.querySelectorAll('[role="gridcell"],[role="cell"]')].filter((c) => c.closest('[role="row"]') === rowEl);
      if (!cells.length || !vis(rowEl)) return;
      const rk = rowEl.getAttribute('row-index') || rowEl.getAttribute('aria-rowindex') || rowEl.getAttribute('row-id') || rowEl.getAttribute('data-rowindex') || `#${ri}`;
      if (!rows.has(rk)) rows.set(rk, new Map());
      cells.forEach((c, ci) => rows.get(rk).set(colKey(c, ci), text(c)));
    });
    push('grid', cols.map((k) => title.get(k)), [...rows.values()].map((r) => cols.map((k) => r.get(k) || '')));
  }

  // 3. Last resort, when nothing above looks like a list of papers: text that is only laid out as
  //    a table. The header line is found by its words, columns by where the headers stand, rows by
  //    the lines of numbers under them.
  const WORDS = /שווי|כמות|שער|נייר|quantity|value|price/i;
  if (!out.some((t) => /שווי|כמות|value|quantity/i.test(t.headers.join(' ')))) {
    try {
      const leaves = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let node = walker.nextNode();
      while (node && leaves.length < 6000) {
        const s = node.nodeValue.replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
        const el = node.parentElement;
        if (s && el && !/^(SCRIPT|STYLE|NOSCRIPT|OPTION|TEXTAREA)$/.test(el.tagName)) {
          range.selectNodeContents(node);
          const r = range.getBoundingClientRect();
          if (r.width && r.height) leaves.push({ s: s.slice(0, 120), x1: r.left, x2: r.right, y1: r.top, y2: r.bottom, yc: (r.top + r.bottom) / 2 });
        }
        node = walker.nextNode();
      }
      const cand = leaves.filter((l) => l.s.length <= 30 && WORDS.test(l.s));
      let band = null;
      for (const c of cand) {
        const g = cand.filter((o) => o.y1 >= c.y1 - 4 && o.y1 <= c.y1 + 60);
        if (g.length >= 3 && (!band || g.length > band.n)) band = { n: g.length, y1: Math.min(...g.map((o) => o.y1)), y2: Math.max(...g.map((o) => o.y2)) };
      }
      if (band) {
        const inBand = leaves.filter((l) => l.yc >= band.y1 - 2 && l.yc <= band.y2 + 2 && l.s.length <= 40).sort((a, b) => a.x1 - b.x1);
        const cols = [];
        for (const l of inBand) {
          const last = cols[cols.length - 1];
          if (last && l.x1 <= last.x2 + 4) { last.x2 = Math.max(last.x2, l.x2); last.parts.push(l); } else cols.push({ x1: l.x1, x2: l.x2, parts: [l] });
        }
        const left = Math.min(...cols.map((c) => c.x1)) - 30; const right = Math.max(...cols.map((c) => c.x2)) + 30;
        const body = leaves.filter((l) => l.y1 >= band.y2 - 1 && l.x2 >= left && l.x1 <= right);
        const colOf = (l) => {
          let best = -1; let bestScore = -Infinity;
          cols.forEach((c, i) => {
            const overlap = Math.min(c.x2, l.x2) - Math.max(c.x1, l.x1);
            const score = overlap > 0 ? 1000 + overlap : -Math.abs((c.x1 + c.x2) / 2 - (l.x1 + l.x2) / 2);
            if (score > bestScore) { bestScore = score; best = i; }
          });
          return best;
        };
        // the lines of the table: where a column of numbers has its cells
        const isNum = (s) => /^[\s()\-\u2212]*[\d,]+(?:\.\d+)?[\s()\-\u2212%₪$€]*$/.test(s);
        const perCol = cols.map(() => []);
        for (const l of body) if (isNum(l.s)) perCol[colOf(l)].push(l.yc);
        const centers = perCol.sort((a, b) => b.length - a.length)[0].sort((a, b) => a - b);
        if (centers.length) {
          const gaps = centers.slice(1).map((y, i) => y - centers[i]).sort((a, b) => a - b);
          const step = gaps.length ? gaps[gaps.length >> 1] : 44;
          const lines = [centers[0]];
          for (const y of centers.slice(1)) { if (y - lines[lines.length - 1] > step * 2.5) break; if (y - lines[lines.length - 1] > step * 0.5) lines.push(y); }
          const rows = lines.map(() => cols.map(() => []));
          for (const l of body) {
            let ri = -1; let d = step * 0.6;
            lines.forEach((y, i) => { if (Math.abs(l.yc - y) < d) { d = Math.abs(l.yc - y); ri = i; } });
            if (ri >= 0) rows[ri][colOf(l)].push(l);
          }
          push('layout', cols.map((c) => c.parts.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1).map((p) => p.s).join(' ')),
            rows.map((r) => r.map((cell) => cell.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1).map((p) => p.s).join('\n'))));
        }
      }
    } catch { /* a page that cannot be measured: nothing from this step */ }
  }
  return { where: `${location.hostname}${location.pathname}`.slice(0, 200), tables: out };
}

// ---------------------------------------------------------------------------------------------
// Pure: which table is the portfolio

const norm = (s) => String(s ?? '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim();
const SIGNS = /[₪$€£]|ש"ח|ש״ח|\bnis\b|\bils\b|\busd\b/gi;

/** A number as a bank writes it in a cell: "41,000.00 ₪", "-1,204.5", "1,204.5-", "(1,204.5)". */
export function cellNumber(s) {
  for (const line of String(s ?? '').split('\n')) {
    const t = norm(line).replace(SIGNS, '').replace(/%/g, '').replace(/\u2212/g, '-').trim();
    const m = /^(\()?\s*(-?)\s*([\d,]+(?:\.\d+)?)\s*(-?)\s*(\))?$/.exec(t);
    if (!m) continue;
    const n = Number(m[3].replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    return m[2] === '-' || m[4] === '-' || (m[1] && m[5]) ? -n : n;
  }
  return null;
}
/** A cell that holds an amount and a percent together ("427.24 ₪ (0.35%)"). */
function amountAndPercent(s) {
  const t = norm(s).replace(SIGNS, '').replace(/\u2212/g, '-');
  let amount = null; let pct = null;
  for (const m of t.matchAll(/(-?)\s*([\d,]+(?:\.\d+)?)\s*(-?)\s*(%?)/g)) {
    const n = Number(m[2].replace(/,/g, '')) * (m[1] === '-' || m[3] === '-' ? -1 : 1);
    if (!Number.isFinite(n)) continue;
    if (m[4]) { if (pct === null) pct = n; } else if (amount === null) amount = n;
  }
  return { amount, pct };
}

// What a column is, by its header. The first kind that fits wins, so the narrow ones come first.
const PASSING = /יומי|daily|היום|today/i;                       // today's move: not about the holding
const FROM_COST = /מ(?:ה)?עלות|from cost/i;                     // "שינוי מעלות": the profit, under another name
const KINDS = [
  ['id', /מס(?:פר)?['׳.]?\s*(?:ה)?נייר|סימול|symbol|isin|ticker/i],
  ['unitCost', /(?:שער|מחיר).*(?:עלות|קני|רכיש|ממוצע)|(?:עלות|קני|רכיש).*(?:שער|מחיר)|average|avg/i],
  ['returnPct', /תשואה|(?:רווח|הפסד).*(?:%|אחוז)|(?:%|אחוז).*(?:רווח|הפסד)|return|yield/i],
  ['profit', /רווח|הפסד|profit|gain|p&?l/i],
  ['cost', /עלות|cost|שווי\s*(?:קני|רכיש)/i],
  ['value', /שווי|value|worth/i],
  ['quantity', /כמות|יחידות|ע\.?\s?נ\.?(?:\s|$)|quantity|units|qty/i],
  ['price', /שער|מחיר|price|rate|quote/i],
  ['name', /שם|נייר|תיאור|name|security|instrument|paper/i],
];
const NOT_HOLDINGS = /סוג\s*פעולה|תאריך|date|action|אסמכתא/i;     // a list of trades or of orders
const SHEKEL = /₪|ש"ח|ש״ח|שקל|nis|ils/i;
const FOREIGN = /מטבע\s*הנייר|מט"ח|מט״ח|foreign|original/i;

export function columnKind(header) {
  const h = norm(header);
  if (!h) return null;
  if (FROM_COST.test(h)) return 'profit';
  if (PASSING.test(h) || /שינוי|change/i.test(h)) return null;
  for (const [kind, re] of KINDS) if (re.test(h)) return kind;
  return null;
}

const close = (a, b) => Math.abs(a - b) <= Math.max(0.02, Math.abs(b) * 0.02);

/**
 * Read one table from the screen as a portfolio.
 * @param table { kind, headers, rows } from readScreenTables()
 * @returns {{ holdings, headers, kind, score, checked }|null} checked: quantity x price = value holds
 */
export function screenHoldings(table) {
  const headers = (table?.headers || []).map(norm);
  if (headers.length < 3 || !Array.isArray(table.rows) || !table.rows.length) return null;
  if (headers.some((h) => NOT_HOLDINGS.test(h))) return null;
  const col = {};
  headers.forEach((h, i) => {
    const kind = columnKind(h);
    if (!kind) return;
    if (kind === 'value' && col.value !== undefined) {
      // two "worth" columns: the one in shekels, not the one in the paper's own currency
      const rank = (x) => (SHEKEL.test(headers[x]) ? 2 : 0) - (FOREIGN.test(headers[x]) ? 1 : 0);
      if (rank(i) > rank(col.value)) col.value = i;
      return;
    }
    if (col[kind] === undefined) col[kind] = i;
  });
  if (col.name === undefined || col.value === undefined || (col.quantity === undefined && col.price === undefined)) return null;

  const papers = [];
  for (const row of table.rows) {
    const lines = String(row[col.name] ?? '').split('\n').map(norm).filter(Boolean);
    let id = col.id !== undefined ? norm(row[col.id]).replace(/\D/g, '') : '';
    if (!id) id = lines.find((l) => /^\d{5,12}$/.test(l)) || '';
    const name = lines.filter((l) => /[A-Za-zא-ת]{2,}/.test(l)).sort((a, b) => b.length - a.length)[0] || '';
    const value = cellNumber(row[col.value]);
    if (!name || value === null || value < 0 || /^(?:סה"כ|סה״כ|סהכ|סך|total)/i.test(name)) continue;
    const num = (k) => (col[k] === undefined ? null : cellNumber(row[col[k]]));
    const p = col.profit === undefined ? { amount: null, pct: null } : amountAndPercent(row[col.profit]);
    papers.push({ id, name, quantity: num('quantity'), price: num('price'), value, unitCost: num('unitCost'), cost: num('cost'),
      profit: p.amount, returnPct: col.returnPct !== undefined ? cellNumber(row[col.returnPct]) : p.pct });
  }
  if (!papers.length) return null;

  // quantity x price = value: the price is in agorot (x 1/100) or in shekels
  const full = papers.filter((x) => x.quantity !== null && x.price !== null && x.value > 0);
  let scale = null;
  for (const s of [100, 1]) if (full.length && full.filter((x) => close((x.quantity * x.price) / s, x.value)).length >= full.length * 0.6) { scale = s; break; }
  const holdings = papers.map((x) => {
    let cost = x.cost !== null && x.cost > 0 ? x.cost : null;
    if (cost === null && x.unitCost !== null && x.quantity !== null && scale) cost = (x.quantity * x.unitCost) / scale;
    return { id: x.id, name: x.name, quantity: x.quantity, price: x.price, value: x.value, cost: cost && cost > 0 ? cost : null,
      profit: x.profit, returnPct: x.returnPct, currency: 'ILS' };
  });
  const score = 3 + (col.quantity !== undefined && col.price !== undefined ? 1 : 0) + (scale ? 2 : 0)
    + (holdings.some((h) => h.id) ? 0.5 : 0) + (SHEKEL.test(headers[col.value]) ? 0.5 : 0);
  return { holdings, headers, kind: table.kind, score, checked: Boolean(scale), priceScale: scale || 1 };
}

/** For the support file: a header as the screen shows it, unless it could be someone's data. */
export const maskHeader = (h) => { const t = norm(h); return !t ? '' : (/\d/.test(t) || t.length > 40 ? 'x' : t); };
