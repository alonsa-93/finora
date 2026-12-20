// ניירות ערך: the portfolio held at the bank. Top to bottom:
//  1. four figures: what the portfolio is worth now, what was put in, what came back, what it earned
//  2. the papers, each with what it cost and what it earned
//  3. the money year by year and the latest movements (bank rows in the category "ניירות ערך")
//  4. the connection to the bank's portfolio screen: learned once, then read on every sync
// The money comes from the bank account's own rows; the papers from the bank's portfolio screen.
import { h, icon, mount } from '../dom.js';
import { api } from '../api.js';
import { state, on } from '../store.js';
import { resumeIfRunning } from '../sync.js';
import { go } from '../router.js';
import { setWhere } from '../shell.js';
import { toast, confirmDialog } from '../layers.js';
import { sparkline } from '../charts.js';
import { isNum, money, dateShort, dateLong, dateFull, intText, pctText, relativeTime } from '../format.js';
import { errorState, pageHead, syncLine } from './common.js';

const KIND = {
  buy: 'קנייה', sell: 'מכירה', redeem: 'פדיון', dividend: 'דיבידנד', interest: 'ריבית', fee: 'עמלה', tax: 'מס',
  in: 'נכנס לתיק', out: 'חזר לחשבון',
};
const qtyText = (q) => (isNum(q) ? q.toLocaleString('he-IL', { maximumFractionDigits: 2 }) : '—');
/** "+12.4%" / "−3.1%" with the direction said by the sign and by colour. */
const signedPct = (p) => (isNum(p) ? h('bdi', { class: ['num', p >= 0 ? 'gain' : 'loss'] }, `${p >= 0 ? '+' : '−'}${pctText(p, { digits: 1 })}`) : h('span', { class: 'muted' }, '—'));
const signedMoney = (v) => (isNum(v) ? h('span', { class: v >= 0 ? 'gain' : 'loss' }, money(v, { decimals: 0, sign: 'always' })) : h('span', { class: 'muted' }, '—'));

