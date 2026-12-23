const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ensureDemo } = require('./qa-demo.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-crash');
  const profileDir = path.join(root, '.test-data', 'qa-crash-profile');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(profileDir, { recursive: true, force: true });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = profileDir;
  const port = 9338;
  const child = spawn(path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), [
    `--remote-debugging-port=${port}`, '.', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter',
    '--disable-software-rasterizer', '--force-device-scale-factor=1', `--user-data-dir=${profileDir}`,
  ], { cwd: root, env, detached: true, stdio: ['ignore', 'ignore', 'inherit'] });
  child.unref();
  let browser;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } } catch { /* retry */ }
    await sleep(300);
  }
  if (!browser) throw new Error('CDP not ready');
  await sleep(900);
  let page = browser.contexts()[0].pages().find((p) => p.url().includes('index.html')) || browser.contexts()[0].pages()[0];
  await page.waitForSelector('.rail', { timeout: 20_000 });
  await ensureDemo(page);
  console.log('before crash', await page.locator('.rail i').count(), 'workspace messages', await page.evaluate(async () => (await window.shiyu.getWorkspace()).messages.length));
  const cdp = await page.context().newCDPSession(page);
  try { await cdp.send('Page.crash'); } catch { /* the renderer is expected to crash */ }
  await sleep(3500);
  const pages = browser.contexts()[0].pages();
  console.log('pages after crash', pages.length, pages.map((p) => p.url()));
  page = pages.find((p) => p.url().includes('index.html')) || pages[0];
  if (!page) throw new Error('no page after crash');
  await page.waitForSelector('.rail', { timeout: 20_000 });
  const result = await page.evaluate(async () => ({ messages: (await window.shiyu.getWorkspace()).messages.length, title: document.title }));
  console.log('recovered', result);
  await browser.close();
  try { process.kill(child.pid); } catch { /* ignore */ }
})().catch((error) => { console.error(error); process.exit(1); });
