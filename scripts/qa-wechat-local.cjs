// End-to-end check for local WeChat import, auto-sync, persistence and UI on a packaged Windows build.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');
const base = path.join(root, '.test-data');
fs.mkdirSync(base, { recursive: true });
const dir = fs.mkdtempSync(path.join(base, 'wechat-local-'));
const dataDir = path.join(dir, 'data');
const profileDir = path.join(dir, 'profile');
const dbDir = path.join(dir, 'wechat', 'xwechat_files', 'wxid_self_b432', 'db_storage');
fs.cpSync(path.join(root, 'tests', 'fixtures', 'wechat'), dbDir, { recursive: true });
const keysFile = path.join(dbDir, 'keys.json');
const env = {
  ...process.env, SHIYU_USER_DATA_DIR: profileDir, SHIYU_DATA_DIR: dataDir,
  SHIYU_WECHAT_DB_DIR: dbDir, SHIYU_WECHAT_KEYS_FILE: keysFile,
};
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'SHIYU_DEMO_MEDIA_DIR', 'SHIYU_TEST_IMPORT_FILE']) delete env[key];
const executablePath = path.resolve(process.argv[2] || path.join(root, 'release/win-unpacked/ShiYu.exe'));
const errors = [];
let app, page;
const ws = () => page.evaluate(() => window.shiyu.getWorkspace());
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
async function open() {
  app = await _electron.launch({ executablePath, cwd: root, args: ['--disable-gpu', '--disable-crash-reporter'], env, timeout: 25000 });
  page = await app.firstWindow({ timeout: 18000 });
  page.setDefaultTimeout(9000);
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.rail');
  const boot = await page.evaluate(() => window.shiyu.bootstrap());
  assert.equal(boot.version, pkg.version);
}
async function waitMessages(count) {
  for (let n = 0; n < 120; n += 1) {
    const current = await ws();
    if (current.messages.length >= count) return current;
    await sleep(250);
  }
  throw new Error(`timed out waiting for ${count} messages`);
}
async function main() {
  await open();
  await page.getByRole('button', { name: '从本机微信读取', exact: true }).first().click();
  await page.waitForSelector('.wx-chat-pick-row');
  assert.equal(await page.locator('.wx-chat-pick-row').count(), 2);
  console.log('OK local WeChat picker: 2 fixture chats');
  await page.getByRole('button', { name: '清空', exact: true }).click();
  await page.locator('.wx-chat-pick-row', { hasText: '周然' }).click();
  assert.match(await page.locator('.wx-chat-pick-title').innerText(), /已选 1 \/ 2/);
  await page.screenshot({ path: path.join(dir, '01-picker.png') });

  await page.locator('.modal-footer-actions').getByRole('button', { name: '读取并预览', exact: true }).click();
  await page.waitForSelector('.import-summary');
  const previewCount = Number((await page.locator('.import-summary-stats strong').first().innerText()).replace(/[^0-9]/g, ''));
  assert.equal(previewCount, 6);
  assert.match(await page.locator('.import-summary').innerText(), /来自本机微信数据库|周然/);
  await page.screenshot({ path: path.join(dir, '02-preview.png') });
  await page.locator('.modal-footer-actions .btn.primary').click();
  await page.waitForSelector('.import-summary', { state: 'hidden' });
  const first = await waitMessages(6);
  assert.equal(first.chats.length, 1);
  assert.equal(first.chats[0].sourceUsername, 'wxid_friend');
  assert.equal(first.wechatSync?.source, 'wechat-local');
  assert.equal(first.wechatSync?.enabled, true);
  assert.deepEqual(first.wechatSync?.chatUsernames, ['wxid_friend']);
  assert.equal(path.resolve(first.wechatSync?.dbDir || ''), path.resolve(dbDir));
  console.log('OK SQLCipher local import: 6 messages, local sync state created');

  // Simulate WeChat committing new encrypted shards. The fixture uses a fixed timestamp
  // (for reproducible unit tests), so lower the persisted cursor to just before it while
  // the app is closed; this also exercises restart persistence of local sync state.
  await app.close(); app = undefined;
  const workspaceFile = path.join(dataDir, 'workspace.json');
  const saved = JSON.parse(fs.readFileSync(workspaceFile, 'utf8'));
  saved.wechatSync.cursorMs = Date.UTC(2026, 11, 23, 2, 20, 0) - 60_000;
  fs.writeFileSync(workspaceFile, JSON.stringify(saved), 'utf8');
  for (const file of ['message/message_0.db', 'message/message_fts.db']) {
    const target = path.join(dbDir, file);
    fs.copyFileSync(path.join(root, 'tests', 'fixtures', 'wechat-updated', file), target);
    const now = new Date(); fs.utimesSync(target, now, now);
  }
  await open();
  assert.equal((await ws()).messages.length, 6, 'local sync state and messages must persist after restart');
  const synced = await waitMessages(8);
  const added = synced.messages.slice(-2);
  assert.deepEqual(added.map(message => message.text), ['自动同步的新消息', '我发出的同步消息']);
  assert.equal(added[0].isSelf, false);
  assert.equal(added[1].isSelf, true);
  assert.ok(synced.wechatSync?.lastSyncAt);
  // The renderer must receive the incremental delta and show the new messages
  // without fetching the whole 170+ MB workspace again.
  await page.locator('.chat-row').first().click();
  await page.locator('.timeline-scroll').waitFor();
  await page.waitForFunction(() => document.querySelector('.timeline-scroll')?.innerText.includes('自动同步的新消息'));
  const timelineText = await page.locator('.timeline-scroll').innerText();
  assert.ok(timelineText.includes('自动同步的新消息'), 'renderer should show received sync message');
  assert.ok(timelineText.includes('我发出的同步消息'), 'renderer should show sent sync message');
  console.log('OK renderer merged incremental sync delta and shows both new messages');
  await sleep(5600);
  assert.equal((await ws()).messages.length, 8, 'polling must not duplicate messages');
  const refresh = await page.evaluate(() => window.shiyu.refreshExports());
  assert.equal(refresh.added, 0);
  console.log('OK automatic local sync added received + sent messages, deduped, manual refresh works');

  await page.locator('.rail').getByRole('button', { name: '设置', exact: true }).click();
  await page.getByText('本机微信自动同步', { exact: true }).waitFor();
  assert.match(await page.locator('.wechat-sync-card').innerText(), /每 5 秒检查一次/);
  await page.screenshot({ path: path.join(dir, '03-settings.png') });
  await page.evaluate(() => window.shiyu.setWechatSyncEnabled(false));
  assert.equal((await ws()).wechatSync?.enabled, false);
  await page.evaluate(() => window.shiyu.setWechatSyncEnabled(true));
  assert.equal((await ws()).wechatSync?.enabled, true);
  console.log('OK Settings control toggles local WeChat sync');

  await app.close(); app = undefined;
  await open();
  const reopened = await ws();
  assert.equal(reopened.messages.length, 8);
  assert.equal(reopened.wechatSync?.enabled, true);
  assert.equal(reopened.wechatSync?.source, 'wechat-local');
  await sleep(1800);
  assert.equal((await ws()).messages.length, 8);
  console.log('OK local WeChat sync state persists after restart, still deduped');
  assert.deepEqual(errors, []);
  console.log('ALL LOCAL WECHAT QA CHECKS PASSED');
  console.log('QA folder', dir);
}
main().catch(async error => {
  console.error(error.stack || error.message);
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(dir, 'failed.png') }).catch(() => {});
  process.exitCode = 1;
}).finally(async () => { if (app) await app.close(); });