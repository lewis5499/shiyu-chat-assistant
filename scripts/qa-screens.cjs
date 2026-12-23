const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ensureDemo } = require('./qa-demo.cjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForCdp(port, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return true;
    } catch {
      // keep polling
    }
    await sleep(350);
  }
  return false;
}

async function main() {
  const root = process.cwd();
  const dataDir = process.env.QA_DATA_DIR || path.join(root, '.test-data', 'qa-ui');
  const shotsDir = path.join(root, 'artifacts', 'screenshots');
  fs.mkdirSync(shotsDir, { recursive: true });
  if (!process.env.QA_KEEP_DATA) fs.rmSync(dataDir, { recursive: true, force: true });
  const port = Number(process.env.QA_PORT || 9333);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = path.join(root, '.test-data', 'qa-userdata');
  const exe = process.env.QA_EXE || path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const baseArgs = process.env.QA_EXE ? [] : ['.'];
  const child = spawn(
    exe,
    [
      `--remote-debugging-port=${port}`,
      ...baseArgs,
      '--no-sandbox',
      '--disable-gpu',
      '--disable-crash-reporter',
      '--disable-software-rasterizer',
      '--force-device-scale-factor=1',
      `--user-data-dir=${path.join(root, '.test-data', 'qa-userdata')}`,
    ],
    { cwd: root, env, detached: true, stdio: 'ignore', windowsHide: false },
  );
  child.unref();
  if (!(await waitForCdp(port))) throw new Error('CDP endpoint did not start');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  await sleep(1200);
  const context = browser.contexts()[0];
  let page = context.pages().find((p) => p.url().includes('index.html'));
  if (!page) {
    page = context.pages()[0];
  }
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.log('[console error]', msg.text());
  });
  page.on('pageerror', (error) => console.log('[pageerror]', error.message));
  await page.waitForSelector('.rail', { timeout: 15_000 });
  await page.waitForTimeout(2000);
  await ensureDemo(page);
  await page.screenshot({ path: path.join(shotsDir, '01-dashboard.png') });
  console.log('dashboard loaded', await page.locator('.page-head h1').allTextContents());
  const rail = page.locator('.rail');
  const labels = ['首页', '总结', '待办', '聊天', '提问', '导出'];
  for (let i = 0; i < labels.length; i += 1) {
    await rail.getByRole('button', { name: labels[i], exact: true }).click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(shotsDir, `0${i + 2}-${labels[i]}.png`) });
    console.log('page', labels[i], await page.locator('.page-head h1').first().textContent());
  }
  await rail.getByRole('button', { name: '设置', exact: true }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shotsDir, '08-设置.png') });
  console.log('settings loaded');
  await browser.close();
  // CDP close only closes the browser connection; close the test window explicitly.
  try {
    process.kill(child.pid);
  } catch {
    // ignore
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
