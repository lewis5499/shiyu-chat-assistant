const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForCdp(port, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return true;
    } catch { /* keep polling */ }
    await sleep(300);
  }
  return false;
}

async function main() {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-wechat-import');
  const userDataDir = path.join(root, '.test-data', 'qa-wechat-userdata');
  const shotsDir = path.join(root, 'artifacts', 'screenshots', 'wechat');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(userDataDir, { recursive: true, force: true });
  const port = 9342;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = userDataDir;
  const exe = process.env.QA_EXE || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const child = spawn(
    exe,
    [
      `--remote-debugging-port=${port}`, ...(process.env.QA_EXE ? [] : ['.']),
      '--no-sandbox', '--disable-gpu', '--disable-crash-reporter',
      '--force-device-scale-factor=1', `--user-data-dir=${userDataDir}`,
    ],
    { cwd: root, env, detached: true, stdio: 'ignore', windowsHide: false },
  );
  child.unref();
  if (!(await waitForCdp(port))) throw new Error('CDP endpoint did not start');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  let page = context.pages().find((p) => p.url().includes('index.html')) || context.pages()[0];
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.rail', { timeout: 15_000 });
  await page.waitForTimeout(1500);
  const initial = await page.evaluate(async () => {
    const ws = await window.shiyu.getWorkspace();
    return { chats: ws.chats.length, messages: ws.messages.length, demo: ws.demo };
  });
  console.log('default workspace (must be empty):', JSON.stringify(initial));
  if (initial.chats !== 0 || initial.messages !== 0 || initial.demo) throw new Error('default workspace is not empty');
  const rail = page.locator('.rail');
  await rail.getByRole('button', { name: '导出', exact: true }).click();
  await page.waitForTimeout(600);
  console.log('reading wechat databases...');
  const started = Date.now();
  await page.locator('.page-actions').getByRole('button', { name: /从本机微信读取/ }).click();
  await page.waitForSelector('.wx-chat-pick-row', { timeout: 90_000 });
  await page.waitForTimeout(350);
  console.log('wechat picker chats:', await page.locator('.wx-chat-pick-row').count(), '|', (await page.locator('.wx-chat-pick-title').innerText()).replace(/\n/g, ' '));
  console.log('range options:', await page.locator('.wx-range-tabs button').allTextContents());
  await page.screenshot({ path: path.join(shotsDir, '01-wechat-picker.png') });
  await page.getByRole('button', { name: /^读取并预览$/ }).click();
  await page.waitForSelector('.import-summary', { timeout: 90_000 });
  console.log('preview took ms:', Date.now() - started);
  console.log('preview:', await page.locator('.import-summary').innerText());
  console.log('warnings:', await page.locator('.inline-alert.warning').allInnerTexts());
  console.log('type chips:', await page.locator('.import-type-row').innerText());
  console.log('wechat badge:', await page.locator('.import-section .badge-soft').allInnerTexts());
  console.log('self select:', (await page.locator('.self-select-wrap .ui-select-trigger').innerText()).trim());
  await page.screenshot({ path: path.join(shotsDir, '01-preview.png') });
  await page.waitForTimeout(300);
  const selfSelect = page.locator('.self-select-wrap .ui-select-trigger');
  await selfSelect.click();
  await page.waitForSelector('.ui-select-menu');
  console.log('identity menu options:', await page.locator('.ui-select-menu .ui-select-option').count());
  await page.screenshot({ path: path.join(shotsDir, '02-identity-menu.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  console.log('escape closes only the menu, modal still open:', await page.locator('.import-summary').count() === 1 && await page.locator('.ui-select-menu').count() === 0);
  console.log('commit button:', (await page.locator('.modal-footer-actions .btn.primary').innerText()).trim());
  const commitStart = Date.now();
  await page.locator('.modal-footer-actions .btn.primary').click();
  await page.waitForFunction(() => !document.querySelector('.import-summary'), null, { timeout: 90_000 });
  await page.waitForTimeout(800);
  console.log('commit took ms:', Date.now() - commitStart);
  const stats = await page.evaluate(async () => {
    const ws = await window.shiyu.getWorkspace();
    const types = {};
    let self = 0;
    let empty = 0;
    let withDuration = 0;
    for (const m of ws.messages) {
      types[m.type] = (types[m.type] || 0) + 1;
      if (m.isSelf) self += 1;
      if (!m.text) empty += 1;
      if (m.durationSec) withDuration += 1;
    }
    return {
      chats: ws.chats.length, messages: ws.messages.length, self, empty, withDuration, types,
      demo: ws.demo, selfId: ws.selfId, selfName: ws.selfName,
      firstChat: ws.chats[0] ? { kind: ws.chats[0].kind, category: ws.chats[0].category, messages: ws.messages.filter((m) => m.chatId === ws.chats[0].id).length } : null,
      sorted: ws.messages.every((m, i) => i === 0 || ws.messages[i - 1].timestamp <= m.timestamp),
      privateChats: ws.chats.filter((c) => c.kind === 'private').length,
      groupChats: ws.chats.filter((c) => c.kind === 'group').length,
    };
  });
  console.log('workspace after import:', JSON.stringify(stats));
  console.log('workspace sync:', JSON.stringify(await page.evaluate(async () => {
    const ws = await window.shiyu.getWorkspace();
    return {
      enabled: ws.wechatSync?.enabled,
      chats: ws.wechatSync?.chatUsernames.length,
      sourceChats: ws.chats.filter((c) => c.sourceUsername).length,
      hasSignatures: Object.keys(ws.wechatSync?.signatures || {}).length,
      cursorMs: ws.wechatSync?.cursorMs,
    };
  })));
  console.log('toast:', await page.locator('.toast').allInnerTexts());
  await page.screenshot({ path: path.join(shotsDir, '03-after-import.png') });
  await rail.getByRole('button', { name: '聊天', exact: true }).click();
  await page.waitForTimeout(1200);
  console.log('chat rows:', await page.locator('.chat-row').count(), 'message rows:', await page.locator('.message-row').count());
  await page.screenshot({ path: path.join(shotsDir, '04-chat-after-import.png') });
  await rail.getByRole('button', { name: '首页', exact: true }).click();
  await page.waitForTimeout(1000);
  console.log('dashboard h1:', await page.locator('.page-head h1').first().innerText());
  console.log('errors:', JSON.stringify(errors));
  await browser.close();
  try { process.kill(child.pid); } catch { /* ignore */ }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
