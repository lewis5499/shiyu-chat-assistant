const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ensureDemo } = require('./qa-demo.cjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-import');
  const profileDir = path.join(root, '.test-data', 'qa-import-profile');
  const shotDir = path.join(root, 'artifacts', 'screenshots', 'flows');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(shotDir, { recursive: true });
  const sample = path.join(root, '.test-data', 'import-sample.txt');
  fs.mkdirSync(path.dirname(sample), { recursive: true });
  fs.writeFileSync(sample, [
    '2026-12-22 09:00:00 陈屿：早，发布评审的演示环境已经准备好了。',
    '2026-12-22 09:02:00 我：收到，我十点前把最新议程发你。',
    '2026-12-22 09:05:00 陈屿：今天下午三点评审，主要过 RC2 和灰度回滚。',
    '2026-12-22 09:07:00 我：好，我会前再核对一下发布检查清单。',
    '2026-12-22 09:10:00 陈屿：[图片]',
  ].join('\n'), 'utf8');
  const port = 9336;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = profileDir;
  env.SHIYU_TEST_IMPORT_FILE = sample;
  const child = spawn(path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), [
    `--remote-debugging-port=${port}`, '.', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter',
    '--disable-software-rasterizer', '--force-device-scale-factor=1', `--user-data-dir=${profileDir}`,
  ], { cwd: root, env, detached: true, stdio: 'ignore' });
  child.unref();
  let browser;
  for (let i = 0; i < 60; i += 1) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } } catch { /* retry */ }
    await sleep(300);
  }
  if (!browser) throw new Error('no CDP');
  await sleep(900);
  const page = browser.contexts()[0].pages().find((p) => p.url().includes('index.html')) || browser.contexts()[0].pages()[0];
  const errs = [];
  page.on('pageerror', (e) => { errs.push(e.message); console.log('[pageerror]', e.message); });
  await page.waitForSelector('.rail');
  await ensureDemo(page);
  console.log('Test invalid self identity keeps existing workspace');
  const guard = await page.evaluate(async () => {
    const picked = await window.shiyu.pickImportFile();
    const token = picked.preview.token;
    let message = '';
    try {
      await window.shiyu.commitImport({ token, selfSenderId: 'not-a-real-sender', replaceDemo: true });
    } catch (error) {
      message = error.message || String(error);
    }
    const ws = await window.shiyu.getWorkspace();
    await window.shiyu.cancelImport({ token });
    return { message, chats: ws.chats.length, messages: ws.messages.length, demo: ws.demo };
  });
  console.log('guard:', guard);
  if (!guard.message.includes('本人身份') || guard.messages !== 515 || guard.chats !== 8 || guard.demo !== true) {
    throw new Error('invalid import was not rejected safely');
  }
  await page.locator('.rail').getByRole('button', { name: '导出', exact: true }).click();
  await page.waitForTimeout(400);
  await page.locator('.page-actions').getByRole('button', { name: /选择文件/ }).click();
  await page.waitForSelector('.modal');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shotDir, 'import-preview.png') });
  console.log('modal:', await page.locator('.modal-header h2').textContent(), '| chat:', await page.locator('.import-summary h3').textContent());
  console.log('self selected:', (await page.locator('.self-select-wrap .ui-select-trigger').innerText()).trim());
  console.log('summary stats:', await page.locator('.import-summary-stats').innerText());
  const replaceButtons = page.locator('.replace-option');
  console.log('replace options:', await replaceButtons.count());
  // keep replace active (default) and commit
  await page.locator('.modal-footer .btn.primary').click();
  await page.waitForTimeout(1500);
  console.log('toast:', (await page.locator('.toast').last().textContent().catch(() => '')).slice(0, 100));
  console.log('heading after import:', await page.locator('.page-head h1').first().textContent());
  const ws = await page.evaluate(async () => {
    const w = await window.shiyu.getWorkspace();
    return { chats: w.chats.length, messages: w.messages.length, demo: w.demo, selfName: w.selfName, images: w.messages.filter((m) => m.type === 'image').length };
  });
  console.log('workspace:', ws);
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shotDir, 'import-after.png') });
  await page.locator('.rail').getByRole('button', { name: '首页', exact: true }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shotDir, 'import-dashboard.png') });
  console.log('errors:', errs);
  await browser.close();
  try { process.kill(child.pid); } catch { /* ignore */ }
})().catch((e) => { console.error(e); process.exitCode = 1; });
