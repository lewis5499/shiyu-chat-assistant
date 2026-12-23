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

async function main() {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-empty');
  const userDataDir = path.join(root, '.test-data', 'qa-empty-userdata');
  const shotsDir = path.join(root, 'artifacts', 'screenshots', 'empty');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(userDataDir, { recursive: true, force: true });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = userDataDir;
  const exe = process.env.QA_EXE || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const child = spawn(
    exe,
    ['--remote-debugging-port=9345', ...(process.env.QA_EXE ? [] : ['.']), '--no-sandbox', '--disable-gpu', '--disable-crash-reporter', '--force-device-scale-factor=1', `--user-data-dir=${userDataDir}`],
    { cwd: root, env, detached: true, stdio: 'ignore', windowsHide: false },
  );
  child.unref();
  if (!(await waitForCdp(9345))) throw new Error('CDP endpoint did not start');
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9345');
  const context = browser.contexts()[0];
  const page = context.pages().find((p) => p.url().includes('index.html')) || context.pages()[0];
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.rail', { timeout: 15_000 });
  await page.waitForTimeout(1200);

  const fresh = await page.evaluate(async () => {
    const ws = await window.shiyu.getWorkspace();
    return { chats: ws.chats.length, messages: ws.messages.length, tasks: ws.tasks.length, reports: ws.reports.length, demo: ws.demo };
  });
  console.log('fresh workspace:', JSON.stringify(fresh));
  if (fresh.chats || fresh.messages || fresh.tasks || fresh.reports || fresh.demo) throw new Error('first launch is not empty');
  console.log('dashboard empty card:', (await page.locator('.empty-workspace-card').innerText()).replace(/\n+/g, ' | ').slice(0, 220));
  await page.screenshot({ path: path.join(shotsDir, '01-dashboard.png') });

  // Empty state must survive a restart — no demo is generated on subsequent starts.
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.rail', { timeout: 15_000 });
  await page.waitForTimeout(900);
  const afterReload = await page.evaluate(async () => (await window.shiyu.getWorkspace()).messages.length);
  console.log('messages after reload with no demo:', afterReload);
  if (afterReload !== 0) throw new Error('reload generated unexpected demo data');

  const rail = page.locator('.rail');
  const pages = [
    ['总结', '02-reports.png'],
    ['待办', '03-work.png'],
    ['聊天', '04-chat.png'],
    ['提问', '05-ask.png'],
    ['导出', '06-export.png'],
    ['设置', '07-settings.png'],
  ];
  for (const [label, file] of pages) {
    await rail.getByRole('button', { name: label, exact: true }).click();
    await page.waitForTimeout(650);
    await page.screenshot({ path: path.join(shotsDir, file) });
    const summary = (await page.locator('.page-body').first().innerText()).replace(/\s+/g, ' ').slice(0, 130);
    console.log(`empty ${label}:`, summary);
  }
  console.log('settings has import sample button:', await page.getByRole('button', { name: /导入示例数据/ }).count());
  console.log('empty page errors:', JSON.stringify(errors));
  if (errors.length > 0) throw new Error('empty workspace produced renderer errors');

  // Explicitly import the sample dataset from the empty dashboard.
  await rail.getByRole('button', { name: '首页', exact: true }).click();
  await page.waitForTimeout(600);
  const sampleButton = page.locator('.empty-workspace-card').getByRole('button', { name: /导入示例数据/ });
  console.log('dashboard sample button:', (await sampleButton.innerText()).trim());
  await sampleButton.click();
  await page.waitForSelector('.empty-workspace-card', { state: 'detached', timeout: 20_000 });
  await page.waitForTimeout(900);
  const loaded = await page.evaluate(async () => {
    const ws = await window.shiyu.getWorkspace();
    return { chats: ws.chats.length, messages: ws.messages.length, demo: ws.demo, demoExplicit: ws.demoExplicit, badge: [...document.querySelectorAll('.demo-badge')].map((el) => el.textContent) };
  });
  console.log('after explicit sample import:', JSON.stringify(loaded));
  // The sample dataset is generated relative to "now" (today's messages depend
  // on the current hour), so its message count varies slightly around ~500.
  if (loaded.messages < 400 || loaded.messages > 700 || loaded.chats !== 8 || loaded.demo !== true || loaded.demoExplicit !== true) throw new Error('explicit sample import failed');
  await page.screenshot({ path: path.join(shotsDir, '08-sample-loaded.png') });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.rail', { timeout: 15_000 });
  await page.waitForTimeout(900);
  const persisted = await page.evaluate(async () => (await window.shiyu.getWorkspace()).messages.length);
  console.log('sample messages after reload:', persisted);
  if (persisted !== loaded.messages) throw new Error('explicit sample did not persist');
  console.log('final errors:', JSON.stringify(errors));
  await browser.close();
  try { process.kill(child.pid); } catch { /* ignore */ }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