export function mountSecurities(container) {
  let ctrl = null;
  let data = null;
  let wasLearning = false;
  const view = h('div', { class: 'sec' });
  container.replaceChildren(view);
  setWhere('securities');

  const head = () => pageHead('ניירות ערך', 'התיק בבנק: כמה נכנס אליו, כמה חזר, כמה הוא שווה ומה הוא הרוויח', syncLine());

  async function load({ quiet = false } = {}) {
    ctrl?.abort(); ctrl = new AbortController();
    if (!quiet) {
      const sk = (hgt) => h('div', { class: 'sk', style: { height: hgt, borderRadius: '24px' } });
      mount(view, head(), h('div', { class: 'page sec-pad', 'aria-busy': 'true' },
        h('span', { class: 'sr-only', role: 'status' }, 'טוען את ניירות הערך…'),
        h('div', { class: 'sec-sum' }, sk('150px'), sk('150px'), sk('150px'), sk('150px')), sk('260px')));
    }
    try {
      data = await api.securities({ signal: ctrl.signal });
      render();
    } catch (e) {
      if (e.name === 'AbortError') return;
      mount(view, head(), h('div', { class: 'page sec-pad' }, h('div', { class: 'panel' }, errorState('לא הצלחנו לטעון את ניירות הערך', e.message, load))));
    }
  }

  function render() {
    const d = data;
    const empty = !d.hasHoldings && !d.hasMoves;
    mount(view, head(), h('div', { class: 'page sec-pad' },
      state.status?.demoMode ? h('div', { class: 'notice demo-notice', role: 'note' }, h('span', null, 'אלה נתוני הדגמה: תיק מדומה, לא הכסף שלך.')) : null,
      learnPanel(d, { top: true }),
      empty ? emptyPanel(d) : [summary(d), holdingsPanel(d), h('div', { class: 'sec-row' }, yearsPanel(d), movesPanel(d))],
      learnPanel(d, { top: false })));
  }

  /* ---------- 1. the four figures ---------- */
  function summary(d) {
    const cell = (cls, k, v, ...sub) => h('div', { class: cls }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v), sub.filter(Boolean).map((x) => h('span', { class: 'v-sub' }, x)));
    const since = d.movesFrom ? `מאז ${dateFull(d.movesFrom)}` : null;
    const value = d.hasHoldings
      ? cell('sec-main', 'התיק שווה עכשיו', money(d.value, { decimals: 0 }), d.asOf ? `נכון ל-${dateLong(d.asOf)}` : null,
        d.snapshots.length > 2 ? h('span', { class: 'sec-spark' }, sparkline({ values: d.snapshots.map((x) => x.value), kind: 'in', label: 'שווי התיק לאורך זמן', height: 44 })) : null)
      : cell('sec-main none', 'התיק שווה עכשיו', '—', 'השווי יופיע אחרי החיבור החד-פעמי לתיק שבבנק (בראש המסך).');
    const put = cell(null, 'הפקדתי עד כה', money(d.putIn, { decimals: 0 }), since,
      d.opening > 0 ? ['כולל ', money(d.opening, { decimals: 0 }), ' שהזנת מלפני תחילת הנתונים'] : null);
    const back = cell(null, 'משכתי עד כה', money(d.withdrawn, { decimals: 0 }), 'מכירות, פדיונות ודיבידנדים שחזרו לחשבון');
    let earned;
    if (isNum(d.profit)) {
      earned = cell(d.profit >= 0 ? 'good' : 'bad', 'התשואה של הכסף', signedPct(d.returnPct),
        [d.profit >= 0 ? 'רווח של ' : 'הפסד של ', money(Math.abs(d.profit), { decimals: 0 })],
        isNum(d.yearlyPct) ? ['בערך ', signedPct(d.yearlyPct), ' בשנה'] : null);
    } else if (d.paper) {
      earned = cell(d.paper.profit >= 0 ? 'good' : 'bad', 'התשואה על הניירות שבתיק', signedPct(d.paper.returnPct),
        [d.paper.profit >= 0 ? 'רווח של ' : 'הפסד של ', money(Math.abs(d.paper.profit), { decimals: 0 }), ' מול מחיר הקנייה']);
    } else {
      earned = cell(null, 'התשואה של הכסף', '—', d.hasHoldings ? 'צריך לדעת כמה הופקד כדי לחשב.' : 'תחושב אחרי חיבור התיק, כשיהיה לו שווי.');
    }
    return h('div', { class: 'sec-sum' }, value, put, back, earned);
  }

  /* ---------- 2. the papers ---------- */
  function holdingsPanel(d) {
    if (!d.hasHoldings) return null;
    const hs = d.holdings;
    const total = hs.reduce((s, x) => s + (x.value || 0), 0);
    const costs = hs.filter((x) => isNum(x.cost));
    const totalCost = costs.length === hs.length ? costs.reduce((s, x) => s + x.cost, 0) : null;
    const row = (x) => h('tr', null,
      h('th', { scope: 'row', class: 'sec-name' }, h('bdi', null, x.name), x.id && x.id !== x.name ? h('span', { class: 'sec-id' }, h('bdi', { class: 'num' }, x.id)) : null),
      h('td', { class: 'num-col' }, h('bdi', { class: 'num' }, qtyText(x.quantity))),
      h('td', { class: 'num-col' }, money(x.value, { decimals: 0 })),
      h('td', { class: 'num-col' }, isNum(x.cost) ? money(x.cost, { decimals: 0 }) : h('span', { class: 'muted' }, '—')),
      h('td', { class: 'num-col' }, signedMoney(x.profit)),
      h('td', { class: 'num-col' }, signedPct(x.returnPct)),
      h('td', { class: 'sec-share' }, isNum(x.share) ? [h('span', { class: 'sec-bar', 'aria-hidden': 'true' }, h('span', { style: { width: `${Math.max(2, x.share)}%` } })), h('bdi', { class: 'num' }, pctText(x.share))] : null));
    return h('section', { class: 'panel', 'aria-labelledby': 'sec-h-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'sec-h-h' }, 'הניירות בתיק'),
        h('span', { class: 'sub' }, hs.length === 1 ? 'נייר אחד' : `${intText(hs.length)} ניירות`, d.asOf ? ` · נכון ל-${dateShort(d.asOf)}` : '')),
      h('div', { class: 'sec-scroll' }, h('table', { class: 'grid-table sec-table' },
        h('thead', null, h('tr', null, h('th', null, 'נייר'), h('th', { class: 'num-col' }, 'כמות'), h('th', { class: 'num-col' }, 'שווי'), h('th', { class: 'num-col' }, 'עלה'),
          h('th', { class: 'num-col' }, 'רווח / הפסד'), h('th', { class: 'num-col' }, 'תשואה'), h('th', null, 'חלק מהתיק'))),
        h('tbody', null, hs.map(row)),
        h('tfoot', null, h('tr', { class: 'cat-total' }, h('th', { scope: 'row' }, 'סה״כ'), h('td'), h('td', { class: 'num-col' }, money(total, { decimals: 0 })),
          h('td', { class: 'num-col' }, isNum(totalCost) ? money(totalCost, { decimals: 0 }) : null),
          h('td', { class: 'num-col' }, isNum(totalCost) ? signedMoney(total - totalCost) : null),
          h('td', { class: 'num-col' }, isNum(totalCost) && totalCost > 0 ? signedPct(((total - totalCost) / totalCost) * 100) : null), h('td'))))),
      h('p', { class: 'sec-note' }, 'התשואה של כל נייר: השווי היום מול מה שהוא עלה, לפי הבנק. דיבידנדים שכבר חזרו לחשבון נספרים ב״משכתי עד כה״.'));
  }

  /* ---------- 3. the money ---------- */
  function yearsPanel(d) {
    const input = h('input', { class: 'input', type: 'text', inputmode: 'decimal', id: 'sec-open', value: d.opening > 0 ? String(Math.round(d.opening)) : '', placeholder: '0', autocomplete: 'off' });
    const save = h('button', { class: 'btn small', type: 'button' }, 'שמירה');
    const err = h('p', { class: 'error-text', role: 'alert' });
    save.addEventListener('click', async () => {
      const n = Number(String(input.value).replace(/[,\s₪]/g, '') || 0);
      if (!Number.isFinite(n) || n < 0) { err.textContent = 'צריך סכום בשקלים, בלי אותיות.'; input.focus(); return; }
      save.disabled = true;
      try { data = await api.setSecuritiesOpening(n); toast('נשמר'); render(); } catch (e) { err.textContent = e.message; save.disabled = false; }
    });
    return h('section', { class: 'panel', 'aria-labelledby': 'sec-y-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'sec-y-h' }, 'הכסף לפי שנה')),
      d.byYear.length ? h('table', { class: 'grid-table sec-years' },
        h('thead', null, h('tr', null, h('th', null, 'שנה'), h('th', { class: 'num-col' }, 'הופקד'), h('th', { class: 'num-col' }, 'נמשך'))),
        h('tbody', null, d.byYear.map((y) => h('tr', null, h('th', { scope: 'row' }, h('bdi', { class: 'num' }, y.year)),
          h('td', { class: 'num-col' }, money(y.deposited, { decimals: 0 })), h('td', { class: 'num-col' }, money(y.withdrawn, { decimals: 0 }))))),
        h('tfoot', null, h('tr', { class: 'cat-total' }, h('th', { scope: 'row' }, 'סה״כ'), h('td', { class: 'num-col' }, money(d.deposited, { decimals: 0 })), h('td', { class: 'num-col' }, money(d.withdrawn, { decimals: 0 })))))
        : h('p', { class: 'empty-line' }, 'עוד לא זוהו בחשבון תנועות של ניירות ערך.'),
      h('div', { class: 'sec-open' },
        h('label', { for: 'sec-open' }, d.historyFrom ? `הפקדת לתיק גם לפני ${dateFull(d.historyFrom)}?` : 'הפקדת לתיק לפני תחילת הנתונים?'),
        h('p', { class: 'sec-note' }, 'הנתונים מהבנק מתחילים בתאריך הזה. אם קנית ניירות ערך לפניו, כתוב כאן כמה הפקדת עד אז, והתשואה תחושב על כל הכסף.'),
        h('div', { class: 'sec-open-row' }, input, h('span', { 'aria-hidden': 'true' }, '₪'), save), err));
  }

  function movesPanel(d) {
    const ms = d.moves.slice(0, 12);
    return h('section', { class: 'panel', 'aria-labelledby': 'sec-m-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'sec-m-h' }, 'התנועות האחרונות'),
        h('span', { class: 'sub' }, d.movesTotal ? `${intText(d.movesTotal)} תנועות בסך הכול` : '')),
      ms.length ? h('ul', { class: 'rows sec-moves' }, ms.map((m) => h('li', null,
        h('span', { class: 'sec-m-date' }, dateShort(m.date)),
        h('span', { class: 'sec-m-name' }, h('bdi', null, m.description), h('span', { class: 'sec-m-kind' }, KIND[m.kind] || '')),
        h('span', { class: ['sec-m-amt', m.amount > 0 ? 'gain' : null] }, money(m.amount, { sign: 'always', decimals: 0 })))))
        : h('p', { class: 'empty-line' }, 'אין עדיין תנועות.'),
      h('p', { class: 'sec-note' }, 'אלה תנועות בחשבון הבנק שמסווגות כ״ניירות ערך״. תנועה שחסרה כאן, או שלא שייכת: משנים לה את הקטגוריה במסך התנועות.'),
      h('div', { class: 'led-actions' }, h('button', { class: 'btn small', type: 'button', onclick: () => go('transactions', { category: 'investments' }) }, 'לכל התנועות של ניירות הערך', icon('chevron'))));
  }

  function emptyPanel(d) {
    return h('section', { class: 'panel sec-empty' },
      h('h2', null, 'עוד אין כאן נתונים'),
      h('p', null, 'הכרטיסייה מתמלאת משני מקורות:'),
      h('ul', { class: 'sec-list' },
        h('li', null, h('strong', null, 'הכסף: '), 'קניות, מכירות ודיבידנדים של ניירות ערך בחשבון הבנק מזוהים לבד בסנכרון. אפשר גם לסווג תנועה ידנית לקטגוריה ״ניירות ערך״ במסך התנועות.'),
        h('li', null, h('strong', null, 'הניירות: '), d.learn?.available ? 'נמשכים ממסך התיק באתר הבנק, אחרי חיבור חד-פעמי (בכרטיס ״לחבר את התיק שבבנק״).' : 'נמשכים ממסך התיק באתר הבנק.')));
  }

  /* ---------- 4. the bank's portfolio screen ---------- */
  // Where the portfolio sits on a bank's site, for the steps (Hapoalim: as the user described it).
  const WHERE = { hapoalim: 'בתפריט בצד שמאל, למטה: ״שוק ההון״' };

  function learnPanel(d, { top }) {
    const L = d.learn;
    if (!L || !L.available) return null;
    const running = Boolean(state.sync?.running && state.sync?.learn);
    // On top while something needs the user: a run, a list waiting for a yes, or a portfolio that
    // was never connected (without it the screen has no value and no return to show). Otherwise the
    // panel sits at the bottom.
    const setup = !d.hasHoldings && L.connections.some((c) => !c.ready);
    const urgent = running || Boolean(L.preview) || setup;
    if (top !== urgent) return null;
    const nameOf = (id) => L.connections.find((c) => c.id === id)?.name || 'הבנק';

    if (running) {
      const item = (state.sync.items || [])[0];
      const where = WHERE[L.connections.find((c) => c.id === item?.connectionId)?.companyId];
      return h('section', { class: 'panel sec-learn now', 'aria-live': 'polite' },
        h('h2', null, 'לומד את מסך התיק באתר הבנק'),
        h('ol', { class: 'sec-steps' },
          h('li', null, 'נפתח חלון של אתר הבנק, ו-Finora מתחברת בו כרגיל (אם הבנק שולח קוד ב-SMS, מקלידים אותו שם).'),
          h('li', null, 'אחרי הכניסה, היכנס באתר למסך של תיק ניירות הערך ', where ? `(${where}).` : '(בדרך כלל ״שוק ההון״ ← ״התיק שלי״).'),
          h('li', null, 'כשרשימת הניירות מופיעה על המסך, סגור את החלון של הבנק. Finora תציג את מה שזיהתה, ושום דבר לא יישמר בלי אישור שלך.')),
        item?.message ? h('p', { class: 'sec-now' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), item.message) : null);
    }

    if (L.preview) {
      const p = L.preview;
      const total = isNum(p.total) ? p.total : p.holdings.reduce((s, x) => s + (x.value || 0), 0);
      const papers = p.count === 1 ? 'נייר אחד' : `${intText(p.count)} ניירות`;
      const yes = h('button', { class: 'btn primary', type: 'button' }, icon('check'), 'כן, זה התיק שלי');
      const no = h('button', { class: 'btn', type: 'button' }, 'לא, זה לא נכון');
      yes.addEventListener('click', async () => {
        yes.disabled = true; no.disabled = true;
        try { data = await api.confirmSecurities(p.connectionId); toast('התיק נשמר, ומעכשיו יתעדכן בכל סנכרון'); render(); } catch (e) { toast(e.message, { kind: 'error' }); yes.disabled = false; no.disabled = false; }
      });
      no.addEventListener('click', async () => {
        try { data = await api.discardSecurities(); toast('הרשימה נמחקה. אפשר ללמד שוב.'); render(); } catch (e) { toast(e.message, { kind: 'error' }); }
      });
      return h('section', { class: 'panel sec-learn now' },
        h('h2', null, `זה התיק שלך ב${nameOf(p.connectionId)}?`),
        h('p', null, p.source === 'screen' ? `Finora קראה ממסך התיק שבבנק ${papers} בשווי כולל של ` : `Finora זיהתה ${papers} בשווי כולל של `,
          money(total, { decimals: 2 }), '. שום דבר עוד לא נשמר: בדוק שהרשימה והסכומים זהים למה שראית בבנק.'),
        p.auto === false ? h('p', { class: 'sec-miss', role: 'status' }, icon('info'),
          h('span', null, 'הפעם התיק נקרא מהמסך בלבד: Finora עוד לא מצאה איך למשוך אותו לבד בכל סנכרון. אחרי האישור הוא יישמר, ויתעדכן בכל פעם שתלחץ ״לעדכן מהבנק״.')) : null,
        h('div', { class: 'sec-scroll' }, h('table', { class: 'grid-table sec-table' },
          h('thead', null, h('tr', null, h('th', null, 'נייר'), h('th', { class: 'num-col' }, 'כמות'), h('th', { class: 'num-col' }, 'שער'), h('th', { class: 'num-col' }, 'שווי'), h('th', { class: 'num-col' }, 'עלה'))),
          h('tbody', null, p.holdings.map((x) => h('tr', null,
            h('th', { scope: 'row', class: 'sec-name' }, h('bdi', null, x.name), x.id ? h('span', { class: 'sec-id' }, h('bdi', { class: 'num' }, x.id)) : null),
            h('td', { class: 'num-col' }, h('bdi', { class: 'num' }, qtyText(x.quantity))),
            h('td', { class: 'num-col' }, isNum(x.price) ? h('bdi', { class: 'num' }, qtyText(x.price)) : h('span', { class: 'muted' }, '—')),
            h('td', { class: 'num-col' }, money(x.value, { decimals: 2 })),
            h('td', { class: 'num-col' }, isNum(x.cost) ? money(x.cost, { decimals: 0 }) : h('span', { class: 'muted' }, '—'))))))),
        h('div', { class: 'sec-actions' }, yes, no));
    }

    const rows = L.connections.map((c) => {
      // read from the screen once, with nothing to ask again on a sync: the same run refreshes it
      const manual = !c.ready && c.read?.ok && c.read?.manual === true;
      const learn = h('button', { class: c.ready || manual ? 'btn small' : 'btn small primary', type: 'button' }, c.ready ? 'ללמד מחדש' : manual ? 'לעדכן מהבנק' : 'ללמד עכשיו');
      learn.addEventListener('click', async () => {
        learn.disabled = true;
        // the app's own sync watcher follows the run from here (progress, and the refresh when it ends)
        try { await api.learnSecurities(c.id); wasLearning = true; await resumeIfRunning(); } catch (e) { toast(e.message, { kind: 'error' }); learn.disabled = false; }
      });
      const stop = c.ready || manual ? h('button', { class: 'btn small ghost', type: 'button' }, 'להפסיק למשוך') : null;
      stop?.addEventListener('click', async () => {
        const ok = await confirmDialog({ title: 'להפסיק למשוך את התיק?', message: `הניירות של ${c.name} יוסרו מהכרטיסייה ולא יימשכו בסנכרון. ההפקדות, המשיכות וההיסטוריה של שווי התיק נשארות.`, confirmLabel: 'להפסיק', danger: true });
        if (!ok) return;
        try { data = await api.forgetSecurities(c.id); render(); } catch (e) { toast(e.message, { kind: 'error' }); }
      });
      const r = c.read;
      const status = manual ? `נקרא ממסך הבנק ${relativeTime(c.read.at) || ''} · מתעדכן כשלוחצים ״לעדכן מהבנק״`
        : !c.ready ? (WHERE[c.companyId] ? `עוד לא נלמד · התיק באתר: ${WHERE[c.companyId]}` : 'עוד לא נלמד')
        : r?.ok ? `נמשך אוטומטית בכל סנכרון · נקרא ${relativeTime(r.at) || ''}`
          : r ? 'הקריאה האחרונה נכשלה: ייתכן שהבנק שינה את המסך. כדאי ללמד מחדש.' : 'נלמד. ייקרא בסנכרון הבא.';
      return h('li', null, h('span', { class: 'sec-c-name' }, h('bdi', null, c.name), h('span', { class: ['sec-c-status', c.ready && r && !r.ok ? 'bad' : null] }, status)), learn, stop);
    });
    return h('section', { class: ['panel', 'sec-learn', setup ? 'now' : null], 'aria-labelledby': 'sec-l-h' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'sec-l-h' }, setup ? 'נשאר צעד אחד: לחבר את התיק שבבנק' : 'החיבור לתיק בבנק')),
      setup ? h('p', { class: 'sec-lead' }, 'שווי התיק והתשואה יופיעו אחרי החיבור הזה. עושים אותו פעם אחת, ואז התיק מתעדכן לבד בכל סנכרון.') : null,
      h('p', null, 'כדי למשוך את הניירות עצמם (שווי, כמות, תשואה לכל נייר), Finora צריכה ללמוד פעם אחת איפה התיק מופיע באתר הבנק. לוחצים ״ללמד עכשיו״, נכנסים בחלון שנפתח למסך התיק, וכשהוא מופיע סוגרים את החלון. מאותו רגע התיק מתעדכן לבד בכל סנכרון.'),
      L.connections.length ? h('ul', { class: 'rows sec-conns' }, rows)
        : h('p', { class: 'empty-line' }, 'אין חשבון בנק מחובר. מחברים בנק ב״חשבונות והגדרות״, ואז אפשר ללמד את התיק.'),
      L.miss ? h('p', { class: 'sec-miss', role: 'status' }, icon('info'),
        h('span', null, `בניסיון האחרון (${relativeTime(L.miss.at) || dateShort(L.miss.at.slice(0, 10))}) לא זוהה מסך של ניירות ערך. `,
          L.miss.answers ? 'האתר נטען, אבל לא נמצאה בו רשימה שנראית כמו תיק. אפשר לנסות שוב ולהישאר במסך התיק כמה שניות.' : 'לא התקבלו נתונים מהאתר אחרי הכניסה. אפשר לנסות שוב.',
          L.miss.file ? ' נשמר קובץ עם מבנה המסך בלבד (בלי סכומים, מספרים או שמות) כדי שאפשר יהיה להתאים את Finora לבנק.' : '')) : null,
      h('p', { class: 'sec-note' }, 'Finora רק קוראת את מה שהאתר מציג לך: היא לא לוחצת, לא מקלידה ולא מבצעת שום פעולה בתיק. בכל לימוד נשמר במחשב הזה קובץ עם מבנה המסך בלבד (כותרות העמודות ושמות השדות, בלי סכומים ובלי שמות ניירות); הוא לא נשלח לשום מקום.'));
  }

  // The learning sync ends: the list found (or the miss) is on the server.
  const offs = [
    on('sync', () => {
      const learning = Boolean(state.sync?.running && state.sync?.learn);
      if (learning) { wasLearning = true; if (data) render(); } else if (wasLearning) { wasLearning = false; load({ quiet: true }); }
    }),
    on('data-changed', () => load({ quiet: true })),
  ];
  load();

  return {
    destroy() { ctrl?.abort(); offs.forEach((f) => f()); },
    refresh: load,
  };
}

