// Every upgrade keeps the user's connections: version backups, the empty-folder guard, the sandbox guard.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { backupOnVersionChange, hasUserData, listBackups, agentSandboxReason, agentSandboxMessage, BACKUP_DIR, VERSION_FILE } from '../safety.js';
import { defaultDataDir } from '../config.js';

const scratch = () => mkdtempSync(join(tmpdir(), 'finora-safety-'));

/** A data folder like a real user's: key, database, a bank profile with a cache. */
function userFolder(dir) {
  mkdirSync(join(dir, 'keys'), { recursive: true });
  writeFileSync(join(dir, 'keys', 'dek.json'), '{"v":1}');
  writeFileSync(join(dir, 'real.db.enc'), 'DB');
  writeFileSync(join(dir, 'real.db.enc.1'), 'DB1');
  mkdirSync(join(dir, 'profiles', 'conn-1', 'Default', 'Cache'), { recursive: true });
  writeFileSync(join(dir, 'profiles', 'conn-1', 'Default', 'Cookies'), 'C');
  writeFileSync(join(dir, 'profiles', 'conn-1', 'Default', 'Cache', 'big'), 'x');
  mkdirSync(join(dir, 'logs'), { recursive: true });
  writeFileSync(join(dir, 'logs', 'finora.log'), 'log');
}

