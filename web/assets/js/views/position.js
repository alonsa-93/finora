// Pieces of the overview that come from GET /api/position (server/position.js):
//  - ledgerCard: the bank balance now, every charge already known to leave the bank until one date,
//    and what will be left. One window, one total: the rows add up to the bottom line.
//  - checksPanel: "כדאי לבדוק", ONE list for the whole screen, the biggest money first, each with what to do.
//  - positionTrends: the bank balance and the card bills over the picked months (two charts).
import { h, icon, sevMark, mount } from '../dom.js';
import { api } from '../api.js';
import { state } from '../store.js';
import { go } from '../router.js';
import { isNum, money, monthLabel, dateLong, dateShort, daysUntil, intText, accountLabel } from '../format.js';
import { chartPanel, legend } from '../charts.js';
import { balanceChart, cardBillChart } from '../charts-position.js';
import { openMonthsPicker, monthsText } from '../monthpick.js';
import { getPref, setPref } from '../prefs.js';

const SPANS = [3, 6, 12];

/** The picked months: a preset span (3 / 6 / 12, the default 6) or months picked one by one. */
function readPick() {
  const p = getPref('posPick', 6);
  if (Array.isArray(p) && p.length) return { months: p };
  return { span: SPANS.includes(p) ? p : 6 };
}
function monthsOf(pick, today) {
  if (pick.months) return pick.months;
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  return Array.from({ length: pick.span }, (_, i) => {
    const t = y * 12 + (m - 1) - (pick.span - 1 - i);
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
  });
}

const open = (filter, title) => {
  const f = { ...filter };
  if (Array.isArray(f.ids)) f.ids = f.ids.join(',');
  if (title) f.from_insight = title;
  go('transactions', f);
};

/* ---------- in the bank, and what will leave it ---------- */
const KIND = { cardCharge: 'חיוב כרטיס, נכון להיום', recurring: 'חיוב קבוע מהבנק', installment: 'תשלום מהבנק' };
const KIND_CARD = { recurring: 'חיוב קבוע בכרטיס', installment: 'תשלום בכרטיס' };
const FOLD_FIXED_OVER = 4;   // more fixed charges than this: the biggest three stay in view, the rest fold
const SHOW_FIXED = 3;
const SHOW_ON_CARDS = 3;

