const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForCdp(port, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return true; } catch { /* keep polling */ }
    await sleep(300);
  }
  return false;
}

async function waitUntil(page, fn, arg, timeoutMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await page.evaluate(fn, arg)) return;
    await sleep(400);
  }
  throw new Error('timed out waiting for condition');
}

async function main() {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-wechat-range');
  const userDataDir = path.join(root, '.test-data', 'qa-wechat-range-profile');
  const shotsDir = path.join(root, 'artifacts', 'screenshots', 'wechat-range');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(userDataDir, { recursive: true, force: true });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = userDataDir;
  const child = spawn(
    path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    ['--remote-debugging-port=9348', '.', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter', '--force-device-scale-factor=1', `--user-data-dir=${userDataDir}`],
    { cwd: root, env, detached: true, stdio: 'ignore', windowsHide: false },
  );
  child.unref();
  if (!(await waitForCdp(9348))) throw new Error('CDP endpoint did not start');
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9348');
  const context = browser.contexts()[0];
  const page = context.pages().find((p) => p.url().includes('index.html')) || context.pages()[0];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.waitForSelector('.rail', { timeout: 20_000 });
  await page.waitForTimeout(900);
  const rail = page.locator('.rail');

  async function openPicker() {
    await rail.getByRole('button', { name: '导出', exact: true }).click();
    await page.waitForTimeout(500);
    await page.locator('.page-actions').getByRole('button', { name: /从本机微信读取/ }).click();
    await page.waitForSelector('.wx-chat-pick-row', { timeout: 90_000 });
    await page.waitForTimeout(400);
  }

  await openPicker();
  const total = await page.locator('.wx-chat-pick-row').count();
  console.log('all chats in picker:', total);
  await page.getByRole('button', { name: '清空', exact: true }).click();
  console.log('after clear:', (await page.locator('.wx-chat-pick-title').innerText()).replace(/\n/g, ' '));
  const firstName = (await page.locator('.wx-chat-pick-main strong').first().innerText()).trim();
  await page.locator('.wx-chat-pick-row').first().click();
  console.log('selected one chat:', firstName, '|', (await page.locator('.wx-chat-pick-title').innerText()).replace(/\n/g, ' '));
  await page.screenshot({ path: path.join(shotsDir, '01-picker-one-chat.png') });
  await page.getByRole('button', { name: /^读取并预览$/ }).click();
  await page.waitForSelector('.import-summary', { timeout: 120_000 });
  await page.waitForTimeout(300);
  const firstHeader = (await page.locator('.modal-header p').innerText()).replace(/\n/g, ' | ');
  const firstCount = Number((await page.locator('.import-summary-stats strong').first().innerText()).replace(/[^0-9]/g, ''));
  console.log('selected preview:', firstHeader, '| messages:', firstCount, '| chat:', await page.locator('.import-summary h3').innerText());
  await page.screenshot({ path: path.join(shotsDir, '02-selected-preview.png') });
  console.log('commit button label:', (await page.locator('.modal-footer .btn.primary').innerText()).trim());
  await page.locator('.modal-footer .btn.primary').click();
  await waitUntil(page, async () => (await window.shiyu.getWorkspace()).messages.length > 0, null, 60_000);
  await page.waitForTimeout(700);
  const single = await page.evaluate(async () => {
    const ws = await window.shiyu.getWorkspace();
    const chats = ws.chats.filter((chat) => chat.sourceUsername);
    return {
      chats: ws.chats.length,
      messages: ws.messages.length,
      sourceChats: chats.length,
      sourceUsername: chats[0]?.sourceUsername,
      allMessagesInOneChat: ws.messages.every((m) => m.chatId === chats[0]?.id),
      syncChats: ws.wechatSync?.chatUsernames.length,
      syncMatches: ws.wechatSync?.chatUsernames[0] === chats[0]?.sourceUsername,
    };
  });
  console.log('after single-chat import:', JSON.stringify(single));
  if (single.chats !== 1 || single.sourceChats !== 1 || !single.allMessagesInOneChat || single.syncChats !== 1 || !single.syncMatches) {
    throw new Error('chat selection did not restrict import to one chat');
  }

  // Reopen and check that "全部历史" returns at least as much history for a chosen chat.
  await openPicker();
  await page.getByRole('button', { name: '全部历史', exact: true }).click();
  await page.getByRole('button', { name: '清空', exact: true }).click();
  await page.locator('.wx-chat-search input').fill(firstName);
  await page.waitForTimeout(300);
  const searched = await page.locator('.wx-chat-pick-main strong').allInnerTexts();
  const matchIndex = searched.findIndex((name) => name.trim() === firstName);
  console.log('search results for selected name:', searched.length, 'matchIndex:', matchIndex);
  if (matchIndex < 0) throw new Error('selected chat not found after search');
  await page.locator('.wx-chat-pick-row').nth(matchIndex).click();
  await page.screenshot({ path: path.join(shotsDir, '03-all-history-picker.png') });
  await page.getByRole('button', { name: /^读取并预览$/ }).click();
  await page.waitForSelector('.import-summary', { timeout: 180_000 });
  await page.waitForTimeout(300);
  const allHeader = (await page.locator('.modal-header p').innerText()).replace(/\n/g, ' | ');
  const allCount = Number((await page.locator('.import-summary-stats strong').first().innerText()).replace(/[^0-9]/g, ''));
  console.log('all-history preview:', allHeader, '| messages:', allCount);
  await page.screenshot({ path: path.join(shotsDir, '04-all-history-preview.png') });
  if (!(allCount > firstCount)) throw new Error('all-history import did not include older messages');
  await page.locator('.modal-footer .btn.secondary').click();
  await page.waitForTimeout(400);

  // Custom range controls should appear and default to a valid range.
  await openPicker();
  await page.locator('.wx-range-tabs').getByRole('button', { name: '自定义', exact: true }).click();
  await page.waitForTimeout(300);
  console.log('custom date fields:', await page.locator('.wx-range-dates .ui-date-trigger').count());
  console.log('picker block labels:', (await page.locator('.wx-import-block .wx-block-head').allInnerTexts()).map((t) => t.replace(/\n/g, ' ')));
  await page.screenshot({ path: path.join(shotsDir, '05-custom-range.png') });
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.waitForTimeout(300);
  console.log('errors:', JSON.stringify(errors));
  if (errors.length > 0) throw new Error('renderer errors during range/selection QA');
  await browser.close();
  try { process.kill(child.pid); } catch { /* ignore */ }
}

main().catch((error) => { console.error(error); process.exitCode = 1; process.exit(1); });