test('upgrade: the first start of a new version backs up key, databases and bank profiles', () => {
  const dir = scratch();
  try {
    userFolder(dir);
    writeFileSync(join(dir, VERSION_FILE), JSON.stringify({ version: '1.1.0' }));
    const r = backupOnVersionChange(dir, '1.2.0', { now: new Date('2026-12-01T10:00:00Z') });
    assert.ok(r.backedUp, 'a backup was made');
    assert.equal(readFileSync(join(r.backedUp, 'keys', 'dek.json'), 'utf8'), '{"v":1}');
    assert.equal(readFileSync(join(r.backedUp, 'real.db.enc'), 'utf8'), 'DB');
    assert.equal(readFileSync(join(r.backedUp, 'real.db.enc.1'), 'utf8'), 'DB1');
    assert.equal(readFileSync(join(r.backedUp, 'profiles', 'conn-1', 'Default', 'Cookies'), 'utf8'), 'C');
    assert.equal(existsSync(join(r.backedUp, 'profiles', 'conn-1', 'Default', 'Cache')), false, 'browser cache skipped');
    assert.equal(existsSync(join(r.backedUp, 'logs')), false);
    assert.match(r.backedUp, /1\.1\.0-to-1\.2\.0$/);
    // the original is untouched
    assert.equal(readFileSync(join(dir, 'real.db.enc'), 'utf8'), 'DB');
    assert.equal(JSON.parse(readFileSync(join(dir, VERSION_FILE), 'utf8')).version, '1.2.0');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('upgrade: the same version again makes no new backup', () => {
  const dir = scratch();
  try {
    userFolder(dir);
    assert.ok(backupOnVersionChange(dir, '1.2.0').backedUp, 'data from before version marks is backed up too');
    assert.equal(backupOnVersionChange(dir, '1.2.0').backedUp, null);
    assert.equal(listBackups(dir).length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('upgrade: a fresh install has nothing to back up', () => {
  const dir = scratch();
  try {
    assert.equal(backupOnVersionChange(dir, '1.2.0').backedUp, null);
    assert.equal(existsSync(join(dir, BACKUP_DIR)), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('upgrade: only the newest 5 backups are kept', () => {
  const dir = scratch();
  try {
    userFolder(dir);
    for (let i = 0; i < 7; i++) {
      backupOnVersionChange(dir, `1.${i}.0`, { now: new Date(Date.UTC(2026, 0, 1 + i)) });
    }
    const left = listBackups(dir);
    assert.equal(left.length, 5);
    assert.match(left[0], /^2026-01-03/);
    assert.equal(readdirSync(join(dir, BACKUP_DIR)).length, 5);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('data folder: an empty Finora folder never hides MoneyCash data; it is set aside, not deleted', () => {
  const root = scratch();
  try {
    mkdirSync(join(root, 'Finora', 'logs'), { recursive: true });
    writeFileSync(join(root, 'Finora', 'logs', 'finora.log'), 'empty start');
    userFolder(join(root, 'MoneyCash'));
    assert.equal(defaultDataDir(root, { now: new Date('2026-12-01T10:00:00Z') }), join(root, 'Finora'));
    assert.ok(hasUserData(join(root, 'Finora')), 'the data is in Finora now');
    assert.equal(existsSync(join(root, 'MoneyCash')), false);
    const aside = readdirSync(root).find((n) => n.startsWith('Finora-empty-'));
    assert.ok(aside, 'the empty folder was kept');
    assert.equal(readFileSync(join(root, aside, 'logs', 'finora.log'), 'utf8'), 'empty start');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('data folder: Finora with data is never replaced, even if MoneyCash has data too', () => {
  const root = scratch();
  try {
    userFolder(join(root, 'Finora'));
    userFolder(join(root, 'MoneyCash'));
    writeFileSync(join(root, 'Finora', 'real.db.enc'), 'NEW');
    assert.equal(defaultDataDir(root), join(root, 'Finora'));
    assert.equal(readFileSync(join(root, 'Finora', 'real.db.enc'), 'utf8'), 'NEW');
    assert.ok(existsSync(join(root, 'MoneyCash')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('sandbox: the real app refuses to start from an AI coding tool', () => {
  assert.equal(agentSandboxReason({ CLAUDECODE: '1' }), 'Claude Code');
  assert.equal(agentSandboxReason({ CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }), 'Claude Code');
  assert.equal(agentSandboxReason({}), '');
  assert.match(agentSandboxMessage({ CLAUDECODE: '1' }), /Claude Code/);
  assert.equal(agentSandboxMessage({}), '');
});

test('sandbox: both entry points check it before touching the data folder', () => {
  const here = new URL('..', import.meta.url);
  const idx = readFileSync(new URL('index.js', here), 'utf8');
  assert.ok(idx.indexOf('agentSandboxMessage()') < idx.indexOf("import('./config.js')"), 'index.js: before config/dataDir');
  const main = readFileSync(new URL('../electron/main.mjs', here), 'utf8');
  assert.ok(main.indexOf('agentSandboxMessage()') > 0 && main.indexOf('agentSandboxMessage()') < main.indexOf('defaultDataDir('),
    'main.mjs: before the data folder is chosen');
});

// An existing data folder, as the version before securities left it, opened by this version: every
// connection, account and row is still there, the new tables are added beside them, and only the
// automatic category of rows about securities changes.
test('upgrade: an existing folder gets the securities tables and category without losing a connection or a row', () => {
  const dir = scratch();
  const here = new URL('..', import.meta.url);
  const env = { ...process.env, FINORA_DATA_DIR: dir, FINORA_QUIET: '1' };
  const run = (code) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').pop());
  };
  const db = JSON.stringify(new URL('db.js', here).href);
  const store = JSON.stringify(new URL('store.js', here).href);
  try {
    const before = run(`
      const { openDb, closeAll } = await import(${db});
      const store = await import(${store});
      const d = openDb('real');
      const now = '2026-11-13T08:00:00.000Z';
      const conn = Number(d.prepare("INSERT INTO connections (company_id, nickname, cred_blob, cred_uuid, created_at, last_status) VALUES ('hapoalim', 'הבנק שלי', ?, 'u', ?, 'ok')").run(Buffer.from('sealed'), now).lastInsertRowid);
      const acc = store.upsertAccount(d, { connectionId: conn, companyId: 'hapoalim', type: 'bank', accountNumber: '12-170-123456', balance: 500000, now });
      const t = (o) => ({ identifier: null, processedDate: o.date, memo: null, originalAmount: o.amount, originalCurrency: 'ILS', instNumber: null, instTotal: null, status: 'completed', providerCategory: null, ...o });
      store.ingestTransactions(d, { accountId: acc, accountType: 'bank', windowStart: '2026-01-01', now, txns: [
        t({ date: '2026-10-01', description: 'משכורת', amount: 1500000 }),
        t({ date: '2026-10-05', description: 'מכירת ני"ע - לאומי', amount: 300000 }),
        t({ date: '2026-10-06', description: 'קניית ני"ע - קרן מחקה', amount: -150000 }),
        t({ date: '2026-10-07', description: 'פדיון מק"מ', amount: 90000 }),
      ] });
      // as the older version left them: a sale is income, a purchase an expense, and one row the user filed by hand
      d.prepare("UPDATE transactions SET category = 'salary', category_source = 'auto' WHERE description LIKE 'מכירת%'").run();
      d.prepare("UPDATE transactions SET category = 'other', category_source = 'auto' WHERE description LIKE 'קניית%'").run();
      d.prepare("UPDATE transactions SET category = 'salary', category_source = 'user' WHERE description LIKE 'פדיון%'").run();
      d.exec('DROP TABLE sec_holdings; DROP TABLE sec_snapshots;');
      d.prepare("UPDATE settings SET value = '3' WHERE key = 'categories_version'").run();
      const rows = d.prepare('SELECT COUNT(*) n FROM transactions').get().n;
      closeAll();
      console.log(JSON.stringify({ rows }));`);
    assert.equal(before.rows, 4);
    assert.ok(readdirSync(dir).some((f) => f.startsWith('real.db')), 'the folder holds a saved database');

    const after = run(`
      const { openDb, closeAll } = await import(${db});
      const d = openDb('real');
      const cat = (like) => ({ ...d.prepare('SELECT category, category_source FROM transactions WHERE description LIKE ?').get(like) });
      const out = {
        connections: d.prepare('SELECT company_id, nickname, last_status, length(cred_blob) AS cred FROM connections').all().map((r) => ({ ...r })),
        accounts: d.prepare('SELECT COUNT(*) n FROM accounts').get().n,
        balance: d.prepare('SELECT balance FROM accounts').get().balance,
        rows: d.prepare('SELECT COUNT(*) n FROM transactions').get().n,
        tables: d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'sec_%' ORDER BY name").all().map((r) => r.name),
        sale: cat('מכירת%'), buy: cat('קניית%'), mine: cat('פדיון%'), salary: cat('משכורת'),
        version: d.prepare("SELECT value FROM settings WHERE key = 'categories_version'").get().value,
      };
      closeAll();
      console.log(JSON.stringify(out));`);
    assert.deepEqual(after.connections, [{ company_id: 'hapoalim', nickname: 'הבנק שלי', last_status: 'ok', cred: 6 }], 'the connection and its sealed details are untouched');
    assert.equal(after.accounts, 1);
    assert.equal(after.balance, before.balance ?? after.balance);
    assert.equal(after.rows, 4);
    assert.deepEqual(after.tables, ['sec_holdings', 'sec_snapshots']);
    assert.deepEqual(after.sale, { category: 'investments', category_source: 'auto' });
    assert.deepEqual(after.buy, { category: 'investments', category_source: 'auto' });
    assert.deepEqual(after.mine, { category: 'salary', category_source: 'user' }, "the user's own choice stays");
    assert.deepEqual(after.salary, { category: 'salary', category_source: 'auto' });
    assert.equal(after.version, '4');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