export function ledgerCard(p, { normalIncome = null } = {}) {
  const head = h('div', { class: 'panel-head' }, h('h2', { id: 'led-h' }, 'בבנק, ומה יירד ממנו'));
  const b = p?.bank;
  const L = p?.ledger;
  if (!b?.hasData || !L) {
    const c = p?.cards;
    return h('section', { class: 'panel led', 'aria-labelledby': 'led-h' }, head,
      h('p', { class: 'empty-line' }, 'אין עדיין חשבון בנק מחובר, אז אי אפשר לחשב מה יישאר בו.'),
      c?.hasData ? h('p', { class: 'led-note' }, 'חיובי אשראי שעוד לא ירדו: ', money(c.current, { decimals: 0 }), '.') : null,
      h('div', { class: 'led-actions' }, h('button', { class: 'btn small', type: 'button', onclick: () => go('settings', { add: 1 }) }, icon('plus'), 'חיבור חשבון בנק')));
  }
  // Whole shekels, and the bottom line is worked out from the figures on screen, so the rows add up to it.
  const R = (v) => Math.round(v || 0);
  const after = R(L.start) - L.rows.reduce((s, r) => s + R(r.amount), 0);
  const rowOf = (kinds) => (r) => h('li', { class: 'led-row' },
    h('span', { class: 'led-date' }, dateShort(r.date)),
    h('span', { class: 'led-name' }, accountLabel(r.description, 'led-n'), h('span', { class: 'led-kind' }, kinds[r.kind] || '', ` · ${daysUntil(r.date)}`)),
    h('span', { class: 'led-amt' }, money(-r.amount, { sign: 'negative', decimals: 0 })));
  const row = rowOf(KIND);
  const fold = (list, label, kinds) => h('li', { class: 'led-group' }, h('details', null,
    h('summary', null,
      h('span', { class: 'led-date' }, icon('chevronDown', 'led-chev')),
      h('span', { class: 'led-name' }, h('span', { class: 'led-n' }, label), h('span', { class: 'led-kind' }, 'לחיצה מציגה אותם, עם התאריכים')),
      h('span', { class: 'led-amt' }, money(-list.reduce((s, r) => s + R(r.amount), 0), { sign: 'negative', decimals: 0 }))),
    h('ul', { class: 'led-rows led-sub' }, list.map(rowOf(kinds)))));
  const more = (n) => (n === 1 ? 'עוד חיוב קבוע אחד מהבנק' : `עוד ${intText(n)} חיובים קבועים מהבנק`);
  // The card bills and the biggest fixed charges stay in view, by date; the small ones fold into one line.
  const fixed = L.rows.filter((r) => r.kind !== 'cardCharge');
  let rows;
  if (fixed.length > FOLD_FIXED_OVER) {
    const big = new Set([...fixed].sort((a, b) => b.amount - a.amount).slice(0, SHOW_FIXED));
    const small = fixed.filter((r) => !big.has(r));
    rows = [...L.rows.filter((r) => r.kind === 'cardCharge' || big.has(r)).map(row), fold(small, more(small.length), KIND)];
  } else rows = L.rows.map(row);
  const short = after < 0;
  const untilText = dateLong(L.until);
  // Known charges that go through a card: beside the ledger, never inside its sum.
  const C = L.onCards?.rows?.length ? L.onCards : null;
  const cardRest = C ? C.rows.slice(SHOW_ON_CARDS) : [];
  const onCards = C ? h('div', { class: 'led-cards' },
    h('div', { class: 'led-start' },
      h('h3', { class: 'led-k' }, 'ובכרטיסים, עד אז'),
      h('span', { class: 'led-v' }, money(-C.rows.reduce((s, r) => s + R(r.amount), 0), { sign: 'negative', decimals: 0 }))),
    h('ul', { class: 'led-rows' }, C.rows.slice(0, SHOW_ON_CARDS).map(rowOf(KIND_CARD)),
      cardRest.length ? fold(cardRest, cardRest.length === 1 ? 'עוד חיוב אחד בכרטיס' : `עוד ${intText(cardRest.length)} חיובים בכרטיס`, KIND_CARD) : null),
    h('p', { class: 'led-note' }, 'מנויים ותשלומים שכבר ידוע שיירדו דרך הכרטיס. הם יצטרפו לחיוב הכרטיס הקרוב או לזה שאחריו, ולכן לא נספרו בסכום שלמעלה.')) : null;
  return h('section', { class: ['panel', 'led', short ? 'short' : null], 'aria-labelledby': 'led-h' },
    head,
    h('p', { class: 'panel-sub' }, `מה שכבר ידוע שיירד מהבנק מהיום ועד ${untilText}`),
    h('div', { class: 'led-start' },
      h('span', { class: 'led-k' }, 'יתרה בבנק היום'),
      h('span', { class: ['led-v', L.start < 0 ? 'neg' : null] }, money(L.start, { sign: 'negative', decimals: 0 }))),
    b.accounts.length > 1 ? h('ul', { class: 'led-accounts' }, b.accounts.map((a) => h('li', null,
      h('bdi', null, a.name), money(a.balance, { sign: 'negative', decimals: 0 })))) : null,
    L.rows.length ? h('ul', { class: 'led-rows' }, rows) : h('p', { class: 'empty-line' }, 'לא ידוע על חיוב שצפוי לרדת מהבנק בתקופה הזו.'),
    h('div', { class: 'led-total' },
      h('span', { class: 'led-k' }, short ? `חסר בבנק עד ${untilText}` : `יישאר בבנק ב-${untilText}`),
      h('span', { class: ['led-v', 'big', short ? 'neg' : null] }, money(Math.abs(after), { decimals: 0 }))),
    short ? h('p', { class: 'led-tip' }, sevMark('alert'), h('span', null, h('strong', null, 'מה לעשות: '), L.tip || ''))
      : L.rows.length ? h('p', { class: 'led-ok' }, icon('check'), 'היתרה מספיקה לכל מה שידוע שיירד מהבנק.') : null,
    h('p', { class: 'led-note' }, 'לא כולל כסף שייכנס עד אז',
      isNum(normalIncome) && normalIncome > 0 ? [' (בחודש רגיל נכנסים ', money(normalIncome, { decimals: 0 }), ')'] : null,
      ', ולא קניות שעוד ייעשו. חיובי הכרטיסים יגדלו עם כל קנייה נוספת עד מועד החיוב.'),
    onCards,
    h('div', { class: 'led-actions' },
      h('button', { class: 'btn small', type: 'button', onclick: () => go('transactions', b.accounts.length === 1 ? { accountId: b.accounts[0].id } : {}) }, 'תנועות הבנק', icon('chevron'))));
}

