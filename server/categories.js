// Categories, normalisation and auto-categorisation.
// Priority: user rule > (bank) credit-card-debit detection > known merchant (MERCHANT_RULES) >
// provider category > keyword rules > fallback. A known merchant outranks the card company's category
// because that category describes the shop's sector, not what was bought: card companies file
// Anthropic under "electricity and computers" and Canva under "leisure".

// Sub-categories: every category belongs to a group (the parent). A transaction carries the category
// id only; the group is for display (the pickers list categories under their group).
export const GROUPS = [
  { id: 'food', name: 'אוכל' },
  { id: 'vehicle', name: 'רכב ותחבורה' },
  { id: 'home', name: 'בית ומגורים' },
  { id: 'digital', name: 'דיגיטל ומנויים' },
  { id: 'family', name: 'בריאות ומשפחה' },
  { id: 'lifestyle', name: 'קניות ופנאי' },
  { id: 'finance', name: 'פיננסים' },
  { id: 'misc', name: 'אחר' },
  { id: 'income', name: 'הכנסות' },
  { id: 'neutral', name: 'העברות וחיובי כרטיס' },
];

// Colours: mid-tone, saturated hues chosen to keep >= 3:1 contrast against both white (#fff)
// and a dark surface (#1a1b1e) so chart segments stay visible in light and dark themes.
export const CATEGORIES = [
  { id: 'groceries', name: 'סופר ומכולת', color: '#2f9e77', kind: 'expense', group: 'food' },
  { id: 'restaurants', name: 'מסעדות ובתי קפה', color: '#e8590c', kind: 'expense', group: 'food' },
  { id: 'fuel', name: 'דלק', color: '#b08900', kind: 'expense', group: 'vehicle' },
  { id: 'transport', name: 'תחבורה ציבורית ומוניות', color: '#1c7ed6', kind: 'expense', group: 'vehicle' },
  { id: 'car', name: 'רכב וחניה', color: '#7048e8', kind: 'expense', group: 'vehicle' },
  { id: 'housing', name: 'דיור (שכירות/משכנתא)', color: '#c2255c', kind: 'expense', group: 'home' },
  { id: 'bills', name: 'חשבונות (חשמל, מים, ארנונה)', color: '#e67700', kind: 'expense', group: 'home' },
  { id: 'communication', name: 'תקשורת וסלולר', color: '#1098ad', kind: 'expense', group: 'home' },
  { id: 'home', name: 'משק בית ותחזוקה', color: '#99582a', kind: 'expense', group: 'home' },
  { id: 'ai', name: 'כלי AI', color: '#845ef7', kind: 'expense', group: 'digital' },
  { id: 'software', name: 'תוכנה ושירותי ענן', color: '#4263eb', kind: 'expense', group: 'digital' },
  { id: 'streaming', name: 'סטרימינג ותוכן', color: '#be4bdb', kind: 'expense', group: 'digital' },
  { id: 'subscriptions', name: 'מנויים אחרים', color: '#ae3ec9', kind: 'expense', group: 'digital' },
  { id: 'health', name: 'בריאות ופארם', color: '#e03131', kind: 'expense', group: 'family' },
  { id: 'kids', name: 'ילדים וחינוך', color: '#9c36b5', kind: 'expense', group: 'family' },
  { id: 'shopping', name: 'קניות והלבשה', color: '#d6336c', kind: 'expense', group: 'lifestyle' },
  { id: 'leisure', name: 'פנאי ובילויים', color: '#5c940d', kind: 'expense', group: 'lifestyle' },
  { id: 'travel', name: 'חופשות וטיסות', color: '#3b5bdb', kind: 'expense', group: 'lifestyle' },
  { id: 'insurance', name: 'ביטוחים', color: '#0b7285', kind: 'expense', group: 'finance' },
  { id: 'fees', name: 'עמלות וריבית', color: '#a0522d', kind: 'expense', group: 'finance' },
  { id: 'cash', name: 'משיכת מזומן', color: '#8d7b68', kind: 'expense', group: 'finance' },
  { id: 'other', name: 'אחר', color: '#868e96', kind: 'expense', group: 'misc' },
  { id: 'salary', name: 'משכורת והכנסות', color: '#2b8a3e', kind: 'income', group: 'income' },
  { id: 'transfers', name: 'העברות', color: '#4c6ef5', kind: 'neutral', group: 'neutral' },
  // Buying and selling securities at the bank moves money between the account and the portfolio:
  // neither spending nor income. The securities tab follows these rows (securities.js).
  { id: 'investments', name: 'ניירות ערך', color: '#0c8599', kind: 'neutral', group: 'neutral' },
  { id: 'card-payment', name: 'חיוב כרטיס אשראי', color: '#748ffc', kind: 'neutral', group: 'neutral' },
];
export const GROUP_BY_ID = new Map(GROUPS.map((g) => [g.id, g]));

