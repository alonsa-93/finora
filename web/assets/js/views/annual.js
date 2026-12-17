// שנתי: the last 12 complete months against the 12 before them (סיכום השנה), told as one story
// (see yearTab), and what got more or less expensive (מגמות מחירים). Data: /api/annual, /api/annual/insights, /api/price-trends.
import { h, s, icon, mount, avatarOf } from '../dom.js';
import { api } from '../api.js';
import { on, rememberMerchants } from '../store.js';
import { go } from '../router.js';
import { setWhere } from '../shell.js';
import { announce } from '../layers.js';
import { trendChart, priceChart, chartPanel, legend, sparkline } from '../charts.js';
import {
  isNum, money, moneyText, pctText, monthLabel, monthShortYear, dateLong, intText,
} from '../format.js';
import { monthStepper, errorState } from './common.js';
import { checksPanel } from './position.js';

const TABS = [{ id: 'year', label: 'סיכום השנה' }, { id: 'prices', label: 'מגמות מחירים' }];
const monthsHe = (n) => (n === 1 ? 'חודש אחד' : n === 2 ? 'חודשיים' : `${intText(n)} חודשים`);
const CADENCE = { monthly: 'חודשי', bimonthly: 'דו-חודשי' };
const signed = (v, opts = {}) => money(v, { sign: 'always', decimals: 0, ...opts });

