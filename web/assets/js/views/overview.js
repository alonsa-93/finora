// סקירה: "how is this month, and what do I need to do?" Top to bottom, every fact once:
//  1. the month in one card: what went out, against the same days of a normal month, and where it is heading
//  2. in the bank, and what will leave it (position.js ledgerCard): the balance, every known charge
//     until one date, what stays. The rows add up to the bottom line.
//  3. "כדאי לבדוק": ONE list, the biggest money first, each with what to do (position.js checksPanel)
//  4. where the money went: categories against the same days of a normal month, and the biggest merchants
//  5. "לאורך זמן", closed by default and remembered: bank balance, card bills, 12 months, the pace of the month
// "A normal month" has one meaning on this screen: the average of the three full months before (summary.normal).
// A month that ended, or a longer period, shows 1, 3 (a month only) and 4 for that time; 2 is about today.
import { h, icon, mount, avatarOf } from '../dom.js';
import { api } from '../api.js';
import { state, rememberMerchants, on } from '../store.js';
import { go } from '../router.js';
import { setWhere } from '../shell.js';
import { startSync } from '../sync.js';
import { cumulativeChart, monthlyChart, chartPanel, legend } from '../charts.js';
import {
  isNum, money, monthLabel, monthName, shiftMonth, dateLong, dateShort, relativeTime, intText, todayIso,
} from '../format.js';
import { syncLine, monthStepper, errorState, pageHead } from './common.js';
import { selectBox } from '../listbox.js';
import { openPopover } from '../layers.js';
import { rangeCalendar } from '../rangecal.js';
import { openMonthsPicker, monthsText } from '../monthpick.js';
import { getPref, setPref } from '../prefs.js';
import { ledgerCard, checksPanel, positionTrends } from './position.js';
import { openConnectDialog } from './connect.js';
// The dashboard's period: one calendar month (this one, or one picked), a rolling window, the year
// so far, several months picked together, or a date range. It lives in the URL.
const PERIOD_OPTIONS = [
  { value: 'mtd', label: 'מתחילת החודש' },
  { value: 'm1', label: 'חודש אחרון', hint: '30 יום אחורה' },
  { value: 'm3', label: '3 חודשים אחרונים' },
  { value: 'ytd', label: 'מתחילת השנה' },
  { value: 'y1', label: 'שנה אחרונה', hint: '12 חודשים' },
  { value: 'month', label: 'חודש מסוים…', sepBefore: true },
  { value: 'months', label: 'כמה חודשים יחד…' },
  { value: 'range', label: 'טווח תאריכים…' },
];
const PRESET = new Set(['m1', 'm3', 'ytd', 'y1']);
function pickPeriod(p = {}) {
  if (PRESET.has(p.period)) return { period: p.period };
  if (p.months) return { months: String(p.months) };
  if (p.from || p.to) return { ...(p.from ? { from: p.from } : {}), ...(p.to ? { to: p.to } : {}) };
  if (p.month) return { month: p.month };
  return {};
}
const periodKey = (q) => (q.period || (q.months ? 'months' : q.from || q.to ? 'range' : q.month ? 'month' : 'mtd'));
/** Name of a longer period, for sentences and the header. */
function periodName(sm) {
  const p = sm.period || {};
  switch (p.kind) {
    case 'm1': return 'החודש האחרון';
    case 'm3': return '3 החודשים האחרונים';
    case 'y1': return 'השנה האחרונה';
    case 'ytd': return `${p.from.slice(0, 4)} עד היום`;
    case 'months': return monthsText(p.months);
    default: return `${dateLong(p.from)} – ${dateLong(p.to)}`;
  }
}
const prevPeriodName = (sm) => (sm.period?.kind === 'months' ? 'אותם חודשים בשנה הקודמת' : 'התקופה הקודמת');
/** Transactions behind a figure: the same month, months or dates. */
function txOf(sm, extra = {}) {
  if (sm.mode !== 'period') return { month: sm.month, ...extra };
  if (sm.period.kind === 'months') return { months: sm.period.months.join(','), ...extra };
  return { from: sm.period.from, to: sm.period.to, ...extra };
}

const fmtWeekday = new Intl.DateTimeFormat('he-IL', { weekday: 'long' });
const DEFAULT_CATS = 6;   // categories in view; the others fold into "כל השאר" so the rows still add up

/** Time-of-day greeting. No name: Finora does not know it. */
function greeting(d = new Date()) {
  const hr = d.getHours();
  if (hr >= 5 && hr < 12) return 'בוקר טוב';
  if (hr >= 12 && hr < 17) return 'צהריים טובים';
  if (hr >= 17 && hr < 22) return 'ערב טוב';
  return 'לילה טוב';
}