/* ---------- "כדאי לבדוק": one list, ranked by money ---------- */
const SHOW_CHECKS = 3;

export function checksPanel(checks, { error = null, when = null } = {}) {
  const main = checks?.main || [];
  const more = checks?.more || [];
  const item = (it) => {
    const act = it.action?.filter ? it.action : null;
    return h('li', { class: 'flag', dataset: { sev: it.severity } },
      h('div', { class: 'flag-mark' }, sevMark(it.severity)),
      h('div', { class: 'flag-body' },
        h('h3', null, it.title),
        it.body ? h('p', null, it.body) : null,
        it.tip ? h('p', { class: 'flag-tip' }, h('strong', null, 'מה לעשות: '), it.tip) : null),
      h('div', { class: 'flag-side' },
        isNum(it.impact) && it.impactLabel ? h('p', { class: 'flag-fig' }, money(it.impact, { decimals: 0 }), h('span', { class: 'k' }, it.impactLabel)) : null,
        act ? h('button', { class: 'btn small ghost flag-go', type: 'button', onclick: () => open(act.filter, it.title) }, act.label || 'הצג תנועות', icon('chevron')) : null));
  };
  const top = main.slice(0, SHOW_CHECKS);
  const folded = [...main.slice(SHOW_CHECKS), ...more];
  const foldLabel = top.length
    ? (folded.length === 1 ? 'עוד דבר אחד, פחות דחוף' : `עוד ${intText(folded.length)} דברים, פחות דחופים`)
    : (folded.length === 1 ? 'דבר אחד שטוב לדעת' : `${intText(folded.length)} דברים שטוב לדעת`);
  let body;
  if (error) body = h('p', { class: 'empty-line' }, `לא הצלחנו לטעון את הרשימה. ${error.message || ''}`);
  else if (!top.length) body = h('p', { class: 'att-ok' }, sevMark('good'), h('span', null, 'אין כרגע משהו חריג שדורש בדיקה.'));
  else body = h('ul', { class: 'flag-list' }, top.map(item));
  return h('section', { class: 'panel pos-flags', 'aria-labelledby': 'pf-h' },
    h('div', { class: 'panel-head' }, h('h2', { id: 'pf-h' }, 'כדאי לבדוק'),
      h('span', { class: 'sub' }, [when, top.length > 1 ? 'מהסכום הגדול לקטן' : null].filter(Boolean).join(' · '))),
    body,
    !error && folded.length ? h('details', { class: 'flag-more' }, h('summary', null, foldLabel), h('ul', { class: 'flag-list' }, folded.map(item))) : null);
}