export function mountAnnual(container, params) {
  let end = params.end || null;
  let tab = params.tab === 'prices' ? 'prices' : 'year';
  let selected = params.item || null;     // price item key ("rec:..." / "mer:...")
  let ctrl = null;
  let data = null;
  let focusTab = false;
  const offs = [];
  const view = h('div', { class: 'an' });
  container.replaceChildren(view);
  setWhere('annual');

  async function load() {
    ctrl?.abort();
    ctrl = new AbortController();
    const signal = ctrl.signal;
    renderSkeleton();
    const soft = (p) => p.catch((e) => { if (e.name === 'AbortError') throw e; return { error: e }; });
    let annual, insights, prices;
    try {
      [annual, insights, prices] = await Promise.all([
        api.annual(end || undefined, { signal }),
        soft(api.annualInsights(end || undefined, { signal })),
        soft(api.priceTrends(end || undefined, { signal })),
      ]);
    } catch (e) {
      if (e.name === 'AbortError') return;
      mount(view, header(null), h('div', { class: 'page ov-pad' }, errorState('לא הצלחנו לטעון את הסיכום השנתי', e.message, load)));
      return;
    }
    if (signal.aborted) return;
    data = { annual, insights, prices };
    end = annual.end;
    if (!prices.error) rememberMerchants([...prices.merchants, ...prices.recurring].map((x) => x.description));
    render();
  }

  /* ---------- header: title, period, the two tabs ---------- */
  function header(a) {
    const sub = a ? `12 החודשים שהסתיימו ב${monthLabel(a.end)}` : 'טוען…';
    return h('div', { class: 'cmdbar an-head' },
      h('div', { class: 'page-title' }, h('h1', null, 'סיכום שנתי'), h('p', { class: 'page-sub' }, sub)),
      tabs(),
      h('span', { class: 'grow' }),
      a && a.availableEnds?.length ? h('div', { class: 'an-period' }, h('span', { class: 'an-period-k', 'aria-hidden': 'true' }, 'עד'),
        monthStepper({ month: a.end, months: a.availableEnds, onChange: (m) => go('annual', { end: m, tab: tab === 'prices' ? 'prices' : undefined }) })) : null);
  }

  function tabs() {
    const btns = TABS.map((t) => h('button', {
      type: 'button', role: 'tab', id: `an-tab-${t.id}`, class: 'an-tab', 'aria-selected': String(t.id === tab),
      'aria-controls': 'an-panel', tabindex: t.id === tab ? '0' : '-1',
    }, icon(t.id === 'year' ? 'year' : 'tag2'), t.label));
    btns.forEach((b, i) => b.addEventListener('click', () => setTab(TABS[i].id)));
    const list = h('div', { class: 'an-tabs', role: 'tablist', 'aria-label': 'תצוגת הסיכום השנתי' }, btns);
    list.addEventListener('keydown', (e) => {
      const i = TABS.findIndex((t) => t.id === tab);
      let n = null;
      if (e.key === 'ArrowLeft') n = (i + 1) % TABS.length;          // RTL: left is "next"
      else if (e.key === 'ArrowRight') n = (i - 1 + TABS.length) % TABS.length;
      else if (e.key === 'Home') n = 0;
      else if (e.key === 'End') n = TABS.length - 1;
      if (n === null) return;
      e.preventDefault();
      focusTab = true;
      setTab(TABS[n].id);
    });
    return list;
  }

  function setTab(id) {
    if (id === tab) return;
    go('annual', { end: end || undefined, tab: id === 'prices' ? 'prices' : undefined, item: id === 'prices' ? selected || undefined : undefined }, { replace: true });
  }

  function renderSkeleton() {
    const sk = (st) => h('div', { class: 'sk', style: st });
    mount(view, header(null), h('div', { class: 'page ov-pad', 'aria-busy': 'true' },
      h('span', { class: 'sr-only', role: 'status' }, 'טוען את הסיכום השנתי…'),
      h('div', { class: 'an-top' }, sk({ height: '300px', borderRadius: '26px' }), sk({ height: '300px', borderRadius: '22px' })),
      h('div', { class: 'ov-kpis' }, [1, 2, 3, 4].map(() => sk({ height: '150px', borderRadius: '22px' })))));
  }

  function render() {
    const a = data.annual;
    setWhere('annual', `${monthShortYear(a.start)} – ${monthShortYear(a.end)}`);
    const panel = h('div', { class: 'page ov-pad an-pad', id: 'an-panel', role: 'tabpanel', 'aria-labelledby': `an-tab-${tab}`, tabindex: '-1' },
      tab === 'year' ? yearTab(a) : pricesTab(data.prices, a));
    mount(view, header(a), panel);
    if (focusTab) { focusTab = false; view.querySelector(`#an-tab-${tab}`)?.focus(); }
  }

  /* =============================== the year =============================== */
  // One story, top to bottom, every fact once:
  //  1. the bottom line: what was left, what came in and went out, against the year before, in shekels
  //  2. what changed against the year before: income, then the categories that moved most. THE list of changes.
  //  3. worth checking: at most three things to act on, the biggest money first
  //  4. month by month: the chart, the average / dearest / cheapest month, the range of the income
  //  5. where the money went: categories, in the year and per month. The rows add up to the total.
  //  6. what is already committed ahead: fixed charges and instalments, in one row
  // Whole shekels everywhere, and differences are taken from the rounded figures, so the screen adds up.
  const R0 = (v) => Math.round(v || 0);
  const yearOf = (a) => ({
    inc: R0(a.totals.income), exp: R0(a.totals.expenses),
    pInc: a.previous ? R0(a.previous.income) : null, pExp: a.previous ? R0(a.previous.expenses) : null,
  });

  function yearTab(a) {
    if (!a.totals) {
      return h('section', { class: 'panel an-empty' }, h('div', { class: 'state' },
        h('h3', null, 'עוד אין חודש שלם של נתונים'),
        h('p', null, 'הסיכום השנתי נבנה מחודשים מלאים. אחרי הסנכרון הראשון (רוב הבנקים מוסרים כ-12 חודשים אחורה) הוא יתמלא.'),
        h('button', { class: 'btn', type: 'button', onclick: () => go('settings') }, icon('bank'), 'לחשבונות')));
    }
    const ins = data.insights;
    return [
      coverageNotice(a),
      bottomLine(a),
      changesPanel(a),
      toCheck(Array.isArray(ins) ? ins : null, ins?.error || null),
      monthsSection(a),
      categoriesPanel(a),
      committedPanel(a),
    ];
  }

  function coverageNotice(a) {
    const n = a.coverage.months;
    const hist = a.coverage.historyMonths;
    let text = null;
    if (n < 6) text = `יש נתונים על ${monthsHe(n)} מלאים — הסיכום והמגמות יופיעו כשיצטברו לפחות 6 חודשים, וההשוואה לשנה הקודמת אחרי 24.`;
    else if (!a.previous) text = `יש נתונים על ${monthsHe(hist)} — ההשוואה לשנה הקודמת תופיע כשיצטברו יותר נתונים (צריך 24 חודשים).`;
    return text ? h('div', { class: 'notice an-notice', role: 'status' }, h('span', { class: 'an-notice-ico', 'aria-hidden': 'true' }, icon('info')), h('span', null, text)) : null;
  }

  /* ---------- 1. the bottom line (the coral hero) ---------- */
  function bottomLine(a) {
    const t = a.totals;
    const n = a.coverage.months;
    const y = yearOf(a);
    const net = y.inc - y.exp;
    const tag = `${monthShortYear(a.start)} – ${monthShortYear(a.end)} · ${n === 12 ? '12 חודשים' : `${intText(n)} מתוך 12 חודשים עם נתונים`}`;
    const left = net >= 0;
    return h('section', { class: 'hero an-hero', 'aria-labelledby': 'an-hero-h' },
      h('div', { class: 'hero-main' },
        h('p', { class: 'hero-tag' }, h('span', { class: 'hero-tag-dot', 'aria-hidden': 'true' }), tag),
        h('h2', { class: 'hero-label', id: 'an-hero-h' }, left ? 'נשאר בשנה' : 'יצא יותר ממה שנכנס, ב-'),
        h('p', { class: ['hero-figure', left ? null : 'neg'] }, money(Math.abs(net), { decimals: 0 })),
        h('p', { class: 'hero-sentence an-verdict' }, verdict(a)),
        h('dl', { class: 'hero-stats an-stats' },
          stat('נכנס', y.inc, y.pInc, true, a.change?.incomePct, 'arrowDownIn'),
          stat('יצא', y.exp, y.pExp, false, a.change?.expensesPct, 'card'),
          h('div', { class: 'hero-stat an-stat' },
            h('dt', null, h('span', { class: 'hs-ico' }, icon('calendar')), 'ממוצע לחודש'),
            h('dd', null, money(t.avgMonthlyExpenses, { decimals: 0 }), h('span', { class: 'an-prev-y' }, 'יצא בחודש, בממוצע')))),
        h('p', { class: 'hero-note' }, '"נשאר" הוא מה שנכנס פחות מה שיצא בתקופה. זו לא יתרת הבנק.'),
        h('div', { class: 'hero-actions' },
          h('button', { class: 'pill-solid', type: 'button', onclick: () => go('transactions', { from: a.from, to: a.to, kind: 'spending' }) }, 'כל ההוצאות בתקופה', icon('chevron')),
          h('button', { class: 'pill-ghost', type: 'button', onclick: () => go('transactions', { from: a.from, to: a.to, kind: 'income' }) }, 'ההכנסות'))),
      savingsRing(a));
  }

  /** The year in two sentences: how much of the income stayed, and how that differs from the year before, in shekels. */
  function verdict(a) {
    const t = a.totals;
    const rate = t.savingsRate;
    const pRate = a.previous?.savingsRate;
    const pct = (v) => h('bdi', { class: 'num' }, pctText(v));
    const out = [];
    if (!isNum(rate)) out.push('אין הכנסות בתקופה, אז אין מה להשוות אליהן.');
    else if (rate < 0) out.push('ההוצאות עברו את ההכנסות. זה הדבר הראשון לטפל בו.');
    else out.push('נשאר ', pct(rate), ' מההכנסות', isNum(pRate) ? [', לעומת ', pct(pRate), ' בשנה הקודמת'] : null, '.');
    const y = yearOf(a);
    if (y.pInc !== null) {
      const dInc = y.inc - y.pInc, dExp = y.exp - y.pExp, dNet = dInc - dExp;
      const m = (v) => money(Math.abs(v), { decimals: 0 });
      if (Math.abs(dNet) < Math.max(500, y.pInc * 0.01)) out.push(' בערך כמו בשנה הקודמת.');
      else {
        out.push(' ', h('strong', null, m(dNet), dNet < 0 ? ' פחות' : ' יותר', ' מבשנה הקודמת'), ': ',
          'נכנסו ', m(dInc), dInc < 0 ? ' פחות' : ' יותר', ', ויצאו ', m(dExp), dExp < 0 ? ' פחות' : ' יותר', '.');
      }
    }
    return out;
  }

  /** One figure of the bottom line, with its change against the year before: shekels first, the percent beside it. */
  function stat(label, value, prev, upGood, pct, ico) {
    let change = null;
    if (prev !== null) {
      const d = value - prev;
      change = Math.abs(d) < Math.max(500, prev * 0.01)
        ? h('span', { class: 'an-ch' }, 'כמו בשנה הקודמת')
        : h('span', { class: ['an-ch', (d > 0) === upGood ? 'good' : 'bad'] }, icon(d > 0 ? 'arrowUp' : 'arrowDown'),
          money(Math.abs(d), { decimals: 0 }), d > 0 ? ' יותר' : ' פחות', isNum(pct) ? [' · ', h('bdi', { class: 'num' }, pctText(Math.abs(pct)))] : null);
    }
    return h('div', { class: 'hero-stat an-stat' },
      h('dt', null, h('span', { class: 'hs-ico' }, icon(ico)), label),
      h('dd', null, money(value, { decimals: 0 }),
        change, prev !== null ? h('span', { class: 'an-prev-y' }, 'שנה קודמת: ', money(prev, { decimals: 0 })) : null));
  }

  /** Ring = what was left as a share of income. A negative year shows an empty ring and says so in words. */
  function savingsRing(a) {
    const rate = a.totals.savingsRate;
    if (!isNum(rate)) return h('div', { class: 'hero-side hero-side-empty' });
    const R = 52, C = 2 * Math.PI * R;
    const frac = Math.max(0, Math.min(1, rate / 100));
    const neg = rate < 0;
    const svg = s('svg', { viewBox: '0 0 128 128', class: 'ring-svg', 'aria-hidden': 'true' },
      s('circle', { cx: 64, cy: 64, r: R, class: 'ring-track' }),
      s('circle', { cx: 64, cy: 64, r: R, class: 'ring-arc', 'stroke-dasharray': `${(C * frac).toFixed(2)} ${C.toFixed(2)}`, transform: 'rotate(-90 64 64)' }));
    const prev = a.previous?.savingsRate;
    const lbl = neg ? 'יצא יותר ממה שנכנס' : 'נשאר מההכנסות';
    const sr = `${neg ? 'מינוס ' : ''}${pctText(rate)} ${lbl}${isNum(prev) ? `. בשנה הקודמת: ${pctText(prev)}` : ''}`;
    return h('div', { class: 'hero-side' },
      h('figure', { class: 'ring', role: 'img', 'aria-label': sr },
        svg,
        h('figcaption', { class: 'ring-center', 'aria-hidden': 'true' },
          h('bdi', { class: 'num ring-pct' }, `${neg ? '−' : ''}${pctText(rate)}`),
          h('span', { class: 'ring-label' }, lbl))),
      isNum(prev) ? h('p', { class: 'ring-note' }, 'שנה קודמת: ', h('bdi', { class: 'num' }, pctText(prev))) : null);
  }

  /* ---------- 2. what changed against the year before: THE list of changes ---------- */
  const CHG_ROWS = 5;
  function changesPanel(a) {
    const ch = a.changes;
    const id = 'an-chg-h';
    if (!ch) return driftPanel(a);
    const y = yearOf(a);
    const dInc = y.inc - y.pInc, dExp = y.exp - y.pExp, dNet = dInc - dExp;
    const cats = ch.categories.filter((c) => Math.round(c.diff) !== 0);
    const top = cats.slice(0, CHG_ROWS);
    const restCount = ch.categories.length - top.length;
    const restDiff = dExp - top.reduce((sum, c) => sum + Math.round(c.diff), 0);
    const maxAbs = Math.max(1, Math.abs(dInc), ...top.map((c) => Math.abs(c.diff)), Math.abs(restDiff));
    // good = more money left: income up, or spending down
    const row = ({ name, color, from, to, diff, good, onOpen, sub, cls }) => {
      const cells = [
        h('span', { class: 'an-chg-name' }, color ? h('span', { class: 'swatch', style: { background: color } }) : null, h('span', { class: 'an-chg-n' }, name), sub ? h('span', { class: 'an-chg-sub' }, sub) : null),
        h('span', { class: 'an-chg-from' }, from === null ? '' : [money(from, { decimals: 0 }), h('span', { class: 'an-chg-arrow', 'aria-hidden': 'true' }, ' ← '), h('span', { class: 'sr-only' }, ' ואז '), money(to, { decimals: 0 })]),
        h('span', { class: 'an-chg-bar', 'aria-hidden': 'true' }, h('span', { class: good ? 'good' : 'bad', style: { width: `${Math.max(2, (Math.abs(diff) / maxAbs) * 100)}%` } })),
        h('span', { class: ['an-chg-diff', diff === 0 ? null : good ? 'good' : 'bad'] }, diff === 0 ? 'בלי שינוי' : [money(Math.abs(diff), { decimals: 0 }), diff > 0 ? ' יותר' : ' פחות']),
      ];
      return h('li', { class: ['an-chg-li', cls] }, onOpen
        ? h('button', { type: 'button', class: 'row-btn an-chg-row', onclick: onOpen, title: `התנועות של ${name} בתקופה` }, cells)
        : h('div', { class: 'an-chg-row' }, cells));
    };
    // the "why" under a row: who moved it, in shekels (the year's biggest names when nothing moved it alone)
    const whyOf = (list) => (list?.length ? ['בעיקר: ', list.map((m, i) => [i ? ', ' : '', h('bdi', null, m.description), ' ',
      m.prevTotal === 0 ? ['חדש, ', money(Math.abs(m.diff), { decimals: 0 })] : m.total === 0 ? ['נפסק, ', money(Math.abs(m.diff), { decimals: 0 }), ' פחות'] : [money(Math.abs(m.diff), { decimals: 0 }), m.diff > 0 ? ' יותר' : ' פחות']])] : null);
    const insideOf = (c) => {
      if (c.movers?.length) return whyOf(c.movers);
      if (c.category !== 'other') return null;
      const t = (a.categories || []).find((x) => x.category === 'other')?.top || [];
      return t.length ? ['בעיקר: ', t.map((m, i) => [i ? ', ' : '', h('bdi', null, m.description)])] : null;
    };
    // the size of the gap is said once, in the card above; here only how it splits
    const lead = Math.abs(dNet) < Math.max(500, y.pInc * 0.01)
      ? 'נשאר בערך כמו בשנה הקודמת. כך זה מתחלק, שורה אחרי שורה:'
      : 'כך ההפרש מתחלק, שורה אחרי שורה:';
    return h('section', { class: 'panel an-chg', 'aria-labelledby': id },
      h('div', { class: 'panel-head' }, h('h2', { id }, 'מה השתנה לעומת השנה הקודמת'),
        h('span', { class: 'sub' }, `${monthShortYear(a.start)} – ${monthShortYear(a.end)} מול 12 החודשים שלפניהם`)),
      h('p', { class: 'an-chg-lead' }, lead),
      h('h3', { class: 'an-sub-h' }, 'מה שנכנס'),
      h('ul', { class: 'rows an-chg-list' }, row({
        name: 'הכנסות', from: y.pInc, to: y.inc, diff: dInc, good: dInc > 0, sub: whyOf(ch.incomeSources),
        onOpen: () => go('transactions', { from: a.from, to: a.to, kind: 'income' }),
      })),
      h('h3', { class: 'an-sub-h' }, 'מה שיצא, לפי הקטגוריות שזזו הכי הרבה'),
      h('ul', { class: 'rows an-chg-list' },
        top.map((c) => row({
          name: c.name, color: c.color || 'var(--ink-4)', from: R0(c.prevTotal), to: R0(c.total), diff: Math.round(c.diff), good: c.diff < 0, sub: insideOf(c),
          onOpen: () => go('transactions', { category: c.category, from: a.from, to: a.to }),
        })),
        restCount > 0 ? row({ name: `כל השאר (${intText(restCount)} קטגוריות)`, from: null, to: null, diff: restDiff, good: restDiff < 0, cls: 'rest' }) : null,
        row({ name: 'סה״כ הוצאות', from: y.pExp, to: y.exp, diff: dExp, good: dExp < 0, cls: 'total' })));
  }

  /** No full year before this one: how the months at the end of the period differ from those at its start. */
  function driftPanel(a) {
    const moved = (a.categories || [])
      .filter((c) => c.quarters && isNum(c.quarters.firstAvg) && isNum(c.quarters.lastAvg))
      .map((c) => ({ c, d: Math.round(c.quarters.lastAvg) - Math.round(c.quarters.firstAvg) }))
      .filter((x) => Math.abs(x.d) >= 50)
      .sort((p, q) => Math.abs(q.d) - Math.abs(p.d)).slice(0, CHG_ROWS);
    if (!moved.length) return null;
    const maxAbs = Math.max(1, ...moved.map((x) => Math.abs(x.d)));
    return h('section', { class: 'panel an-chg', 'aria-labelledby': 'an-chg-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'an-chg-h' }, 'מה השתנה במהלך התקופה')),
      h('p', { class: 'an-chg-lead' }, 'עוד אין שנה קודמת להשוות אליה. במקומה: שלושת החודשים האחרונים מול שלושת הראשונים, בממוצע לחודש.'),
      h('ul', { class: 'rows an-chg-list' }, moved.map(({ c, d }) => h('li', { class: 'an-chg-li' },
        h('button', { type: 'button', class: 'row-btn an-chg-row', onclick: () => go('transactions', { category: c.category, from: a.from, to: a.to }) },
          h('span', { class: 'an-chg-name' }, h('span', { class: 'swatch', style: { background: c.color || 'var(--ink-4)' } }), h('span', { class: 'an-chg-n' }, c.name)),
          h('span', { class: 'an-chg-from' }, money(c.quarters.firstAvg, { decimals: 0 }), h('span', { class: 'an-chg-arrow', 'aria-hidden': 'true' }, ' ← '), h('span', { class: 'sr-only' }, ' ואז '), money(c.quarters.lastAvg, { decimals: 0 }), ' בחודש'),
          h('span', { class: 'an-chg-bar', 'aria-hidden': 'true' }, h('span', { class: d < 0 ? 'good' : 'bad', style: { width: `${Math.max(2, (Math.abs(d) / maxAbs) * 100)}%` } })),
          h('span', { class: ['an-chg-diff', d < 0 ? 'good' : 'bad'] }, money(Math.abs(d), { decimals: 0 }), d > 0 ? ' יותר בחודש' : ' פחות בחודש'))))));
  }

  /* ---------- 3. worth checking: things to act on, the biggest money first ---------- */
  // What the screen already says elsewhere is not repeated here: the totals (the bottom line), the categories
  // that moved (the list above), the dearest month and the unusual income (month by month).
  const SAID_ELSEWHERE = new Set(['yearCoverage', 'yearSpending', 'yearSavings', 'yearIncome', 'categoryTrendUp', 'categoryTrendDown', 'expensiveMonth', 'unusualIncome']);
  function toCheck(all, err) {
    if (err) return checksPanel(null, { error: err });
    const list = (all || []).filter((i) => !SAID_ELSEWHERE.has(i.type));
    const byImpact = (p, q) => (q.impact || 0) - (p.impact || 0);
    const act = list.filter((i) => i.severity === 'alert' || i.severity === 'warning').sort(byImpact);
    const know = list.filter((i) => i.severity !== 'alert' && i.severity !== 'warning').sort(byImpact);
    // Nothing urgent: the things worth knowing take the three places, so the panel is never empty for no reason.
    return checksPanel(act.length ? { main: act, more: know } : { main: know, more: [] }, { when: 'בשנה הזו' });
  }

  /* ---------- 4. month by month: the chart, then what stands out ---------- */
  function monthsSection(a) {
    const panel = chartPanel({
      title: 'חודש אחר חודש',
      sub: 'הכנסות מול הוצאות, הישן מימין. לחיצה על חודש פותחת את הסקירה שלו',
      className: 'an-months',
      legend: legend([['k-in', 'הכנסות'], ['k-out', 'הוצאות'], ['k-tl', 'הכיוון לאורך השנה']]),
      chart: trendChart({ monthly: a.monthly, trends: a.trends, onPick: (m) => go('overview', { month: m }) }),
    });
    panel.append(monthFacts(a));
    return panel;
  }

  function monthFacts(a) {
    const ex = a.extremes;
    const st = a.incomeStability;
    if (!ex && !st) return h('p', { class: 'empty-line an-mf-empty' }, 'החודש היקר והזול יופיעו אחרי 6 חודשים מלאים של נתונים.');
    const monthBtn = (m, why) => h('button', { type: 'button', class: 'an-mf-link', onclick: () => go('overview', { month: m.month }), title: `לסקירת ${monthLabel(m.month)}` },
      h('span', { class: 'an-mf-v' }, money(m.expenses, { decimals: 0 })),
      h('span', { class: 'an-mf-s' }, monthLabel(m.month), why ? [' · ', h('bdi', null, why)] : null));
    const items = [];
    items.push(fact2('ממוצע לחודש', h('span', { class: 'an-mf-v' }, money(a.totals.avgMonthlyExpenses, { decimals: 0 })), h('span', { class: 'an-mf-s' }, 'ההוצאה בחודש, בממוצע')));
    if (ex) {
      const most = ex.most?.[0], least = ex.least?.[0];
      // "אחר" explains nothing, so it is never given as the reason
      const why = most?.driver && most.driver.category !== 'other' && most.driver.name !== 'אחר' ? `בעיקר ${most.driver.name}` : '';
      if (most) items.push(fact2('החודש היקר', monthBtn(most, why), null, 'up'));
      if (least) items.push(fact2('החודש הזול', monthBtn(least, ''), null, 'down'));
    }
    const inc = (a.monthly || []).filter((m) => m.covered !== false && (m.income || 0) > 0);
    if (inc.length >= 2) {
      const lo = inc.reduce((p, q) => (q.income < p.income ? q : p));
      const hi = inc.reduce((p, q) => (q.income > p.income ? q : p));
      // the word matches the two figures beside it: nearly double is never "a little"
      const ratio = lo.income > 0 ? hi.income / lo.income : Infinity;
      const level = ratio < 1.15 ? 'יציבה מחודש לחודש' : ratio < 1.5 ? 'משתנה מעט מחודש לחודש' : 'משתנה הרבה מחודש לחודש';
      items.push(fact2('ההכנסה בחודש', h('span', { class: 'an-mf-v an-mf-range' }, money(lo.income, { decimals: 0 }), ' עד ', money(hi.income, { decimals: 0 })),
        h('span', { class: 'an-mf-s' }, `הנמוכה ב${monthLabel(lo.month)}, הגבוהה ב${monthLabel(hi.month)}`, ` · ${level}`)));
    }
    return h('dl', { class: 'an-mfacts' }, items);
  }
  function fact2(k, v, sub, dir) {
    return h('div', { class: 'an-mf' },
      h('dt', null, dir ? h('span', { class: ['an-dir', dir], 'aria-hidden': 'true' }, icon(dir === 'up' ? 'arrowUp' : 'arrowDown')) : null, k),
      h('dd', null, v, sub));
  }

  /* ---------- 5. where the money went in the year: the rows add up to the total ---------- */
  const CAT_ROWS = 8;
  function categoriesPanel(a) {
    const cats = a.categories || [];
    const total = R0(a.totals.expenses);
    // Whole shekels that add up to the total: the smallest categories take the rounding.
    const amt = new Map(cats.map((c) => [c.category, Math.round(c.total || 0)]));
    let off = total - [...amt.values()].reduce((s, v) => s + v, 0);
    for (let i = cats.length - 1; i >= 0 && off !== 0; i -= 1) {
      const k = cats[i].category;
      const step = Math.sign(off);
      if (amt.get(k) + step < 0) continue;
      amt.set(k, amt.get(k) + step);
      off -= step;
    }
    // against the year before, per category (only when there is a full year before)
    const vs = a.changes ? new Map(a.changes.categories.map((c) => [c.category, Math.round(c.diff)])) : null;
    const vsCell = (d) => (vs ? h('td', { class: 'an-vs-cell' }, d == null ? '' : d === 0 ? h('span', { class: 'delta same' }, h('span', { class: 'delta-main' }, 'בלי שינוי'))
      : h('span', { class: ['delta', d > 0 ? 'up' : 'down'] }, h('span', { class: 'delta-main' }, icon(d > 0 ? 'arrowUp' : 'arrowDown'), money(Math.abs(d), { decimals: 0 }), d > 0 ? ' יותר' : ' פחות'))) : null);
    let expanded = false;
    const tbody = h('tbody');
    const tfoot = h('tfoot');
    const fill = () => {
      const shown = expanded || cats.length <= CAT_ROWS + 1 ? cats : cats.slice(0, CAT_ROWS);
      const rest = cats.slice(shown.length);
      tbody.replaceChildren(...shown.map((c) => catRow(c, a, amt.get(c.category), vsCell(vs ? vs.get(c.category) ?? 0 : null))));
      const restRow = rest.length ? h('tr', { class: 'cat-rest' },
        h('td', { class: 'cat-cell' }, h('button', { class: 'link', type: 'button', onclick: () => { expanded = true; fill(); } }, `כל השאר: עוד ${intText(rest.length)} קטגוריות`)),
        h('td', { class: 'num-col' }, money(rest.reduce((sum, c) => sum + amt.get(c.category), 0), { decimals: 0 })), h('td'),
        vsCell(vs ? Math.round(a.totals.expenses) - Math.round(a.previous.expenses) - shown.reduce((sum, c) => sum + (vs.get(c.category) ?? 0), 0) : null), h('td')) : null;
      tfoot.replaceChildren(...[restRow,
        h('tr', { class: 'cat-total' }, h('th', { scope: 'row' }, 'סה״כ'), h('td', { class: 'num-col' }, money(total, { decimals: 0 })),
          h('td', { class: 'num-col' }, money(a.totals.avgMonthlyExpenses, { decimals: 0 })),
          vsCell(vs ? Math.round(a.totals.expenses) - Math.round(a.previous.expenses) : null),
          h('td', null, expanded && cats.length > CAT_ROWS + 1 ? h('button', { class: 'link', type: 'button', onclick: () => { expanded = false; fill(); } }, 'הצג פחות') : null))].filter(Boolean));
    };
    fill();
    return h('section', { class: 'panel cat-panel an-cats', 'aria-labelledby': 'an-cat-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'an-cat-h' }, 'לאן הלך הכסף בשנה')),
      cats.length ? h('table', { class: 'grid-table cat-table an-cat-table' },
        h('thead', null, h('tr', null, h('th', null, 'קטגוריה'), h('th', { class: 'num-col' }, 'בשנה'), h('th', { class: 'num-col' }, 'ממוצע לחודש'), vs ? h('th', { class: 'an-vs-cell' }, 'מול השנה הקודמת') : null, h('th', { class: 'an-spark-cell' }, 'חודש אחר חודש, הישן מימין'))),
        tbody, tfoot) : h('p', { class: 'empty-line' }, 'אין הוצאות בתקופה.'));
  }

  function catRow(c, a, shownTotal, vsCell) {
    const vals = (c.monthly || []).filter(isNum);
    const open = () => go('transactions', { category: c.category, from: a.from, to: a.to });
    const inside = c.category === 'other' && c.top?.length
      ? h('span', { class: 'cat-inside' }, 'בעיקר: ', c.top.map((m, i) => [i ? ', ' : '', h('bdi', null, m.description)]),
        h('span', { class: 'cat-sort' }, 'לחיצה פותחת את התנועות כדי לשייך אותן לקטגוריה'))
      : null;
    const row = h('tr', { tabindex: '0', title: `תנועות בקטגוריה ${c.name} בתקופה` },
      h('td', { class: 'cat-cell' }, h('span', { class: 'cat-name' }, h('span', { class: 'swatch', style: { background: c.color || 'var(--ink-4)' } }), c.name || ''),
        h('span', { class: 'cat-count' }, h('bdi', { class: 'num' }, `${c.share < 1 && c.share > 0 ? '<1' : Math.round(c.share)}%`), ' מההוצאות · ', c.count === 1 ? 'עסקה אחת' : `${intText(c.count)} עסקאות`),
        inside),
      h('td', { class: 'num-col' }, money(shownTotal ?? c.total, { decimals: 0 })),
      h('td', { class: 'num-col an-avg-cell' }, money(c.avgMonthly, { decimals: 0 })),
      vsCell,
      h('td', { class: 'an-spark-cell' }, vals.length >= 2 ? sparkline({ values: vals, kind: 'cat', height: 30, label: `${c.name}: הנמוך ${moneyText(Math.min(...vals), { decimals: 0 })}, הגבוה ${moneyText(Math.max(...vals), { decimals: 0 })} בחודש. לפי חודש, מהישן לחדש: ${vals.map((v) => moneyText(v, { decimals: 0 })).join(', ')}.` }) : null));
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    return row;
  }

  /* ---------- 6. what is already committed ahead: fixed charges and instalments, in one row ---------- */
  function committedPanel(a) {
    const f = a.fixed;
    const ins = a.instalments;
    const fig = (k, v, sub) => h('div', { class: 'an-fig' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v), sub ? h('span', { class: 'an-fig-sub' }, sub) : null);
    return h('section', { class: 'panel an-commit', 'aria-labelledby': 'an-com-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'an-com-h' }, 'מה כבר מחויב קדימה'), h('span', { class: 'grow' }),
        h('button', { class: 'btn small', type: 'button', onclick: () => go('recurring') }, icon('repeat'), 'לחיובים הקבועים'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => go('annual', { end: end || undefined, tab: 'prices' }) }, icon('tag2'), 'מה התייקר')),
      h('div', { class: 'an-figs' },
        fig('חיובים קבועים, בכל חודש', money(f.monthlyNow, { decimals: 0 }), [f.count === 1 ? 'חיוב אחד' : `${intText(f.count)} חיובים`, ' · ', moneyText(f.yearlyNow, { decimals: 0 }), ' בשנה, לפי המחירים היום']),
        fig('תשלומים שעוד נשארו', money(ins.remainingAmount || 0, { decimals: 0 }),
          ins.count ? [ins.count === 1 ? 'עסקה אחת' : `${intText(ins.count)} עסקאות`, ins.lastDate ? ` · האחרון ב-${dateLong(ins.lastDate)}` : ''] : 'אין עסקאות פתוחות בתשלומים')),
      ins.count ? h('details', { class: 'an-plans-more' }, h('summary', null, 'פירוט התשלומים'),
        h('ul', { class: 'rows an-plans' }, ins.plans.map((p) => h('li', null,
          h('button', { type: 'button', class: 'row-btn mer-row', onclick: () => go('transactions', { ids: p.filter.ids.join(','), from_insight: `תשלומים: ${p.description}` }) },
            h('span', { class: 'an-plan-prog', 'aria-hidden': 'true' }, h('span', { style: { width: `${(p.paid / p.of) * 100}%` } })),
            h('span', { class: 'mer-name' }, h('span', { class: 'mer-line' }, h('bdi', null, p.description),
              h('span', { class: 'mer-count' }, `שולמו ${p.paid} מתוך ${p.of} · `, money(p.monthly, { decimals: 'auto' }), ` לחודש · עוד ${p.remaining === 1 ? 'תשלום אחד' : `${p.remaining} תשלומים`}`))),
            h('span', { class: 'amt-r' }, money(p.remainingAmount, { decimals: 0 }))))))) : null);
  }

  /* =============================== price trends =============================== */
  function pricesTab(p, a) {
    if (!p || p.error) return errorState('לא הצלחנו לטעון את מגמות המחירים', p?.error?.message, load);
    if (!p.recurring.length && !p.merchants.length) {
      return h('section', { class: 'panel' }, h('div', { class: 'state' }, h('h3', null, 'עוד אין מספיק היסטוריה למגמות מחירים'),
        h('p', null, 'צריך לפחות שלושה חיובים מאותו מנוי או חשבון, או עשרה ביקורים באותו בית עסק לאורך חצי שנה.')));
    }
    const items = new Map([...p.recurring.map((r) => [r.key, { kind: 'recurring', ...r }]), ...p.merchants.map((m) => [m.key, { kind: 'merchant', ...m }])]);
    if (!selected || !items.has(selected)) selected = p.increases[0]?.key || p.decreases[0]?.key || p.recurring.find((r) => r.changes.length)?.key || p.recurring[0]?.key || p.merchants[0]?.key;
    const detailSlot = h('div', { class: 'an-detail-slot' });
    const select = (key, { focus = false } = {}) => {
      selected = key;
      history.replaceState(null, '', `#/annual?${new URLSearchParams({ ...(end ? { end } : {}), tab: 'prices', item: key })}`);
      detailSlot.replaceChildren(detailPanel(items.get(key)));
      for (const b of view.querySelectorAll('[data-item]')) b.setAttribute('aria-pressed', String(b.dataset.item === key));
      announce(`נבחר: ${items.get(key)?.description || ''}`);
      // The chart draws on its first ResizeObserver callback, so the svg may not exist yet.
      const focusChart = (tries) => {
        const svg = detailSlot.querySelector('svg[tabindex]');
        if (svg) svg.focus({ preventScroll: false });
        else if (tries > 0) setTimeout(() => focusChart(tries - 1), 30);
      };
      if (focus) focusChart(30);
    };
    detailSlot.append(detailPanel(items.get(selected)));
    const merchantsMoved = p.merchants.filter((m) => m.ticket && m.ticket.direction !== 'flat').length;
    const T = p.totals;
    return [
      h('div', { class: 'rc-summary an-psum' },
        h('div', { class: 'rc-main' }, h('span', { class: 'k' }, 'התייקרויות בחיובים קבועים'), h('span', { class: 'v' }, signed(T.recurringIncreasesYearly)), h('span', { class: 'v-sub an-on-coral' }, 'בשנה, לפי המחירים החדשים')),
        h('div', null, h('span', { class: 'k' }, 'הוזלות'), h('span', { class: 'v' }, money(-T.recurringDecreasesYearly, { sign: T.recurringDecreasesYearly ? 'always' : 'none', decimals: 0 })), h('span', { class: 'v-sub' }, 'בשנה')),
        h('div', null, h('span', { class: 'k' }, 'נטו לחיובים הקבועים'), h('span', { class: 'v' }, signed(T.recurringNetYearly)), h('span', { class: 'v-sub' }, 'בשנה')),
        h('div', null, h('span', { class: 'k' }, 'בתי עסק שהקנייה הממוצעת בהם השתנתה'), h('span', { class: 'v num' }, intText(merchantsMoved)), h('span', { class: 'v-sub' }, `מתוך ${intText(p.merchants.length)} קבועים`))),
      h('details', { class: 'an-how' }, h('summary', null, 'איך זה מחושב'), h('p', { class: 'rc-explain an-explain' }, explainText(p))),
      h('div', { class: 'an-prices' },
        h('div', { class: 'an-ranked' }, rankedPanel('התייקרו', p.increases, 'up', select), rankedPanel('הוזלו', p.decreases, 'down', select)),
        detailSlot),
      recurringTable(p, select),
      merchantsTable(p, select),
    ];
  }

  /** The rules in words, with the months that actually have data (never a month with no data). */
  function explainText(p) {
    const range = (a, b) => (a === b ? monthLabel(a) : `${monthLabel(a)} – ${monthLabel(b)}`);
    const rec = 'חיובים קבועים: כל חיוב נבדק מול הקודמים; שינוי נספר רק אחרי שהמחיר הישן חויב לפחות פעמיים, וחשבון שמשתנה בכל פעם (חשמל, מים) לא נחשב לשינוי מחיר.';
    const mer = 'בתי עסק: אנחנו רואים רק את סכום הקבלה, ולכן מדובר ב"קנייה ממוצעת" ולא במחירי מוצרים.';
    const partial = p.dataStart && p.dataStart > p.start ? ` יש נתונים רק מ${monthLabel(p.dataStart)}.` : '';
    const cmp = p.compare
      ? ` משווים את שלושת החודשים הראשונים שיש עליהם נתונים (${range(p.compare.first[0], p.compare.first[1])}) לשלושת האחרונים (${range(p.compare.last[0], p.compare.last[1])}), רק כשיש לפחות ${p.rules.minQuarterVisits} ביקורים בכל צד והשינוי ברור סטטיסטית.`
      : ' להשוואת הקנייה הממוצעת צריך לפחות שישה חודשים עם נתונים, ולכן עוד לא משווים.';
    return `${rec} ${mer}${partial}${cmp}`;
  }

  function itemButton(key, select, content, label) {
    const b = h('button', { type: 'button', class: 'row-btn an-item', dataset: { item: key }, 'aria-pressed': String(key === selected), 'aria-label': label }, content);
    b.addEventListener('click', () => select(key, { focus: false }));
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(key, { focus: true }); } });
    return b;
  }

  function rankedPanel(title, list, dir, select) {
    const id = `an-rk-${dir}`;
    return h('section', { class: 'panel an-rk', 'aria-labelledby': id },
      h('div', { class: 'panel-head' }, h('h2', { id }, h('span', { class: ['an-dir', dir === 'up' ? 'up' : 'down'], 'aria-hidden': 'true' }, icon(dir === 'up' ? 'arrowUp' : 'arrowDown')), title),
        h('span', { class: 'sub' }, 'לפי ההשפעה בשקלים לשנה')),
      list.length ? h('ol', { class: 'rows an-rk-list' }, list.map((x) => {
        const kindLabel = x.kind === 'recurring' ? 'חיוב קבוע' : 'קנייה ממוצעת';
        const pct = `${dir === 'up' ? '+' : '−'}${pctText(x.pct)}`;
        return h('li', null, itemButton(x.key, select, [
          avatarOf(x.description),
          h('span', { class: 'an-rk-name' }, h('bdi', null, x.description), h('span', { class: 'an-rk-sub' }, kindLabel, ' · מ-', h('bdi', { class: 'num' }, moneyText(x.from)), ' ל-', h('bdi', { class: 'num' }, moneyText(x.to)), x.confirmed === false ? ' · חויב פעם אחת במחיר החדש' : '')),
          h('span', { class: ['badge', dir === 'up' ? 'b-up' : 'b-down'] }, h('bdi', { class: 'num' }, pct)),
          h('span', { class: 'amt-r an-rk-amt' }, signed(x.yearly), h('span', { class: 'an-rk-sub' }, 'בשנה')),
        ], `${x.description}: ${kindLabel} ${dir === 'up' ? 'התייקר' : 'הוזל'} מ-${moneyText(x.from)} ל-${moneyText(x.to)}, ${moneyText(Math.abs(x.yearly), { decimals: 0 })} ${dir === 'up' ? 'יותר' : 'פחות'} בשנה. הצגת ההיסטוריה`));
      })) : h('p', { class: 'empty-line' }, dir === 'up' ? 'לא זיהינו התייקרויות בתקופה.' : 'לא זיהינו הוזלות בתקופה.'));
  }

  function detailPanel(it) {
    if (!it) return h('section', { class: 'panel an-detail' }, h('p', { class: 'empty-line' }, 'בחר פריט מהרשימה כדי לראות את ההיסטוריה שלו.'));
    let chart, facts, sub, note = null;
    if (it.kind === 'recurring') {
      const changes = it.changes.map((c) => ({ date: c.date, from: c.from, to: c.to, pct: c.pct }));
      chart = priceChart({ points: it.history.map((x) => ({ date: x.date, value: x.amount })), changes, kind: it.variable ? 'line' : 'step', title: it.description, valueLabel: 'חיוב' });
      sub = `חיוב ${CADENCE[it.cadence] || ''} · ${intText(it.history.length)} חיובים${it.variable ? ' · סכום משתנה בכל חיוב' : ''}`;
      facts = h('dl', { class: 'an-facts' },
        fact('עכשיו', [money(it.amount, { decimals: 'auto' }), ' לחיוב · ', money(it.yearlyCost, { decimals: 0 }), ' בשנה']),
        it.variable
          ? fact('שינויי מחיר', it.levelChange ? ['הסכום הממוצע ', it.levelChange.pct > 0 ? 'עלה' : 'ירד', ' מכ-', money(it.levelChange.from, { decimals: 0 }), ' לכ-', money(it.levelChange.to, { decimals: 0 })] : 'הסכום משתנה בכל חיוב, ולכן לא מסמנים בו שינויי מחיר.')
          : fact('שינויי מחיר', it.changes.length ? h('ul', { class: 'an-facts-list' }, it.changes.map((c) => h('li', null, dateLong(c.date), ': מ-', money(c.from), ' ל-', money(c.to),
            ` (${c.to > c.from ? '+' : '−'}${pctText(c.pct)}, `, signed(c.yearly), ' בשנה)', c.confirmed ? '' : ' · עד כה חויב פעם אחת במחיר החדש', c.inWindow ? '' : ' · לפני התקופה'))) : 'המחיר לא השתנה בהיסטוריה שיש לנו.'));
    } else {
      const m = it;
      const pts = m.monthly.filter((x) => isNum(x.avgTicket)).map((x) => ({ date: `${x.month}-15`, value: x.avgTicket, note: `${x.visits === 1 ? 'ביקור אחד' : `${x.visits} ביקורים`}, סה״כ ${moneyText(x.total, { decimals: 0 })}` }));
      const cmp = data?.prices?.compare;   // the months the comparison really used (data, not calendar)
      const bands = m.ticket && cmp ? [
        { from: `${cmp.first[0]}-01`, to: `${cmp.first[1]}-28`, label: 'התחלה', level: m.ticket.from },
        { from: `${cmp.last[0]}-01`, to: `${cmp.last[1]}-28`, label: 'סוף', level: m.ticket.to },
      ] : [];
      chart = priceChart({ points: pts, bands, kind: 'line', title: m.description, valueLabel: 'קנייה ממוצעת' });
      sub = `${intText(m.visits)} ביקורים ב-${intText(m.months)} חודשים · ${moneyText(m.total, { decimals: 0 })} בתקופה`;
      const DRIVER = {
        ticket: 'השינוי בהוצאה בא מהקנייה הממוצעת, לא ממספר הביקורים.',
        frequency: 'השינוי בהוצאה בא ממספר הביקורים; הקנייה הממוצעת כמעט לא השתנתה.',
        both: 'גם הקנייה הממוצעת וגם מספר הביקורים השתנו.',
        none: 'אין שינוי ברור בקנייה הממוצעת או במספר הביקורים.',
      };
      facts = h('dl', { class: 'an-facts' },
        m.ticket ? fact('קנייה ממוצעת', ['מ-', money(m.ticket.from), ' ל-', money(m.ticket.to), ` (${m.ticket.pct > 0 ? '+' : m.ticket.pct < 0 ? '−' : ''}${pctText(m.ticket.pct)}) · הקנייה האמצעית מ-`, money(m.ticket.medianFrom), ' ל-', money(m.ticket.medianTo)]) : null,
        m.frequency ? fact('ביקורים בחודש', ['מ-', h('bdi', { class: 'num' }, m.frequency.from.toFixed(1)), ' ל-', h('bdi', { class: 'num' }, m.frequency.to.toFixed(1))]) : null,
        m.yearlyEffect ? fact('ההשפעה בשנה', ['מהקנייה הממוצעת ', signed(m.yearlyEffect.ticket), ' · ממספר הביקורים ', signed(m.yearlyEffect.frequency)]) : null,
        fact('מה השתנה', m.enoughData ? DRIVER[m.driver] : 'מעט מדי ביקורים בתחילת התקופה או בסופה כדי להשוות.'));
      note = h('p', { class: 'an-facts-note' }, 'סכום הקבלה בלבד: ייתכן שהסל השתנה ולא רק המחירים.');   // outside the <dl>
    }
    const all = h('button', { class: 'btn small', type: 'button', onclick: () => go('transactions', { ids: it.filter.ids.join(','), from_insight: it.description }) }, icon('list'), 'התנועות');
    const pnl = chartPanel({ title: it.description, sub, chart, className: 'an-detail' });
    pnl.querySelector('.panel-head')?.append(all);
    pnl.append(facts);
    if (note) pnl.append(note);
    return pnl;
  }
  function fact(k, v) { return h('div', { class: 'an-fact' }, h('dt', null, k), h('dd', null, v)); }

  function recurringTable(p, select) {
    return h('section', { class: 'panel an-ptable', 'aria-labelledby': 'an-rec-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'an-rec-h' }, 'כל החיובים הקבועים'), h('span', { class: 'sub' }, 'בחירה מציגה את היסטוריית המחיר')),
      h('table', { class: 'grid-table an-table' },
        h('thead', null, h('tr', null, h('th', null, h('span', { class: 'th-av' }, 'חיוב')), h('th', { class: 'num-col' }, 'עכשיו'), h('th', null, 'תדירות'), h('th', { class: 'num-col' }, 'חיובים'), h('th', null, 'שינוי אחרון'))),
        h('tbody', null, p.recurring.map((r) => {
          // The server's latestChange: the same definition the חיובים קבועים screen shows.
          const last = r.latestChange;
          const state2 = r.variable ? h('span', { class: 'rc-same' }, 'סכום משתנה')
            : last ? h('span', { class: ['badge', last.to > last.from ? 'b-up' : 'b-down'] }, last.to > last.from ? 'התייקר ב-' : 'הוזל ב-', h('bdi', { class: 'num' }, pctText(last.pct)), ` ב${monthLabel(String(last.date).slice(0, 7))}`)
              : h('span', { class: 'rc-same' }, 'ללא שינוי בתקופה');
          return h('tr', null,
            h('td', null, itemButton(r.key, select, [avatarOf(r.description, { size: 'av-sm' }), h('bdi', null, r.description)], `${r.description}: הצגת היסטוריית המחיר`)),
            h('td', { class: 'num-col' }, money(r.amount, { decimals: 'auto' })),
            h('td', null, CADENCE[r.cadence] || r.cadence),
            h('td', { class: 'num-col' }, h('bdi', { class: 'num' }, intText(r.history.length))),
            h('td', null, state2));
        }))));
  }

  function merchantsTable(p, select) {
    const DRIVER = { ticket: 'הקנייה הממוצעת השתנתה', frequency: 'מספר הביקורים השתנה', both: 'גם וגם', none: 'אין שינוי ברור' };
    const few = p.merchants.filter((m) => !m.enoughData);
    return h('section', { class: 'panel an-ptable', 'aria-labelledby': 'an-mer-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'an-mer-h' }, 'בתי עסק שחוזרים אליהם'), h('span', { class: 'sub' }, `לפחות ${p.rules.minVisits} ביקורים ב-${p.rules.minMonths} חודשים שונים, בלי תשלומים והחזרים`)),
      p.merchants.length ? [table(p.merchants.filter((m) => m.enoughData)),
        few.length ? h('details', { class: 'an-few' },
          h('summary', null, few.length === 1 ? 'עוד בית עסק אחד, עם מעט מדי ביקורים כדי להשוות' : `עוד ${intText(few.length)} בתי עסק, עם מעט מדי ביקורים כדי להשוות`),
          table(few)) : null] : h('p', { class: 'empty-line' }, 'עוד אין בית עסק עם מספיק ביקורים.'));
    function table(list) {
      if (!list.length) return h('p', { class: 'empty-line' }, 'עוד אין בית עסק עם מספיק ביקורים כדי להשוות את תחילת התקופה לסופה.');
      return h('table', { class: 'grid-table an-table' },
        h('thead', null, h('tr', null, h('th', null, h('span', { class: 'th-av' }, 'בית עסק')), h('th', { class: 'num-col' }, 'ביקורים'), h('th', null, 'ביקורים בחודש'), h('th', null, 'קנייה ממוצעת'), h('th', null, 'מה השתנה'))),
        h('tbody', null, list.map((m) => h('tr', null,
          h('td', null, itemButton(m.key, select, [avatarOf(m.description, { size: 'av-sm' }), h('bdi', null, m.description)], `${m.description}: הצגת הקנייה הממוצעת לפי חודש`)),
          h('td', { class: 'num-col' }, h('bdi', { class: 'num' }, intText(m.visits))),
          h('td', null, m.frequency ? ['מ-', h('bdi', { class: 'num' }, m.frequency.from.toFixed(1)), ' ל-', h('bdi', { class: 'num' }, m.frequency.to.toFixed(1))] : '–'),
          h('td', null, m.ticket ? ['מ-', money(m.ticket.from, { decimals: 0 }), ' ל-', money(m.ticket.to, { decimals: 0 })] : '–'),
          h('td', null, !m.enoughData ? h('span', { class: 'rc-same' }, 'מעט מדי ביקורים להשוואה')
            : m.driver === 'none' ? h('span', { class: 'rc-same' }, DRIVER.none)
              : h('span', { class: ['badge', (m.yearlyEffect?.total ?? 0) > 0 ? 'b-up' : 'b-down'] }, DRIVER[m.driver]))))));
    }
  }

  offs.push(on('data-changed', load));
  load();

  return {
    update(p) {
      const nextEnd = p.end || null;
      const nextTab = p.tab === 'prices' ? 'prices' : 'year';
      if (p.item) selected = p.item;
      if (nextEnd !== end && !(nextEnd === null && data)) { end = nextEnd; load(); return; }
      if (nextTab !== tab) { tab = nextTab; if (data) render(); }
    },
    destroy() { ctrl?.abort(); offs.forEach((f) => f()); },
    refresh: load,
    prevMonth() { const l = data?.annual.availableEnds || []; const i = l.indexOf(end); if (i >= 0 && l[i + 1]) go('annual', { end: l[i + 1], tab: tab === 'prices' ? 'prices' : undefined }); },
    nextMonth() { const l = data?.annual.availableEnds || []; const i = l.indexOf(end); if (i > 0) go('annual', { end: l[i - 1], tab: tab === 'prices' ? 'prices' : undefined }); },
  };
}