/** "ספטמבר, אוקטובר ונובמבר" */
function monthsList(ms) {
  const names = ms.map((m) => monthName(m));
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} ו${names[names.length - 1]}`;
}

export function mountOverview(container, params) {
  let q = pickPeriod(params);
  // Coming back to the overview without a period keeps the month that was on screen.
  if (!Object.keys(q).length && state.month && state.month !== todayIso().slice(0, 7)) q = { month: state.month };
  let month = q.month || null;
  let ctrl = null;
  const offs = [];

  const view = h('div', { class: 'ov' });
  container.replaceChildren(view);
  // The two charts of the bank and the cards keep their own months and load when "לאורך זמן" opens.
  const trends = positionTrends();

  async function load() {
    ctrl?.abort();
    ctrl = new AbortController();
    const signal = ctrl.signal;
    renderSkeleton();
    const soft = (p) => p.catch((e) => { if (e.name === 'AbortError') throw e; return { error: e }; });
    const isPeriod = Boolean(q.period || q.months || q.from || q.to);
    const isNow = !isPeriod && (!month || month === todayIso().slice(0, 7));
    let summary, pos = null, checks = null;
    try {
      [summary, pos, checks] = await Promise.all([
        api.summary(isPeriod ? q : (month || undefined), { signal }),
        // The ledger and the checks are about today: only with the running month.
        isNow ? soft(api.position(undefined, { signal })) : null,
        !isNow && !isPeriod ? soft(api.checks(month, { signal })) : null,
      ]);
    } catch (e) {
      if (e.name === 'AbortError') return;
      mount(view, header(null), h('div', { class: 'page ov-pad' }, errorState('לא הצלחנו לטעון את הסקירה', e.message, load)));
      return;
    }
    if (signal.aborted) return;
    if (summary.mode !== 'period') { month = summary.month; state.month = month; }
    state.availableMonths = summary.availableMonths || [];
    rememberMerchants((summary.topMerchants || []).map((m) => m.description));
    setWhere('overview', summary.mode === 'period' ? periodName(summary) : monthLabel(summary.month));
    render(summary, pos, checks);
  }

  /* ---------- header: greeting, the ONE period control of the screen, sync ---------- */
  function header(summary) {
    const now = new Date();
    const months = summary?.availableMonths || state.availableMonths || [];
    const m = month || summary?.month;
    return pageHead(greeting(now), `${fmtWeekday.format(now)}, ${dateLong(todayIso())}`,
      summary ? h('div', { class: 'ov-period' },
        periodPicker(summary, months),
        periodKey(q) === 'month' ? monthStepper({ month: m, months, onChange: (x) => go('overview', { month: x }) }) : null) : null,
      syncLine());
  }

  function periodPicker(summary, months) {
    const key = periodKey(q);
    const shortFor = {
      months: q.months ? monthsText(q.months.split(',')) : null,
      range: q.from || q.to ? `${q.from ? dateShort(q.from) : 'ההתחלה'} – ${q.to ? dateShort(q.to) : 'היום'}` : null,
    };
    const box = selectBox({
      label: 'תקופה בסקירה', icon: 'calendar', className: 'ov-pbox',
      options: PERIOD_OPTIONS.map((o) => (shortFor[o.value] ? { ...o, short: shortFor[o.value] } : o)),
      value: key,
      onChange: (v) => {
        if (v === 'mtd') { state.month = null; go('overview', {}); }
        else if (PRESET.has(v)) go('overview', { period: v });
        else if (v === 'month') go('overview', { month: summary?.mode !== 'period' && summary?.month ? summary.month : (months[0] || todayIso().slice(0, 7)) });
        else if (v === 'months') {
          box.setValue(key);
          const sel = q.months ? q.months.split(',') : q.month ? [q.month] : [];
          openMonthsPicker(box.el, {
            available: months, selected: sel, title: 'אילו חודשים להציג',
            onApply: (ms) => go('overview', ms.length === 1 ? { month: ms[0] } : { months: ms.join(',') }),
          });
        } else if (v === 'range') { box.setValue(key); openRange(box); }
      },
    });
    return box.el;
  }

  function openRange(box) {
    const months = state.availableMonths || [];
    const oldest = months.length ? months[months.length - 1] : null;
    const err = h('p', { class: 'error-text', role: 'alert' });
    const cal = rangeCalendar({ from: q.from || '', to: q.to || '', min: oldest ? `${oldest}-01` : '', max: todayIso(), onChange: () => { err.textContent = ''; } });
    const apply = h('button', { class: 'btn primary small', type: 'button' }, 'הצגה');
    const cancel = h('button', { class: 'btn ghost small', type: 'button' }, 'ביטול');
    const pop = openPopover(box.el, {
      label: 'טווח תאריכים', className: 'range-pop',
      content: [h('h2', { class: 'pop-title' }, 'טווח תאריכים'), cal.el, err, h('div', { class: 'pop-actions' }, apply, cancel)],
    });
    apply.addEventListener('click', () => {
      const v = cal.value();
      if (!v.from && !v.to) { err.textContent = 'צריך לבחור בלוח לפחות תאריך אחד.'; cal.focusGrid(); return; }
      pop.close(true);
      go('overview', { ...(v.from ? { from: v.from } : {}), ...(v.to ? { to: v.to } : {}) });
    });
    cancel.addEventListener('click', () => pop.close());
  }

  function renderSkeleton() {
    const sk = (hgt) => h('div', { class: 'sk', style: { height: hgt, borderRadius: '24px' } });
    mount(view, header(null), h('div', { class: 'page ov-pad', 'aria-busy': 'true' },
      h('span', { class: 'sr-only', role: 'status' }, 'טוען את הסקירה…'),
      h('div', { class: 'ov-top' }, sk('340px'), sk('340px')), sk('220px')));
  }

  function render(sm, pos, checks) {
    const P = sm.mode === 'period';
    const now = !P && sm.isCurrentMonth;
    let top;
    let below = null;
    if (now) {
      const side = pos && !pos.error ? ledgerCard(pos, { normalIncome: sm.normal?.income })
        : h('section', { class: 'panel' }, h('p', { class: 'empty-line' }, `לא הצלחנו לטעון את מצב הבנק. ${pos?.error?.message || ''}`));
      // the month and what to check in the wide column, the bank ledger (long, row by row) beside them
      top = h('div', { class: 'ov-top' },
        h('div', { class: 'ov-main' }, monthCard(sm), checksPanel(pos?.checks, { error: pos?.error || null })), side);
    } else if (!P) {
      // a month that ended: its own checks, full width under the card (the ledger is about today)
      top = h('div', { class: 'ov-top one' }, monthCard(sm));
      below = checksPanel(checks?.error ? null : checks, { error: checks?.error || null, when: monthLabel(sm.month) });
    } else {
      top = h('div', { class: 'ov-top one' }, monthCard(sm));
    }
    // a category named by one of the checks in view is always a row of the table under it
    const inView = ((now ? pos?.checks : checks)?.main || []).slice(0, 3);
    const flagged = new Set(inView.map((i) => i.category || i.action?.filter?.category).filter(Boolean));
    mount(view, header(sm), h('div', { class: 'page ov-pad' },
      noDataNotice(sm),
      top, below,
      h('div', { class: 'ov-row ov-where' }, categoriesPanel(sm, flagged), merchantsPanel(sm)),
      overTime(sm)));
  }

  /** Live slot: repainted on sync/reference events so "sync now" turns into "syncing…" and then into the result. */
  let noticeSlot = null, noticeSm = null;
  function noDataNotice(sm) {
    noticeSm = sm;
    noticeSlot = h('div', { class: 'notice-slot' });
    paintNotice();
    return noticeSlot;
  }
  function paintNotice() {
    if (!noticeSlot || !noticeSm) return;
    const n = noticeContent(noticeSm);
    noticeSlot.replaceChildren(...(n ? [n] : []));
  }

  /** Connected but nothing pulled yet: say why, and what to do. */
  function noticeContent(sm) {
    // Demo: say so where the numbers are, with the one next step (connecting a real account).
    if (state.status?.demoMode) {
      return h('div', { class: 'notice demo-notice', role: 'note' },
        h('span', null, 'אלה נתוני הדגמה, לא הכסף שלך. כשתחבר בנק או כרטיס, ההדגמה תיסגר והסקירה תתמלא בנתונים שלך.'),
        h('button', { class: 'btn small primary', type: 'button', onclick: () => openConnectDialog() }, icon('plus'), 'חיבור חשבון אמיתי'));
    }
    const empty = !(sm.monthly || []).some((m) => (m.income || 0) > 0 || (m.expenses || 0) > 0) && !(sm.balances?.accounts || []).length;
    if (!empty) return null;
    const failed = state.connections.filter((c) => c.lastStatus === 'error');
    let text, action;
    if (state.sync?.running) text = 'הסנכרון הראשון רץ עכשיו. הנתונים יופיעו כאן כשהוא יסתיים.';
    else if (failed.length) {
      text = `עוד אין נתונים, כי הסנכרון נכשל: ${failed[0].lastError || 'שגיאה לא ידועה.'}`;
      action = h('button', { class: 'btn small', type: 'button', onclick: () => go('settings') }, 'לחשבונות');
    } else {
      text = 'עוד אין נתונים. אחרי הסנכרון הראשון הסקירה תתמלא.';
      action = h('button', { class: 'btn small', type: 'button', onclick: () => startSync() }, icon('sync'), 'סנכרן עכשיו');
    }
    return h('div', { class: ['notice', failed.length && !state.sync?.running ? 'bad' : null], role: 'status' }, h('span', null, text), action);
  }

  /* ---------- 1. the month in one card (the coral hero) ---------- */
  // Whole shekels, and the difference is taken from the rounded figures: what is on screen adds up.
  function monthCard(sm) {
    const t = sm.totals || {};
    const P = sm.mode === 'period';
    const now = !P && sm.isCurrentMonth;
    const inc = Math.round(t.income || 0);
    const exp = Math.round(t.expenses || 0);
    const net = inc - exp;
    const n = !P ? sm.normal : null;
    const dated = P && PRESET.has(sm.period?.kind) ? `${dateShort(sm.period.from)} עד ${dateShort(sm.period.to)}` : null;
    const tag = P
      ? [periodName(sm), dated, sm.days === 1 ? 'יום אחד' : `${intText(sm.days)} ימים`].filter(Boolean).join(' · ')
      : now
        ? `${monthName(sm.month)} · יום ${intText(sm.dayOfMonth)} מתוך ${intText(sm.daysInMonth)}`
        : `${monthLabel(sm.month)} · חודש שהסתיים`;
    const stat = (ico, k, v, cls) => h('div', { class: ['hero-stat', cls] }, h('dt', null, h('span', { class: 'hs-ico' }, icon(ico)), k), h('dd', null, v));
    return h('section', { class: 'hero calm ov-month', 'aria-labelledby': 'hero-h' },
      h('div', { class: 'hero-main' },
        h('p', { class: 'hero-tag' }, h('span', { class: 'hero-tag-dot', 'aria-hidden': 'true' }), tag),
        h('h2', { class: 'hero-label', id: 'hero-h' }, P ? 'יצא בתקופה' : now ? 'יצא עד היום' : `יצא ב${monthName(sm.month)}`),
        h('p', { class: 'hero-figure' }, money(exp, { decimals: 0 })),
        h('p', { class: 'hero-sentence' }, verdict(sm, exp)),
        now ? forecastSentence(sm) : null,
        !P && !now && n ? incomeSentence(inc, n) : null,
        h('dl', { class: 'hero-stats' },
          stat('arrowDownIn', P ? 'נכנס בתקופה' : now ? 'נכנס עד היום' : 'נכנס', money(inc, { decimals: 0 })),
          stat('scale', now ? 'ההפרש עד היום' : net >= 0 ? 'נשאר' : 'יצא יותר ממה שנכנס',
            money(now ? net : Math.abs(net), { sign: now ? 'always' : 'none', decimals: 0 }), net < 0 ? 'neg' : null),
          n ? stat('calendar', 'בחודש רגיל', ['נכנס ', money(n.income, { decimals: 0 }), ' · יוצא ', money(n.expenses, { decimals: 0 })]) : null),
        n ? h('p', { class: 'hero-note' }, `חודש רגיל: הממוצע של ${n.months.length === 1 ? monthName(n.months[0]) : monthsList(n.months)}.`) : null,
        h('div', { class: 'hero-actions' },
          h('button', { class: 'pill-solid', type: 'button', onclick: () => go('transactions', txOf(sm, { kind: 'spending' })) },
            P ? 'לכל ההוצאות בתקופה' : `לכל ההוצאות של ${monthName(sm.month)}`, icon('chevron')),
          h('button', { class: 'pill-ghost', type: 'button', onclick: () => go('transactions', txOf(sm, { kind: 'income' })) }, 'ההכנסות'))));
  }

  /** How far from usual, in shekels. Under 5% (and under 150 ₪) is "as usual": no false alarm, no false calm. */
  const gapOf = (value, usual) => {
    const d = Math.round(value) - Math.round(usual);
    return Math.abs(d) <= Math.max(150, Math.abs(usual) * 0.05) ? 0 : d;
  };
  const moreLess = (d, tail) => h('strong', { class: d > 0 ? 'up' : 'down' },
    h('span', { class: 'dir-ico', 'aria-hidden': 'true' }, icon(d > 0 ? 'arrowUp' : 'arrowDown')), money(Math.abs(d), { decimals: 0 }), ` ${d > 0 ? 'יותר' : 'פחות'} ${tail}`);

  /** The one sentence of the card: this time against the same time in a normal month (or the period before). */
  function verdict(sm, exp) {
    const t = sm.totals || {};
    if (sm.mode === 'period') {
      if (!isNum(t.prevExpenses)) return `אין מספיק נתונים על ${prevPeriodName(sm)} כדי להשוות.`;
      const inPrev = sm.period?.kind === 'months' ? 'באותם חודשים בשנה הקודמת' : 'בתקופה הקודמת';
      const d = gapOf(exp, t.prevExpenses);
      const ref = [' (', money(t.prevExpenses, { decimals: 0 }), ').'];
      return d === 0 ? [h('strong', null, `בערך כמו ${inPrev}`), ...ref] : [moreLess(d, `מאשר ${inPrev}`), ...ref];
    }
    const n = sm.normal;
    if (!n) return 'עוד אין חודש מלא של נתונים להשוות אליו.';
    if (!sm.isCurrentMonth) {
      const d = gapOf(exp, n.expenses);
      const ref = [' בשלושת החודשים שלפניו יצאו בממוצע ', money(n.expenses, { decimals: 0 }), ' בחודש.'];
      return d === 0 ? [h('strong', null, 'כמו חודש רגיל.'), ...ref] : [moreLess(d, 'מחודש רגיל.'), ...ref];
    }
    const d = gapOf(exp, n.expensesToDate);
    const ref = [` עד ה-${intText(sm.dayOfMonth)} בחודש רגיל יוצאים `, money(n.expensesToDate, { decimals: 0 }), '.'];
    return d === 0 ? [h('strong', null, 'כרגיל לשלב הזה של החודש.'), ...ref] : [moreLess(d, 'מהרגיל לשלב הזה של החודש.'), ...ref];
  }

  /** A month that ended: income far from a normal month gets its own sentence. */
  function incomeSentence(inc, n) {
    const d = gapOf(inc, n.income);
    if (d === 0) return null;
    return h('p', { class: 'hero-forecast' }, 'נכנסו ', money(Math.abs(d), { decimals: 0 }), ` ${d > 0 ? 'יותר' : 'פחות'} מחודש רגיל (`, money(n.income, { decimals: 0 }), ').');
  }

  /** Where the month is heading: what went out, what is known to come, and the usual rest of a month. */
  function forecastSentence(sm) {
    const f = sm.forecast;
    if (!f || !isNum(f.projectedExpenses)) return h('p', { class: 'hero-forecast' }, 'הערכה לסוף החודש תופיע אחרי כמה ימים של נתונים.');
    const n = sm.normal;
    const out = ['עד סוף החודש צפויים לצאת בערך ', money(f.projectedExpenses, { decimals: 0 })];
    if (n) {
      const d = gapOf(f.projectedExpenses, n.expenses);
      out.push(d === 0 ? ', בערך כמו חודש רגיל.' : [': ', money(Math.abs(d), { decimals: 0 }), ` ${d > 0 ? 'יותר' : 'פחות'} מחודש רגיל.`]);
    } else out.push('.');
    return h('p', { class: 'hero-forecast' }, out);
  }

  /* ---------- 4. where the money went ---------- */
  function categoriesPanel(sm, flagged = new Set()) {
    const P = sm.mode === 'period';
    const now = !P && sm.isCurrentMonth;
    const cats = sm.byCategory || [];
    const total = Math.round(sm.totals?.expenses || 0);
    // What each category is weighed against: the same days of a normal month, a normal month, or the period before.
    const usual = (c) => (P ? c.prevAmount : now ? c.avgToDate : c.avg3m);
    const scaleMax = Math.max(1, ...cats.map((c) => Math.max(c.amount || 0, isNum(usual(c)) ? usual(c) : 0)));
    // Whole shekels that add up to the total: the smallest categories take the rounding.
    const amt = new Map(cats.map((c) => [c.category, Math.round(c.amount || 0)]));
    let off = total - [...amt.values()].reduce((s, v) => s + v, 0);
    for (let i = cats.length - 1; i >= 0 && off !== 0; i -= 1) {
      const k = cats[i].category;
      const step = Math.sign(off);
      if (amt.get(k) + step < 0) continue;
      amt.set(k, amt.get(k) + step);
      off -= step;
    }
    let expanded = false;
    const tbody = h('tbody');
    const tfoot = h('tfoot');
    const fill = () => {
      const all = expanded || cats.length <= DEFAULT_CATS + 1;
      const shown = all ? cats : cats.filter((c, i) => i < DEFAULT_CATS || flagged.has(c.category));
      const rest = all ? [] : cats.filter((c, i) => i >= DEFAULT_CATS && !flagged.has(c.category));
      tbody.replaceChildren(...shown.map((c) => catRow(c, total, scaleMax, sm, usual(c), amt.get(c.category))));
      const restRow = rest.length ? (() => {
        const sum = rest.reduce((s, c) => s + amt.get(c.category), 0);
        const btn = h('button', { class: 'link', type: 'button', onclick: () => { expanded = true; fill(); } }, `כל השאר: עוד ${intText(rest.length)} קטגוריות`);
        return h('tr', { class: 'cat-rest' }, h('td', { class: 'cat-cell' }, btn), h('td', { class: 'bar-cell' }), h('td', { class: 'num-col' }, money(sum, { decimals: 0 })), h('td'));
      })() : null;
      tfoot.replaceChildren(...[restRow,
        h('tr', { class: 'cat-total' }, h('th', { scope: 'row' }, 'סה״כ'), h('td', { class: 'bar-cell' }), h('td', { class: 'num-col' }, money(total, { decimals: 0 })),
          h('td', null, expanded && cats.length > DEFAULT_CATS + 1 ? h('button', { class: 'link', type: 'button', onclick: () => { expanded = false; fill(); } }, 'הצג פחות') : null))].filter(Boolean));
    };
    fill();
    const cmpHead = P ? 'מול התקופה הקודמת' : now ? `מול הרגיל עד ה-${intText(sm.dayOfMonth)}` : 'מול חודש רגיל';
    return h('section', { class: 'panel cat-panel', 'aria-labelledby': 'cat-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'cat-h' }, 'לאן הלך הכסף'),
        h('span', { class: 'sub' }, P ? periodName(sm) : now ? `${monthName(sm.month)} עד היום` : monthLabel(sm.month))),
      cats.length ? h('table', { class: 'grid-table cat-table' },
        h('thead', null, h('tr', null, h('th', null, 'קטגוריה'), h('th', { class: 'bar-cell' }, h('span', { class: 'sr-only' }, 'הסכום מול הרגיל')), h('th', { class: 'num-col' }, 'סכום'), h('th', null, cmpHead))),
        tbody, tfoot) : h('p', { class: 'empty-line' }, P ? 'אין הוצאות בתקופה הזו.' : 'אין הוצאות בחודש הזה.'));
  }

  function catRow(c, total, scaleMax, sm, usual, shownAmount) {
    const share = total > 0 ? (c.amount / total) * 100 : 0;
    const open = () => go('transactions', txOf(sm, { category: c.category }));
    const w = Math.max(0.6, Math.min(100, ((c.amount || 0) / scaleMax) * 100));
    const tick = isNum(usual) && usual > 0 ? Math.min(100, (usual / scaleMax) * 100) : null;
    // "אחר" always says what is inside it, and offers to sort it out.
    const inside = c.category === 'other' && c.top?.length
      ? h('span', { class: 'cat-inside' }, 'בעיקר: ', c.top.map((m, i) => [i ? ', ' : '', h('bdi', null, m.description)]),
        h('span', { class: 'cat-sort' }, 'לחיצה פותחת את התנועות כדי לשייך אותן לקטגוריה'))
      : null;
    const tr = h('tr', { tabindex: '0', title: `תנועות בקטגוריה ${c.name}` },
      h('td', { class: 'cat-cell' }, h('span', { class: 'cat-name' }, h('span', { class: 'swatch', style: { background: c.color || 'var(--ink-4)' } }), c.name || ''),
        h('span', { class: 'cat-count' }, h('bdi', { class: 'num' }, `${share < 1 && share > 0 ? '<1' : Math.round(share)}%`), ' מההוצאות · ', c.count === 1 ? 'עסקה אחת' : `${intText(c.count)} עסקאות`),
        inside),
      h('td', { class: 'bar-cell', 'aria-hidden': 'true' },
        h('span', { class: 'cat-bar' },
          h('span', { class: 'fill', style: { width: `${w}%`, '--c': c.color || 'var(--ink-3)' } }),
          tick !== null ? h('span', { class: 'avg', style: { insetInlineStart: `${tick}%` } }) : null)),
      h('td', { class: 'num-col' }, money(shownAmount ?? c.amount, { decimals: 0 })),
      h('td', null, vsUsual(c, usual, sm)));
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    return tr;
  }

  /** A category against its usual, in shekels: "230 ₪ יותר", with the usual figure under it. */
  function vsUsual(c, usual, sm) {
    const P = sm.mode === 'period';
    const now = !P && sm.isCurrentMonth;
    if (P && sm.totals?.prevExpenses == null) return h('span', { class: 'delta same' }, h('span', { class: 'delta-main' }, 'אין להשוואה'));
    if (!P && !sm.normal) return h('span', { class: 'delta same' }, h('span', { class: 'delta-main' }, 'אין עדיין להשוואה'));
    const k = P ? 'קודם: ' : now ? `בדרך כלל עד ה-${intText(sm.dayOfMonth)}: ` : 'בדרך כלל: ';
    if (!isNum(usual) || usual <= 0) return h('span', { class: 'delta new' }, h('span', { class: 'delta-main' }, P ? 'חדש בתקופה' : now ? 'בדרך כלל אין עד עכשיו' : 'חדש החודש'));
    const note = h('span', { class: 'delta-avg' }, k, money(usual, { decimals: 0 }));
    const d = Math.round(c.amount) - Math.round(usual);
    // A bill that comes every second month moves the category by itself: the gap in shekels, in a
    // neutral colour, and the plain reason (which bill, and whether it came this time).
    const bi = c.bimonthly;
    if (bi) {
      const why = P ? (bi.charged ? 'חיוב דו-חודשי אחד יותר: ' : 'חיוב דו-חודשי אחד פחות: ')
        : bi.charged ? 'כולל חיוב דו-חודשי: ' : now ? 'החיוב הדו-חודשי עוד לא ירד החודש: ' : 'בלי החיוב הדו-חודשי: ';
      const gap = Math.abs(d) <= Math.max(50, usual * 0.1) ? 'כרגיל' : [money(Math.abs(d), { decimals: 0 }), d > 0 ? ' יותר' : ' פחות'];
      return h('span', { class: 'delta same' }, h('span', { class: 'delta-main' }, gap),
        h('span', { class: 'delta-why' }, why, h('bdi', null, bi.name)), note);
    }
    if (Math.abs(d) <= Math.max(50, usual * 0.1)) return h('span', { class: 'delta same' }, h('span', { class: 'delta-main' }, 'כרגיל'), note);
    const up = d > 0;
    return h('span', { class: ['delta', up ? 'up' : 'down'] },
      h('span', { class: 'delta-main' }, icon(up ? 'arrowUp' : 'arrowDown'), money(Math.abs(d), { decimals: 0 }), up ? ' יותר' : ' פחות'), note);
  }

  function merchantsPanel(sm) {
    const ms = (sm.topMerchants || []).slice(0, 8);
    const max = Math.max(1, ...ms.map((m) => m.amount || 0));
    return h('section', { class: 'panel', 'aria-labelledby': 'mer-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'mer-h' }, 'איפה הוצאת הכי הרבה')),
      ms.length ? h('ol', { class: 'rows mer-list' }, ms.map((m) => h('li', null,
        h('button', { type: 'button', class: 'row-btn mer-row', onclick: () => go('transactions', txOf(sm, { q: m.description })) },
          avatarOf(m.description),
          h('span', { class: 'mer-name' }, h('span', { class: 'mer-line' }, h('bdi', null, m.description || ''), h('span', { class: 'mer-count' }, m.count === 1 ? 'פעם אחת' : `${intText(m.count)} פעמים`)),
            h('span', { class: 'mer-bar', 'aria-hidden': 'true' }, h('span', { style: { width: `${Math.max(1, ((m.amount || 0) / max) * 100)}%` } }))),
          h('span', { class: 'amt-r' }, money(m.amount, { decimals: 0 }))))))
        : h('p', { class: 'empty-line' }, sm.mode === 'period' ? 'אין בתי עסק בתקופה הזו.' : 'אין עדיין בתי עסק בחודש הזה.'));
  }

  /* ---------- 5. over time: closed by default, remembered ---------- */
  function overTime(sm) {
    const body = h('div', { class: 'ov-deep-body', id: 'ov-deep' });
    let isOpen = getPref('ovDeep', false);
    const toggle = h('button', { class: 'ov-deep-toggle', type: 'button', 'aria-controls': 'ov-deep' });
    const paint = () => {
      toggle.setAttribute('aria-expanded', String(isOpen));
      mount(toggle, h('span', { class: 'odt-t' }, 'לאורך זמן'),
        h('span', { class: 'odt-s' }, 'יתרת הבנק יום אחר יום, חיובי האשראי לפי חודש, הכנסות מול הוצאות ב-12 החודשים האחרונים'),
        icon('chevronDown', isOpen ? 'odt-ico open' : 'odt-ico'));
      body.hidden = !isOpen;
      if (isOpen && !body.childElementCount) {
        mount(body, trends.el,
          h('div', { class: 'ov-row' },
            chartPanel({
              title: 'הכנסות מול הוצאות',
              sub: '12 החודשים האחרונים, הישן מימין. לחיצה על חודש פותחת אותו',
              className: 'ov-months',
              legend: legend([['k-in', 'הכנסות'], ['k-out', 'הוצאות']]),
              chart: monthlyChart({ monthly: sm.monthly || [], selected: sm.mode === 'period' ? null : sm.month, onPick: (m) => go('overview', { month: m }) }),
            }),
            paceBlock(sm)));
        if (!trends.started) trends.load();
      }
    };
    toggle.addEventListener('click', () => { isOpen = !isOpen; setPref('ovDeep', isOpen); paint(); });
    paint();
    return h('section', { class: 'ov-deep', 'aria-label': 'לאורך זמן' }, toggle, body);
  }

  /** Day by day inside the month (or a short period), against the one before. */
  function paceBlock(sm) {
    if (sm.mode === 'period' && !sm.daily) {
      return chartPanel({
        title: 'חודש אחר חודש בתקופה',
        sub: `הכנסות והוצאות בכל חודש${(sm.periodMonthly || []).length > 1 ? ', הישן מימין' : ''}${(sm.periodMonthly || []).some((m) => m.partial) ? '. חודש שהתקופה מכסה רק חלק ממנו נראה נמוך יותר' : ''}`,
        className: 'pace-panel',
        legend: legend([['k-in', 'הכנסות'], ['k-out', 'הוצאות']]),
        chart: monthlyChart({ monthly: sm.periodMonthly || [], selected: null, onPick: (m) => go('overview', { month: m }) }),
      });
    }
    const P = sm.mode === 'period';
    const now = !P && sm.isCurrentMonth;
    const prevName = P ? prevPeriodName(sm) : monthName(shiftMonth(sm.month, -1));
    const chart = cumulativeChart({
      daily: sm.daily || [], forecast: P ? null : sm.forecast, isCurrentMonth: now, dayOfMonth: P ? sm.days : sm.dayOfMonth,
      nowLabel: P ? 'התקופה' : now ? 'החודש' : monthName(sm.month), prevLabel: prevName, height: 210,
    });
    const body = h('div', { id: 'cum-body' }, chart.el);
    let showTable = false;
    const toggle = h('button', { class: 'btn ghost small', type: 'button', 'aria-controls': 'cum-body', 'aria-pressed': 'false' }, icon('table'), 'טבלה');
    toggle.addEventListener('click', () => {
      showTable = !showTable;
      body.replaceChildren(showTable ? h('div', { class: 'chart-table' }, chart.table) : chart.el);
      toggle.setAttribute('aria-pressed', String(showTable));
    });
    return h('section', { class: 'panel pace-panel', 'aria-labelledby': 'pace-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'pace-h' }, 'ההוצאה יום אחר יום'), h('span', { class: 'grow' }), chart.table ? toggle : null),
      h('p', { class: 'panel-sub' }, `סכום מצטבר, מול ${prevName}`),
      body);
  }

  offs.push(on('data-changed', () => { trends.reload(); load(); }));
  offs.push(on('sync', paintNotice), on('reference', paintNotice));
  load();

  return {
    update(p) {
      const next = pickPeriod(p);
      if (JSON.stringify(next) === JSON.stringify(q)) return;
      q = next; month = q.month || null;
      load();
    },
    destroy() { ctrl?.abort(); offs.forEach((f) => f()); },
    refresh: load,
    prevMonth() { if (!month && periodKey(q) !== 'mtd') return; const cur = month || todayIso().slice(0, 7); const i = state.availableMonths.indexOf(cur); const m = state.availableMonths[i + 1]; if (m) go('overview', { month: m }); },
    nextMonth() { if (!month) return; const i = state.availableMonths.indexOf(month); const m = state.availableMonths[i - 1]; if (i > 0 && m) go('overview', { month: m }); },
  };
}

export { relativeTime };