// Not a choice in the category lists: business mode forces it on money moved between the user's own
// business and private accounts (business.js OWNER_TRANSFER), which is never income or spending.
export const HIDDEN_CATEGORIES = [
  { id: 'owner-transfer', name: 'העברה בין העסק לפרטי', color: '#868e96', kind: 'neutral', group: 'neutral', hidden: true },
];
export const CATEGORY_BY_ID = new Map([...CATEGORIES, ...HIDDEN_CATEGORIES].map((c) => [c.id, c]));
export const isValidCategory = (id) => typeof id === 'string' && CATEGORY_BY_ID.has(id) && !CATEGORY_BY_ID.get(id).hidden;
export const kindOf = (id) => CATEGORY_BY_ID.get(id)?.kind || 'expense';

/** Normalised merchant key: used for user rules, recurring detection and grouping. */
export function normalizeDescription(desc) {
  return String(desc || '')
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '') // Hebrew niqqud
    .replace(/[״"'`׳]/g, '')
    .replace(/\d{3,}/g, ' ') // reference / card / phone numbers
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---- Bank lines that are the monthly credit-card debit -----------------------------------------
const CARD_PAYMENT_PATTERNS = [
  /ישראכרט/, /isracard/i, /אמריקן\s*אקספרס/, /אמקס/, /\bamex\b/i, /american\s*express/i,
  /מקס\s*איט/, /\bmax\s*it\b/i, /לאומי\s*קארד/, /leumi\s*card/i, /^מקס(?![א-ת])/, /^max\b/i,
  /ויזה\s*כאל/, /visa\s*cal/i, /כ\.א\.ל/, /^כאל(?![א-ת])/, /כרטיסי\s*אשראי/, /\bcal\b/i,
  /דיינרס/, /diners/i, /חיוב\s*(?:ל)?כרטיס/, /חיוב\s*חודשי\s*(?:ל)?כרטיס/, /כרטיס\s*אשראי/,
  /^ויזה(?![א-ת])/, /^visa\b/i, /מסטרקארד/, /mastercard/i, /^אשראי(?![א-ת])/,
];

export function isCardPaymentDescription(desc) {
  const s = String(desc || '').trim();
  return CARD_PAYMENT_PATTERNS.some((re) => re.test(s));
}

// ---- Provider (card company) category mapping -------------------------------------------------
const PROVIDER_MAP = [
  [/מזון|סופר|מרכול|מכולת|grocer|supermarket/i, 'groceries'],
  [/מסעד|קפה|בתי אוכל|מזון מהיר|food|restaurant|cafe/i, 'restaurants'],
  // Card companies lump fuel with electricity and gas ("דלק, חשמל וגז"): such a mixed category says
  // nothing on its own, so the merchant decides (see categorize).
  [/(?:דלק|fuel).*(?:חשמל|גז|electric)|(?:חשמל|electric).*(?:דלק|fuel)/i, 'fuel-or-bills'],
  [/דלק|fuel|gas station/i, 'fuel'],
  [/תחבור|transport/i, 'transport'],
  [/רכב|מוסך|חניה|automotive|parking/i, 'car'],
  // "Electricity and computers" / "electrical goods" is a shop sector, not the electricity bill: the
  // merchant decides between software and shopping (see categorize).
  [/מחשבים|תוכנה|אלקטרוניקה|מוצרי\s*חשמל|computer|software|electronics/i, 'tech'],
  // Whole words only: "תשלומים" is not water (מים) and "מגזין" is not gas (גז).
  [/חשמל|(?<![א-ת])מים(?![א-ת])|(?<![א-ת])גז(?![א-ת])|ארנונה|עירי|utilit/i, 'bills'],
  [/תקשורת|סלולר|טלפון|אינטרנט|telecom/i, 'communication'],
  [/רפוא|בריאות|פארם|קופ.ח|health|pharm|medical/i, 'health'],
  [/חינוך|ילדים|צעצוע|education|school/i, 'kids'],
  [/אופנה|הלבשה|הנעלה|ביגוד|ריהוט|(?<![א-ת])(?:ל|ה|ו)?בית(?![א-ת])|קניות|כלבו|shopping|cloth|fashion/i, 'shopping'],
  [/פנאי|בילוי|ספורט|תרבות|קולנוע|leisure|entertainment|sport/i, 'leisure'],
  [/תיירות|טיס|מלונ|נופש|travel|airline|hotel/i, 'travel'],
  [/ביטוח|insurance/i, 'insurance'],
];

export function mapProviderCategory(cat) {
  if (!cat || typeof cat !== 'string') return null;
  for (const [re, id] of PROVIDER_MAP) if (re.test(cat)) return id;
  return null;
}

// ---- Known merchants: names that say what was bought, whatever sector the card company filed -----
// Unambiguous brand names only (a generic word such as "קפה" or "park" belongs in KEYWORD_RULES, where
// the card company's category still wins). First match wins, so the narrow names come first.
const W = (s) => new RegExp(`(?<![a-z0-9])(?:${s})(?![a-z0-9])`, 'i'); // whole Latin word(s)
const MERCHANT_RULES = [
  ['leisure', [W('xbox|playstation|nintendo|steam(?:games|powered)?')]],
  ['ai', [
    W('anthropic|claude(?:\\.ai)?|openai|chatgpt|midjourney|perplexity|elevenlabs|runwayml|runway|higgsfield|heygen'),
    W('suno|replicate|hugging\\s*face|huggingface|gemini|copilot|cursor|windsurf|codeium|lovable|openrouter|deepseek|mistral'),
    W('x\\.ai|grok|manus|cartesia|ideogram|synthesia|descript|notebooklm|base44|wispr|jasper\\.ai|leonardo\\.ai|otter\\.ai|fireflies\\.ai'),
    W('gamma\\.app|pika\\.art|klingai|kling\\s*ai|bolt\\.new|poe\\.com|v0\\.(?:dev|app)|groq|together\\.ai|stability\\.ai|krea\\.ai|luma\\s*ai|lumalabs'),
    W('canva'), // design with AI: the user files it with the AI tools
  ]],
  ['streaming', [
    W('netflix|spotify|youtube|disney\\s*(?:plus|\\+)?|amazon\\s*prime|prime\\s*video|apple\\s*(?:tv|music)|hbo|deezer|tidal|audible|kindle|twitch|crunchyroll|paramount\\+?'),
    /netflix|spotify|youtube/i, /נטפליקס/, /ספוטיפיי/, /דיסני/, /סלקום\s*tv|cellcom\s*tv/i, /partner\s*tv|פרטנר\s*tv/i, /next\s*tv/i, /sting\s*tv|סטינג/i, /free\s*tv|פרי\s*טי\s*וי/i,
  ]],
  ['software', [
    W('make\\.com|zapier|n8n|notion|figma|adobe|microsoft|msft|office\\s*365|dropbox|github|gitlab|vercel|supabase|netlify|cloudflare'),
    W('aws|amazon\\s*web\\s*services|digitalocean|heroku|godaddy|namecheap|wix(?:\\.com)?|squarespace|shopify|wordpress|slack|atlassian|jira|trello'),
    W('monday\\.com|airtable|miro\\.com|linear\\.app|loom\\.com|1password|lastpass|nordvpn|expressvpn|grammarly|calendly|mailchimp|hubspot'),
    W('composio|jetbrains|elementor|envato|capcut|typeform|evernote|todoist|zoom(?:\\.us|\\.com)?|icloud|itunes|apple\\.com|google'),
    /גוגל/, /מיקרוסופט/, /אדובי/, /דרופבוקס/, /חשבונית\s*ירוקה/,W('greeninvoice|icount'),
  ]],
  // Energy and water suppliers before the phone companies: "סלקום אנרגיה" is the electricity bill.
  ['bills', [
    /חברת\s*החשמל/, /חשמל\s*לישראל/, W('iec'), /(?:סלקום|פרטנר|בזק|הוט|אלקטרה|אמישראגז|פזגז)\s*(?:אנרגיה|פאוור|חשמל)/, W('(?:cellcom|partner|bezeq|hot|electra)\\s*(?:energy|power)'),
    /ארנונה/, /עיריית|עירית(?![א-ת])/, /מועצה\s*(?:אזורית|מקומית)/, /(?:^|\s)מ\.\s?[מא]\.?\s/, /(?:^|\s)מוא"?ז\s/,
    /מי\s*אביבים/, /הגיחון/, /מי\s*(?:שבע|כרמל|רעננה|נתניה|מודיעין|הרצליה)/, /תאגיד\s*(?:ה)?מים/, /סופרגז/, /אמישראגז/, /פזגז/, /דור\s*גז/,
  ]],
  ['home', [/שטראוס\s*מים/, W('strauss\\s*water|tami\\s*4'), /תמי\s*4/, /מי\s*עדן/, /נביעות/, /בר\s*מים/]],
  ['communication', [
    /סלקום/, W('cellcom'), /פלאפון/, W('pelephone'), /פרטנר/, /בזק/, W('bezeq'), /הוט\s*מובייל/, W('hot\\s*mobile'), /גולן\s*טלקום/, W('golan\\s*telecom'),
    /012\s*(?:סמייל|smile)/i, /019\s*(?:מובייל|טלזר)/, /רמי\s*לוי\s*תקשורת/, W('we4g'), /אקספון/, W('xphone'),
  ]],
  ['car', [/פוינטר/, W('pointer'), /איתוראן/, W('ituran')]],
];

function merchantCategory(desc) {
  const s = String(desc || '');
  for (const [cat, patterns] of MERCHANT_RULES) {
    for (const re of patterns) if (re.test(s)) return cat;
  }
  return null;
}

/** A web service by its billing name: a domain ("MAKE.COM") or a processor prefix ("PADDLE* APP"), no Hebrew. */
const looksDigital = (desc) => !/[א-ת]/.test(desc) && /\.(?:com|io|ai|app|dev|net|org|co|so|us|me)(?![a-z])|\*/i.test(desc);

// ---- Keyword rules for well-known Israeli merchants (Hebrew + English) -------------------------
const KEYWORD_RULES = [
  ['card-payment', []], // handled by isCardPaymentDescription for bank lines
  ['salary', [/משכורת/, /תקבול/, /\bsalary\b/i, /שכר\s*עבודה/, /ביטוח\s*לאומי.*(?:קצב|גמלה)/, /קצבת/, /דמי\s*אבטלה/, /החזר\s*מס/, /מס\s*הכנסה\s*החזר/]],
  ['fees', [/עמל(?:ה|ת)/, /דמי\s*(?:ניהול|כרטיס)/, /ריבית/, /\bfee\b/i, /interest/i, /דמי\s*טיפול/]],
  ['transfers', [/\bbit\b/i, /^ביט(?![א-ת])/, /ביט\s*-/, /paybox/i, /פייבוקס/, /pepper\s*pay/i, /העברה/, /העב\.?\s/, /הפקדה\s*עצמית/, /העברת\s*כספים/]],
  ['cash', [/משיכ(?:ה|ת)\s*(?:מזומן|כספומט)/, /כספומט/, /\batm\b/i, /משיכה\s*מבנקט/, /בנקט/]],
  ['housing', [/שכר\s*דירה/, /שכירות/, /משכנתא/, /משכנתה/, /ועד\s*בית/, /\brent\b/i, /mortgage/i, /טפחות\s*משכ/]],
  ['kids', [/גן\s*ילדים/, /גן\s*חובה/, /צהרון/, /מעון/, /בית\s*ספר/, /חוג/, /קייטנה/, /תלמוד\s*תורה/, /אוניברסיט/, /מכללה/, /סטימצקי/, /steimatzky/i, /צומת\s*ספרים/, /טויס\s*אר\s*אס|toys\s*r\s*us/i, /שילב/, /שגב\s*קידס/, /kidz|kids/i]],
  ['bills', [/חברת\s*החשמל/, /חשמל\s*לישראל/, /\biec\b/i, /ארנונה/, /עיריית/, /מועצה\s*(?:אזורית|מקומית)/, /מי\s*אביבים/, /הגיחון/, /מי\s*(?:שבע|כרמל|רעננה|נתניה|מודיעין|הרצליה)/, /תאגיד\s*מים/, /סופרגז/, /אמישראגז/, /פזגז/, /דור\s*גז/, /electric/i]],
  ['communication', [/פרטנר/, /partner/i, /סלקום/, /cellcom/i, /פלאפון/, /pelephone/i, /הוט\s*מובייל/, /hot\s*mobile/i, /גולן\s*טלקום/, /golan/i, /(?<![א-ת])הוט(?![א-ת])/, /\bhot\b/i, /בזק/, /bezeq/i, /\byes\b/i, /^יס(?![א-ת])(?!\s*פלאנט)/, /012\s*(?:סמייל|smile)/i, /019\s*(?:מובייל|טלזר)/, /רמי\s*לוי\s*תקשורת/, /we4g|we\s*com/i, /אקספון/, /xphone/i]],
  ['subscriptions', [/הולמס\s*פלייס/, /holmes\s*place/i, /גו\s*אקטיב|go\s*active/i, /שופרסל\s*אונליין\s*מנוי/, /מנוי/]],
  ['insurance', [/ביטוח/, /insurance/i, /הראל/, /\bharel\b/i, /מגדל/, /migdal/i, /הפניקס/, /phoenix/i, /כלל\s*(?:ביטוח|חברה)/, /מנורה/, /menora/i, /איילון/, /ayalon/i, /ליברה/, /libra/i, /\b9\s*מיליון/, /wesure/i, /שירביט/]],
  ['health', [/סופר[\s-]*פארם/, /super[\s-]*pharm/i, /\bbe\b\s*פארם|בי\s*פארם/, /good\s*pharm|גוד\s*פארם/, /מכבי/, /maccabi/i, /כללית/, /clalit/i, /מאוחדת/, /meuhedet/i, /לאומית/, /leumit/i, /בית\s*מרקחת/, /pharm/i, /רופא/, /מרפאה/, /שיניים/, /dental/i, /אופטיקה|optic/i, /עיניים/]],
  ['groceries', [/שופרסל/, /shufersal/i, /רמי\s*לוי/, /rami\s*levy/i, /יוחננוף/, /yochananof/i, /ויקטורי/, /victory/i, /מגה\s*בעיר/, /יינות\s*ביתן/, /אושר\s*עד/, /osher\s*ad/i, /חצי\s*חינם/, /טיב\s*טעם/, /tiv\s*taam/i, /am:?pm/i, /פרש\s*מרקט|fresh\s*market/i, /קרפור|carrefour/i, /מחסני\s*השוק/, /סטופ\s*מרקט/, /ברקת/, /זול\s*ובגדול/, /קשת\s*טעמים/, /מכולת/, /מינימרקט/, /סופרמרקט/, /(?<![א-ת])שוק(?![א-ת])/, /מאפי/, /קצביה|אטליז/, /פירות\s*וירקות/, /ירקן/, /wolt\s*market/i]],
  ['restaurants', [/ארומה/, /aroma/i, /קפה\s*קפה/, /קפה\s*גרג|greg/i, /לנדוור|landwer/i, /רולדין|roladin/i, /מקדונלד|mcdonald/i, /בורגר\s*קינג|burger\s*king/i, /בורגראנץ|burgeranch/i, /דומינו|domino/i, /פיצה\s*האט|pizza\s*hut/i, /פאפא\s*ג.ונס/, /\bkfc\b/i, /וולט|wolt/i, /תן\s*ביס|10bis|tenbis/i, /סיבוס|cibus/i, /japanika|ג.פניקה/, /מסעד/, /restaurant/i, /קפה/, /cafe|coffee/i, /פיצ/, /pizza/i, /שווארמה|פלאפל|חומוס|סושי|sushi|בורגר|burger|שיפודי|גריל|grill|\bbar\b|פאב|\bpub\b/i, /starbucks/i, /cofix|קופיקס/, /אגדיר/, /מוזס/]],
  ['fuel', [/(?<![א-ת])פז(?![א-ת])|\bpaz\b/i, /(?<![א-ת])דלק(?![א-ת])/, /\bdelek\b/i, /סונול|sonol/i, /\bten\b|דור\s*אלון|\balon\b/i, /yellow|יילו/i, /תחנת\s*דלק/, /\bfuel\b/i, /תדלוק/]],
  ['transport', [/רב[\s-]*קו|rav[\s-]*kav/i, /רכבת\s*ישראל|israel\s*railways/i, /אגד|egged/i, /דן\s*(?:תחבורה|באר)|\bdan\b/i, /מטרופולין|אפיקים|קווים|נתיב\s*אקספרס|superbus|סופרבוס/i, /moovit|מוביט/i, /gett|גט\s*טקסי/i, /\buber\b/i, /מונית|taxi/i, /הרכבת\s*הקלה/]],
  ['car', [/פנגו|pango/i, /סלופארק|cellopark/i, /חניון|חניה|parking/i, /אחוזות\s*החוף/, /כביש\s*6|כביש\s*חוצה|derech\s*eretz/i, /מנהרות\s*הכרמל/, /נתיב\s*מהיר/, /מוסך|garage/i, /צמיגים|tire/i, /טסט|רישוי/, /שטיפת\s*רכב|car\s*wash/i, /שלמה\s*(?:sixt|סיקסט)|sixt|hertz|הרץ|באדג.ט|budget|אלדן|eldan/i, /ליסינג|leasing/i]],
  ['travel', [/אל\s*על|el\s*al/i, /ישראייר|israir/i, /ארקיע|arkia/i, /booking\.com|בוקינג/i, /airbnb/i, /expedia/i, /agoda/i, /hotels?\.com/i, /מלון|hotel/i, /ryanair|wizz|easyjet|lufthansa|turkish\s*air|aegean|airlines?|airways/i, /נתב.?ג|ben\s*gurion|duty\s*free|james\s*richardson|ג.יימס\s*ריצ/i, /איסתא|issta/i, /דיזנהויז|diesenhaus/i, /שירותי\s*תיירות|travel/i]],
  ['leisure', [/סינמה\s*סיטי|cinema\s*city/i, /יס\s*פלאנט|yes\s*planet/i, /רב\s*חן|lev\s*cinema|לב\s*סמדר/i, /סינמטק|cinematheque/i, /קולנוע|cinema/i, /תיאטרון|הבימה|הקאמרי|theater|theatre/i, /זאפה|zappa/i, /לאן|eventim|tixwise|leaan|כרטיסים/i, /הופעה|concert/i, /ספא|spa\b/i, /פארק|park/i, /מוזיאון|museum/i, /באולינג|bowling/i, /steam|playstation|xbox|nintendo/i, /חדר\s*כושר|gym/i, /ספורט|sport/i, /דקאתלון|decathlon/i, /בריכה/]],
  ['shopping', [/זארה|zara/i, /h\s*&\s*m|\bhm\b/i, /קסטרו|castro/i, /פוקס|fox\b/i, /גולף|golf\b/i, /רנואר|renuar/i, /תמנון|טרמינל\s*x|terminal\s*x/i, /נייקי|nike|אדידס|adidas/i, /אמזון|amazon/i, /עלי\s*אקספרס|aliexpress/i, /shein|שיין/i, /temu|טמו/i, /ebay|איביי/i, /איקאה|ikea/i, /ace\b|אייס/i, /הום\s*סנטר|home\s*center/i, /ksp/i, /באג|bug\b/i, /ivory|אייבורי/i, /מחסני\s*חשמל/, /שקם\s*אלקטריק/, /ביתילי|beitili/i, /המשביר|hamashbir/i, /מקס\s*סטוק|max\s*stock/i, /ניו\s*פארם/, /next\b/i, /אופנה|fashion/i, /נעליים|shoes/i, /פנדורה|pandora/i, /apple\s*store|istore|אייסטור/i, /etsy/i]],
];

// A bank row about securities: it names them outright (ני"ע, ניירות ערך, a fund, a custody fee).
// A bare "דיבידנד" or "קרן" is not enough: those are also pay from one's own company and a pension fund.
const SECURITIES_RE = [
  /ני["״”“'׳`]{1,2}ע/, /נייר(?:ות)?\s*ערך/, /קרן\s*נאמנות|קרנות\s*נאמנות/, /תעוד(?:ת|ות)\s*סל|קרן\s*סל|קרנות\s*סל/,
  /דמי\s*משמרת/, /שוק\s*ההון/,
  /(?:קני(?:י)?ה|קני(?:י)?ת|מכירה|מכירת|פדיון|רכישת?)\s+(?:מניו?ת|אג["״”']?ח|אגרו?ת\s*חוב|מק["״”']?מ)/,
];
export function isSecuritiesText(text) {
  const s = String(text || '');
  return SECURITIES_RE.some((re) => re.test(s));
}

function keywordCategory(desc) {
  const s = String(desc || '');
  for (const [cat, patterns] of KEYWORD_RULES) {
    for (const re of patterns) if (re.test(s)) return cat;
  }
  return null;
}

/**
 * Decide category for a transaction.
 * @param {object} t - { description, memo, amount (agorot), providerCategory }
 * @param {object} ctx - { accountType: 'bank'|'card', rules: Map<normalizedDesc, category> }
 * @returns {{category:string, source:'user'|'provider'|'auto', isCardPayment:boolean}}
 */
export function categorize(t, ctx) {
  const key = normalizeDescription(t.description);
  const isBank = ctx.accountType === 'bank';
  const cardPay = isBank && t.amount < 0 && isCardPaymentDescription(t.description);

  const rule = ctx.rules?.get(key);
  if (rule && isValidCategory(rule)) {
    return { category: rule, source: 'user', isCardPayment: isBank && rule === 'card-payment' };
  }
  if (cardPay) return { category: 'card-payment', source: 'auto', isCardPayment: true };

  const text = `${t.description || ''} ${t.memo || ''}`;
  if (isBank && isSecuritiesText(text)) return { category: 'investments', source: 'auto', isCardPayment: false };

  const known = merchantCategory(t.description);
  if (known) return { category: known, source: 'auto', isCardPayment: false };

  const kw = keywordCategory(t.description) ?? keywordCategory(text);

  // Income/transfer keywords outrank the card provider's generic category.
  if (kw === 'salary' || kw === 'transfers' || kw === 'cash' || kw === 'fees') {
    if (!(kw === 'salary' && t.amount < 0)) return { category: kw, source: 'auto', isCardPayment: false };
  }
  let prov = mapProviderCategory(t.providerCategory);
  // Fuel is fuel only: a known merchant (electricity company, parking / toll road, station) outranks
  // the card company's category here, and a mixed "fuel, electricity and gas" category follows it.
  if (kw && ['fuel', 'bills', 'car'].includes(kw) && (prov === 'fuel-or-bills' || ['fuel', 'bills', 'car', 'transport'].includes(prov))) {
    return { category: kw, source: 'auto', isCardPayment: false };
  }
  if (prov === 'fuel-or-bills') prov = kw ? null : 'fuel'; // unknown merchant there: most often a station
  const digital = looksDigital(String(t.description || ''));
  // A computers / electronics shop sector: a web service is software, anything else is a purchase.
  if (prov === 'tech') prov = kw ? null : digital ? 'software' : 'shopping';
  // Card companies file web services (video calls, hosting) under "communication" with the phone bill.
  if (prov === 'communication' && digital && !kw) prov = 'software';
  if (prov) return { category: prov, source: 'provider', isCardPayment: false };
  if (kw && kw !== 'salary') return { category: kw, source: 'auto', isCardPayment: false };

  // Fallbacks: money coming into a bank account is income unless recognised otherwise.
  if (isBank && t.amount > 0) return { category: 'salary', source: 'auto', isCardPayment: false };
  return { category: 'other', source: 'auto', isCardPayment: false };
}
