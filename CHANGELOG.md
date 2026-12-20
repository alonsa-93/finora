# Finora: what changed in each version · מה השתנה בכל גרסה

[עברית](#עברית) · [English](#english)

<div dir="rtl">

## עברית

### גרסה 1.1.9 · 20 בדצמבר 2026

**התיק בבנק נקרא מהמסך, לפי כותרות הטבלה.**

- בעבר Finora ניחשה את התיק מתוך הנתונים שאתר הבנק טוען מאחורי הקלעים. לכל בנק יש שם מבנה אחר, והניחוש יכול היה להיתפס על רשימת מדדי הבורסה במקום על התיק.
- עכשיו, בזמן שחלון הבנק פתוח, Finora קוראת את הטבלה שרואים על המסך ומזהה את התיק לפי כותרות העמודות: שם נייר, כמות, שער, שווי. הכותרות האלה דומות בכל הבנקים. Finora לא לוחצת ולא מקלידה דבר באתר.
- מסך האישור ("זה התיק שלך?") מציג גם שער וסכום כולל עד האגורה, כדי להשוות למה שמופיע בבנק.
- אם בנתוני האתר נמצאת רשימה עם אותם ניירות, התיק מתעדכן לבד בכל סנכרון. אם לא, הוא נשמר נכון לעכשיו ומתעדכן בלחיצה על "לעדכן מהבנק".
- בלי טבלת תיק על המסך, רשימה מהנתונים מוצעת רק כשכמות כפול שער שווה לשווי.
- כל ניסיון לימוד שומר במחשב קובץ עם מבנה המסך בלבד (כותרות ושמות שדות, בלי סכומים ובלי שמות ניירות). הקובץ לא נשלח לשום מקום.
- עוד לא: תשואה לכל נייר כשהבנק לא מציג את מחיר הקנייה בטבלת התיק.

### גרסה 1.1.8 · 20 בדצמבר 2026

- לימוד התיק מחכה עד שסוגרים את חלון הבנק (עד 5 דקות), ולא נעצר ברשימה הראשונה שנראית כמו תיק.
- ליד בנק הפועלים מופיע היכן התיק נמצא באתר: בתפריט בצד שמאל, למטה, "שוק ההון".

### גרסה 1.1.7 · 20 בדצמבר 2026

- הצעד החד-פעמי שמחבר את התיק שבבנק מופיע בראש לשונית "ניירות ערך", ובאריח של הסקירה יש כפתור "לחבר את התיק". בלי הצעד הזה אין שווי תיק ואין תשואה להציג.

### גרסה 1.1.6 · 18 בדצמבר 2026

- הסקירה מראה איפה עומדים עכשיו: היתרה בבנק, מה הצטבר בכרטיסים מאז יום החיוב, ההכנסות מתחילת החודש וההכנסה החודשית הממוצעת.
- לשונית חדשה, "ניירות ערך": כמה הופקד, כמה נמשך, שווי התיק, התשואה על הכסף ותשואה לכל נייר. סיכום קצר מופיע גם בסקירה.

### גרסה 1.1.5 · 18 בדצמבר 2026

- הכניסה ל-Max חזרה לעבוד. תקלה בצד האתר כבר לא מוצגת כאילו הפרטים שגויים.

### גרסה 1.1.4 · 17 בדצמבר 2026

- הסקירה והסיכום השנתי נבנו מחדש סביב מסקנות: האם החודש רגיל, כמה יישאר, ומה כדאי לבדוק.

### גרסה 1.1.3 · 3 בדצמבר 2026

- הקטגוריה נקבעת לפי בית העסק, ולא לפי הענף שחברת האשראי רשמה.

### גרסה 1.1.2 · 23 בנובמבר 2026

- חבילות הפצה שרצות גם כש-Smart App Control פועל: התקנה רגילה וגרסה ניידת, בלי קובץ הרצה לא חתום.
- נדרש Node.js 26.

### גרסה 1.1.1 · 23 בנובמבר 2026

- החיבורים לבנקים ולכרטיסים נשמרים בכל שדרוג, עם גיבוי אוטומטי לפני המעבר לגרסה חדשה.

</div>

## English

### 1.1.9 · 20 December 2026

**The bank portfolio is read from the screen, by the headers of its table.**

- Finora used to guess the portfolio from the data a bank's site loads behind the scenes. Every bank builds that differently, and the guess could land on a list of market indices instead of the portfolio.
- Now, while the bank window is open, Finora reads the table that is on the screen and recognises the portfolio by its column headers: paper name, quantity, price, worth. These are much the same at every bank. Finora never clicks or types on the site.
- The confirm screen ("is this your portfolio?") also shows the price and a total to the agora, to compare with the bank.
- If the site's data holds a list with the same papers, the portfolio updates by itself on every sync. If not, it is kept as of now and refreshed with "לעדכן מהבנק" (update from the bank).
- With no portfolio table on the screen, a list from the data is offered only when quantity × price = worth.
- Every learning run keeps a file on the computer with the structure of the screen only (headers and field names, no amounts and no paper names). It is not sent anywhere.
- Not yet: return per paper when the bank does not show the purchase price in the portfolio table.

### 1.1.8 · 20 December 2026

- Learning the portfolio waits until the bank window is closed (up to 5 minutes) instead of stopping at the first list that looks like one.
- Bank Hapoalim shows where the portfolio is on the site: the left menu, at the bottom, "שוק ההון" (capital market).

### 1.1.7 · 20 December 2026

- The one-time step that connects the bank portfolio is at the top of the securities tab, and the overview tile has a button for it. Without that step there is no portfolio value and no return to show.

### 1.1.6 · 18 December 2026

- The overview shows where things stand now: the bank balance, what has built up on the cards since the charge day, income since the start of the month, and the average monthly income.
- A new securities tab: deposited, withdrawn, portfolio value, return on the money, and return per paper. A short summary is on the overview too.

### 1.1.5 · 18 December 2026

- Max login works again. A failure on the site's side is no longer shown as wrong details.

### 1.1.4 · 17 December 2026

- The overview and the annual summary were rebuilt around conclusions: is this month normal, how much will be left, and what is worth checking.

### 1.1.3 · 3 December 2026

- A transaction's category follows the merchant, not the sector the card company recorded.

### 1.1.2 · 23 November 2026

- Release packages that run with Smart App Control on: a regular install and a portable version, with no unsigned executable.
- Node.js 26 is required.

### 1.1.1 · 23 November 2026

- Bank and card connections are kept through every upgrade, with an automatic backup before moving to a new version.
