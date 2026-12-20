// סקירה: "where do I stand right now, and what do I need to do?" Top to bottom, every fact once:
//  1. three tiles about now: what is in the bank, what has built up on the cards since their last
//     charge, and what came into the bank since the 1st of the month
//  2. the usual monthly income, and the securities portfolio (its own tab has the detail)
//  3. "כדאי לבדוק": ONE list, the biggest money first (position.js checksPanel), beside the bank
//     ledger: every known charge until one date, and what stays (position.js ledgerCard)
//  4. where the money went: categories against the same days of a normal month, and the biggest merchants
// A month is counted as the money moves: bank rows from the 1st, card rows by the cycle that bills
// them (from the card's charge day; see server/analytics.js "The card cycle").
// "A normal month" has one meaning on this screen: the average of the three full months before (summary.normal).
// A month that ended, or a longer period, shows one card about that time, then 3 (a month only) and 4.
import { h, icon, mount, avatarOf } from '../dom.js';
import { api } from '../api.js';
import { state, rememberMerchants, on } from '../store.js';
import { go } from '../router.js';
import { setWhere } from '../shell.js';
import { startSync } from '../sync.js';
import {
  isNum, money, monthLabel, monthName, dateLong, dateShort, relativeTime, intText, todayIso, pctText,
} from '../format.js';
import { syncLine, monthStepper, errorState, pageHead } from './common.js';
import { selectBox } from '../listbox.js';
import { openPopover } from '../layers.js';
import { rangeCalendar } from '../rangecal.js';
import { openMonthsPicker, monthsText } from '../monthpick.js';
import { ledgerCard, checksPanel } from './position.js';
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
/** Transactions behind a figure: the same month (counted as the overview counts it), months or dates. */
function txOf(sm, extra = {}) {
  if (sm.mode !== 'period') return { month: sm.month, ...(sm.cycle ? { cycle: 1 } : {}), ...extra };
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

  async function load() {
    ctrl?.abort();
    ctrl = new AbortController();
    const signal = ctrl.signal;
    renderSkeleton();
    const soft = (p) => p.catch((e) => { if (e.name === 'AbortError') throw e; return { error: e }; });
    const isPeriod = Boolean(q.period || q.months || q.from || q.to);
    const isNow = !isPeriod && (!month || month === todayIso().slice(0, 7));
    let summary, pos = null, checks = null, sec = null;
    try {
      [summary, pos, checks, sec] = await Promise.all([
        api.summary(isPeriod ? q : (month || undefined), { signal }),
        // The balances, the ledger, the checks and the portfolio are about today: only with the running month.
        isNow ? soft(api.position(undefined, { signal })) : null,
        !isNow && !isPeriod ? soft(api.checks(month, { signal })) : null,
        isNow ? soft(api.securities({ signal })) : null,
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
    render(summary, pos, checks, sec);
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
      h('div', { class: 'ov-tiles' }, sk('230px'), sk('230px'), sk('230px')), h('div', { class: 'ov-top' }, sk('300px'), sk('300px'))));
  }

  function render(sm, pos, checks, sec) {
    const P = sm.mode === 'period';
    const now = !P && sm.isCurrentMonth;
    let top;
    let below = null;
    if (now) {
      const ok = pos && !pos.error ? pos : null;
      const side = ok ? ledgerCard(pos, { normalIncome: sm.normal?.income })
        : h('section', { class: 'panel' }, h('p', { class: 'empty-line' }, `לא הצלחנו לטעון את מצב הבנק. ${pos?.error?.message || ''}`));
      // now, in three tiles; under them what usually comes in and the portfolio; then what to check
      // in the wide column, the bank ledger (long, row by row) beside it
      top = [
        h('div', { class: 'ov-tiles' }, bankTile(ok), cardsTile(ok, sm), incomeTile(sm)),
        h('div', { class: 'ov-tiles two' }, usualIncomeTile(sm), securitiesTile(sec)),
        h('div', { class: 'ov-top' }, h('div', { class: 'ov-main' }, checksPanel(pos?.checks, { error: pos?.error || null })), side),
      ];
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
      h('div', { class: 'ov-row ov-where' }, categoriesPanel(sm, flagged), merchantsPanel(sm))));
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

  /* ---------- 1. now: the bank, the cards, what came in ---------- */
  const tileHead = (id, ico, label) => h('h2', { class: 'tile-k', id }, h('span', { class: 'tile-ico', 'aria-hidden': 'true' }, icon(ico)), label);
  const tileRows = (rows) => (rows.length ? h('ul', { class: 'tile-rows' }, rows) : null);

  /** What is in the bank right now: the headline of the screen. */
  function bankTile(pos) {
    const b = pos?.bank;
    if (!b?.hasData) {
      return h('section', { class: 'tile hero tile-hero', 'aria-labelledby': 'tb-h' }, tileHead('tb-h', 'bank', 'בחשבון הבנק עכשיו'),
        h('p', { class: 'tile-s' }, pos ? 'אין עדיין חשבון בנק מחובר.' : 'לא הצלחנו לטעון את יתרת הבנק.'),
        pos ? h('div', { class: 'tile-foot' }, h('button', { class: 'pill-solid', type: 'button', onclick: () => go('settings', { add: 1 }) }, icon('plus'), 'חיבור חשבון בנק')) : null);
    }
    const accounts = b.accounts || [];
    const after = pos.cards?.hasData && isNum(pos.afterCards) ? pos.afterCards : null;
    return h('section', { class: 'tile hero tile-hero', 'aria-labelledby': 'tb-h' }, tileHead('tb-h', 'bank', 'בחשבון הבנק עכשיו'),
      h('p', { class: ['tile-v', b.current < 0 ? 'neg' : null] }, money(b.current, { decimals: 0, sign: b.current < 0 ? 'negative' : 'none' })),
      h('p', { class: 'tile-s' }, b.asOf ? `עודכן ${relativeTime(b.asOf)}` : 'לפי הסנכרון האחרון'),
      accounts.length > 1 ? tileRows(accounts.map((a) => h('li', null, h('bdi', { class: 'tr-n' }, a.name), h('span', { class: 'tr-v' }, money(a.balance, { decimals: 0 }))))) : null,
      after !== null ? h('p', { class: 'tile-foot tile-line' }, 'אחרי חיובי האשראי שנצברו: ',
        h('strong', null, money(after, { decimals: 0, sign: after < 0 ? 'negative' : 'none' }))) : null);
  }

  /** What has built up on the cards since each one's last charge: the bill that is on its way. */
  function cardsTile(pos, sm) {
    const c = pos?.cards;
    if (!c?.hasData) {
      return h('section', { class: 'tile panel', 'aria-labelledby': 'tc-h' }, tileHead('tc-h', 'card', 'נצבר בכרטיסי האשראי'),
        h('p', { class: 'tile-s' }, pos ? 'אין עדיין כרטיס אשראי מחובר.' : 'לא הצלחנו לטעון את חיובי האשראי.'));
    }
    const cyc = new Map((sm.cycle?.cards || []).map((x) => [x.accountId, x]));
    const cards = c.cards || [];
    const one = cards.length === 1 ? cyc.get(cards[0].id) : null;
    const since = sm.cycle?.sameDay || one ? `מאז החיוב האחרון, ב-${dateShort((one || sm.cycle).from)}` : 'מאז החיוב האחרון של כל כרטיס';
    const row = (card) => {
      const k = cyc.get(card.id);
      const when = [k ? `מ-${dateShort(k.from)}` : null, card.nextChargeDate ? `יירד ב-${dateShort(card.nextChargeDate)}` : null].filter(Boolean).join(' · ');
      return h('li', null, h('button', { type: 'button', class: 'tr-btn', title: 'התנועות שנצברו בכרטיס',
        onclick: () => go('transactions', { month: sm.month, ...(sm.cycle ? { cycle: 1 } : {}), accountId: card.id }) },
      h('span', { class: 'tr-n' }, h('bdi', null, card.name), when ? h('span', { class: 'tr-s' }, when) : null),
      h('span', { class: 'tr-v' }, money(card.current, { decimals: 0 }))));
    };
    const usual = isNum(c.average) && c.averageMonths
      ? h('p', { class: 'tile-foot tile-line' }, 'חיוב חודשי רגיל: ', h('strong', null, money(c.average, { decimals: 0 })),
        ` (ממוצע ${c.averageMonths === 1 ? 'של חודש אחד' : `של ${intText(c.averageMonths)} חודשים`})`) : null;
    return h('section', { class: 'tile panel', 'aria-labelledby': 'tc-h' }, tileHead('tc-h', 'card', 'נצבר בכרטיסי האשראי'),
      h('p', { class: 'tile-v' }, money(c.current, { decimals: 0 })),
      h('p', { class: 'tile-s' }, since),
      tileRows(cards.map(row)), usual);
  }

  /** What came into the bank since the 1st of the month, row by row. */
  function incomeTile(sm) {
    const inc = sm.income || { items: [], count: 0 };
    const total = Math.round(sm.totals?.income || 0);
    const n = sm.normal;
    const items = inc.items.slice(0, 3);
    const more = inc.count - items.length;
    return h('section', { class: 'tile panel', 'aria-labelledby': 'ti-h' }, tileHead('ti-h', 'arrowDownIn', `נכנס לחשבון מאז ${dateShort(`${sm.month}-01`)}`),
      h('p', { class: 'tile-v gain' }, money(total, { decimals: 0 })),
      h('p', { class: 'tile-s' }, n ? ['בחודש רגיל נכנסים עד ה-', intText(sm.dayOfMonth), ': ', money(n.incomeToDate, { decimals: 0 })] : 'עוד אין חודש מלא להשוות אליו'),
      items.length ? tileRows([
        ...items.map((x) => h('li', null, h('span', { class: 'tr-n' }, h('bdi', null, x.description), h('span', { class: 'tr-s' }, dateShort(x.date))), h('span', { class: 'tr-v' }, money(x.amount, { decimals: 0 })))),
        more > 0 ? h('li', { class: 'tr-more' }, more === 1 ? 'ועוד הכנסה אחת' : `ועוד ${intText(more)} הכנסות`) : null,
      ].filter(Boolean)) : h('p', { class: 'tile-s' }, 'עוד לא נכנס כסף החודש.'),
      h('div', { class: 'tile-foot' }, h('button', { class: 'link', type: 'button', onclick: () => go('transactions', txOf(sm, { kind: 'income' })) }, 'לכל ההכנסות של החודש')));
  }

  /* ---------- 2. what usually comes in, and the portfolio ---------- */
  function usualIncomeTile(sm) {
    const inc = sm.income || {};
    if (!isNum(inc.average) || !inc.averageMonths) {
      return h('section', { class: 'tile panel tile-wide', 'aria-labelledby': 'tu-h' }, tileHead('tu-h', 'calendar', 'הכנסה חודשית ממוצעת'),
        h('p', { class: 'tile-s' }, 'הממוצע יופיע אחרי חודש מלא אחד של נתונים.'));
    }
    // the full months behind the average, the oldest on the right; the running month is not one of them
    const months = inc.months || [];
    const max = Math.max(1, inc.average, ...months.map((m) => m.income || 0));
    const bars = months.length > 1 ? h('ol', { class: 'inc-bars', 'aria-label': 'ההכנסה בכל חודש' },
      months.map((m) => h('li', null, h('button', { type: 'button', class: 'inc-bar', title: `${monthLabel(m.month)}: ${Math.round(m.income || 0).toLocaleString('he-IL')} ₪`,
        'aria-label': `${monthLabel(m.month)}: ${Math.round(m.income || 0).toLocaleString('he-IL')} שקלים`, onclick: () => go('overview', { month: m.month }) },
      h('span', { class: 'inc-fill', style: { height: `${Math.max(3, ((m.income || 0) / max) * 100)}%` } }),
      h('span', { class: 'inc-m', 'aria-hidden': 'true' }, monthName(m.month).slice(0, 3))))),
      h('li', { class: 'inc-avg', 'aria-hidden': 'true', style: { bottom: `calc(18px + (100% - 18px) * ${inc.average / max})` } })) : null;
    const range = isNum(inc.low) && isNum(inc.high) && inc.averageMonths > 1 && Math.round(inc.low) !== Math.round(inc.high)
      ? [' · בין ', money(inc.low, { decimals: 0 }), ' ל-', money(inc.high, { decimals: 0 })] : null;
    return h('section', { class: 'tile panel tile-wide', 'aria-labelledby': 'tu-h' },
      h('div', { class: 'tile-col' }, tileHead('tu-h', 'calendar', 'הכנסה חודשית ממוצעת'),
        h('p', { class: 'tile-v' }, money(inc.average, { decimals: 0 })),
        h('p', { class: 'tile-s' }, inc.averageMonths === 1 ? 'לפי החודש המלא האחרון' : `ממוצע של ${intText(inc.averageMonths)} החודשים המלאים האחרונים`, range)),
      bars);
  }

  /** The portfolio in one tile; the tab has every security. */
  function securitiesTile(sec) {
    const open = h('button', { class: 'link', type: 'button', onclick: () => go('securities') }, 'לכרטיסיית ניירות הערך');
    const head = tileHead('ts-h', 'chart', 'תיק ניירות הערך עכשיו');
    if (!sec || sec.error) {
      return h('section', { class: 'tile panel', 'aria-labelledby': 'ts-h' }, head,
        h('p', { class: 'tile-s' }, 'לא הצלחנו לטעון את נתוני ניירות הערך.'), h('div', { class: 'tile-foot' }, open));
    }
    if (!sec.hasHoldings && sec.learn?.available && sec.learn.connections.some((c) => !c.ready)) {
      // never connected: say what is missing and where the one step is
      return h('section', { class: 'tile panel', 'aria-labelledby': 'ts-h' }, head,
        h('p', { class: 'tile-s' }, 'שווי התיק והתשואה יופיעו אחרי חיבור חד-פעמי לתיק שבבנק.',
          sec.hasMoves ? ' ההפקדות והמשיכות כבר מחושבות מתנועות החשבון.' : ''),
        h('div', { class: 'tile-foot' }, h('button', { class: 'btn small primary', type: 'button', onclick: () => go('securities') }, 'לחבר את התיק', icon('chevron'))));
    }
    if (!sec.hasHoldings) {
      return h('section', { class: 'tile panel', 'aria-labelledby': 'ts-h' }, head,
        h('p', { class: 'tile-s' }, sec.hasMoves ? 'שווי התיק עוד לא נמשך מהבנק. ההפקדות והמשיכות כבר מחושבות מתנועות החשבון.' : 'עוד לא נמשכו נתוני ניירות ערך מהבנק.'),
        h('div', { class: 'tile-foot' }, open));
    }
    const p = sec.profit;
    const up = p >= 0;
    return h('section', { class: 'tile panel', 'aria-labelledby': 'ts-h' }, head,
      h('p', { class: 'tile-v' }, money(sec.value, { decimals: 0 })),
      h('p', { class: 'tile-s' }, sec.asOf ? `נכון ל-${dateShort(sec.asOf)}` : null),
      isNum(p) ? h('p', { class: 'tile-line' }, up ? 'רווח כולל: ' : 'הפסד כולל: ',
        h('strong', { class: up ? 'gain' : 'loss' }, money(Math.abs(p), { decimals: 0 })),
        isNum(sec.returnPct) ? [' (', h('bdi', { class: 'num' }, `${up ? '+' : '−'}${pctText(sec.returnPct, { digits: 1 })}`), ')'] : null) : null,
      h('div', { class: 'tile-foot' }, open));
  }

  /* ---------- a month that ended, or a period: one card (the coral hero) ---------- */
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
        !P && sm.cycle ? h('p', { class: 'hero-note' }, cycleNote(sm)) : null,
        h('div', { class: 'hero-actions' },
          h('button', { class: 'pill-solid', type: 'button', onclick: () => go('transactions', txOf(sm, { kind: 'spending' })) },
            P ? 'לכל ההוצאות בתקופה' : `לכל ההוצאות של ${monthName(sm.month)}`, icon('chevron')),
          h('button', { class: 'pill-ghost', type: 'button', onclick: () => go('transactions', txOf(sm, { kind: 'income' })) }, 'ההכנסות'))));
  }

  /** How the month's card rows are counted: by the cycle that bills them. */
  function cycleNote(sm) {
    const c = sm.cycle;
    const span = (x) => `${dateShort(x.from)} עד ${dateShort(x.to)}`;
    if (c.sameDay || c.cards.length === 1) return `הבנק מה-1 בחודש, כרטיסי האשראי לפי מחזור החיוב: ${span(c)}.`;
    return `הבנק מה-1 בחודש, כל כרטיס לפי מחזור החיוב שלו: ${c.cards.map((x) => `${x.name} ${span(x)}`).join(', ')}.`;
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
      !P && sm.cycle ? h('p', { class: 'panel-sub' }, cycleNote(sm)) : null,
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

  offs.push(on('data-changed', () => load()));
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