/* ---------- over time: the bank balance and the card bills, each with its own chart ---------- */
export function positionTrends() {
  const root = h('div', { class: 'pos' });
  let pick = readPick();
  let ctrl = null;
  let started = false;

  async function load() {
    started = true;
    ctrl?.abort();
    ctrl = new AbortController();
    const today = new Date().toISOString().slice(0, 10);
    // First load: a skeleton. A reload (another period, new data): the current content stays,
    // dimmed, and the section keeps its height until the new one is in, so the page never
    // shrinks under the reader and jumps back to the top.
    const reload = root.childElementCount > 0 && !root.querySelector('.sk');
    if (reload) {
      root.style.minHeight = `${root.offsetHeight}px`;
      root.classList.add('is-loading');
      root.setAttribute('aria-busy', 'true');
    } else mount(root, skeleton());
    const done = () => { root.style.minHeight = ''; root.classList.remove('is-loading'); root.removeAttribute('aria-busy'); };
    let p;
    try {
      p = await api.position(monthsOf(pick, today), { signal: ctrl.signal });
    } catch (e) {
      if (e.name === 'AbortError') return;
      done();
      mount(root, h('section', { class: 'panel' }, h('p', { class: 'empty-line' }, `לא הצלחנו לטעון את המגמות. ${e.message || ''}`)));
      return;
    }
    const focusKey = root.contains(document.activeElement) ? document.activeElement.textContent?.trim() : null;
    mount(root, trends(p));
    done();
    // Keep the keyboard where it was (the period button that was pressed).
    if (focusKey) [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === focusKey)?.focus({ preventScroll: true });
  }

  function skeleton() {
    const sk = (hgt) => h('div', { class: 'sk', style: { height: hgt, borderRadius: '22px' } });
    return [h('span', { class: 'sr-only', role: 'status' }, 'טוען את המגמות…'), h('div', { class: 'pos-trends' }, sk('320px'), sk('320px'))];
  }

  function trends(p) {
    const avail = state.availableMonths?.length ? state.availableMonths : p.months;
    const chips = h('div', { class: 'pos-pick', role: 'group', 'aria-label': 'תקופת המגמות' },
      SPANS.map((n) => {
        const on = !pick.months && pick.span === n;
        return h('button', { class: ['chip-btn', on ? 'on' : null], type: 'button', 'aria-pressed': String(on),
          onclick: () => { pick = { span: n }; setPref('posPick', n); load(); } }, `${intText(n)} חודשים`);
      }),
      h('button', { class: ['chip-btn', pick.months ? 'on' : null], type: 'button', 'aria-pressed': String(Boolean(pick.months)),
        onclick: (e) => openMonthsPicker(e.currentTarget, {
          available: avail, selected: p.months, title: 'אילו חודשים להציג במגמות',
          onApply: (ms) => { if (!ms.length) return; pick = { months: [...ms].sort() }; setPref('posPick', pick.months); load(); },
        }) }, icon('calendar'), pick.months ? monthsText(pick.months) : 'בחירת חודשים…'));
    const bankChart = balanceChart({ months: p.bank.months });
    const cardChart = cardBillChart({ months: p.cards.months, cards: p.cards.cards, average: p.cards.average });
    const avgKey = ['k-avg', 'ממוצע 6 החודשים האחרונים'];
    const cardLegend = p.cards.cards.length > 1
      ? legend([...p.cards.cards.map((c, i) => [`kc${i % 4}`, c.name]), avgKey])
      : legend([avgKey]);
    const span = `${monthLabel(p.months[0])}${p.months.length > 1 ? ` – ${monthLabel(p.months[p.months.length - 1])}` : ''}`;
    return h('section', { class: 'pos-trends-wrap', 'aria-labelledby': 'pt-h' },
      h('div', { class: 'pos-trends-head' }, h('h3', { id: 'pt-h' }, 'הבנק והכרטיסים'), h('span', { class: 'sub' }, span), h('span', { class: 'grow' }), chips),
      h('div', { class: 'pos-trends' },
        chartPanel({ title: 'יתרה בבנק', sub: 'יום אחר יום', className: 'pos-chart', chart: bankChart }),
        chartPanel({ title: 'חיובי האשראי שכבר ירדו', sub: 'לפי החודש שבו החיוב ירד מהבנק. החיוב הבא עוד מצטבר, והוא מופיע למעלה ב״בבנק, ומה יירד ממנו״', className: 'pos-chart', legend: p.cards.hasData ? cardLegend : null, chart: cardChart })));
  }

  return { el: root, load, reload: () => { if (started) load(); }, get started() { return started; } };
}
