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
    } catch { /* keep polling */ }
    await sleep(300);
  }
  return false;
}

async function main() {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-controls');
  const userDataDir = path.join(root, '.test-data', 'qa-controls-userdata');
  const shotsDir = path.join(root, 'artifacts', 'screenshots', 'controls');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(userDataDir, { recursive: true, force: true });
  const port = 9340;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = userDataDir;
  const child = spawn(
    path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    [
      `--remote-debugging-port=${port}`, '.',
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
  await ensureDemo(page);
  const rail = page.locator('.rail');

  await rail.getByRole('button', { name: '设置', exact: true }).click();
  await page.waitForTimeout(500);
  const nativeCount = await page.evaluate(() => document.querySelectorAll('select, datalist, input[type="date"], audio[controls]').length);
  console.log('native control count on settings:', nativeCount);
  const combo = page.locator('.settings-form-grid .ui-combo input');
  await combo.click();
  await page.waitForSelector('.ui-select-menu');
  await page.waitForTimeout(260);
  console.log('model menu:', await page.locator('.ui-select-menu').evaluate((el) => {
    const s = getComputedStyle(el);
    return { radius: s.borderRadius, position: s.position, options: el.querySelectorAll('.ui-select-option').length };
  }));
  await page.screenshot({ path: path.join(shotsDir, '01-model-menu.png') });
  const modelOptions = await page.locator('.ui-select-menu .ui-select-option').allInnerTexts();
  console.log('model options:', modelOptions.map((text) => text.trim()));
  await page.locator('.ui-select-menu .ui-select-option').filter({ hasText: 'deepseek-v4-pro' }).click();
  console.log('model after choose:', await combo.inputValue());
  await combo.click();
  await page.locator('.settings-form-grid .field > span').first().click();
  await page.waitForTimeout(250);
  console.log('menu closed on outside click:', await page.locator('.ui-select-menu').count() === 0);

  await rail.getByRole('button', { name: '提问', exact: true }).click();
  await page.waitForTimeout(600);
  const askTrigger = page.locator('.scope-card .ui-select-trigger').first();
  await askTrigger.click();
  await page.waitForSelector('.ui-select-menu');
  await page.waitForTimeout(260);
  console.log('ask menu:', await page.locator('.ui-select-menu').evaluate((el) => {
    const s = getComputedStyle(el);
    return { radius: s.borderRadius, width: s.width, background: s.backgroundColor };
  }));
  await page.screenshot({ path: path.join(shotsDir, '02-ask-scope-menu.png') });
  await page.locator('.ui-select-menu .ui-select-option').nth(1).click();
  console.log('ask scope after choose:', (await askTrigger.innerText()).trim());

  await page.locator('.scope-date-grid .ui-date-trigger').first().click();
  await page.waitForSelector('.ui-calendar');
  await page.waitForTimeout(260);
  console.log('calendar:', await page.locator('.ui-calendar').evaluate((el) => {
    const s = getComputedStyle(el);
    return { radius: s.borderRadius, days: el.querySelectorAll('.ui-calendar-day').length, selected: el.querySelectorAll('.ui-calendar-day.is-selected').length };
  }));
  await page.screenshot({ path: path.join(shotsDir, '03-ask-calendar.png') });
  const beforeDate = (await page.locator('.scope-date-grid .ui-date-trigger').first().innerText()).trim();
  await page.locator('.ui-calendar-day').nth(5).click();
  const afterDate = (await page.locator('.scope-date-grid .ui-date-trigger').first().innerText()).trim();
  console.log('date picked:', beforeDate, '->', afterDate);

  await rail.getByRole('button', { name: '总结', exact: true }).click();
  await page.waitForTimeout(700);
  const reportNative = await page.evaluate(() => document.querySelectorAll('select, datalist, input[type="date"], audio[controls]').length);
  console.log('native controls on reports:', reportNative);
  await page.locator('.report-toolbar .period-current .ui-date-trigger').click();
  await page.waitForSelector('.ui-calendar');
  await page.waitForTimeout(260);
  await page.screenshot({ path: path.join(shotsDir, '04-report-dates.png') });
  await page.keyboard.press('Escape');
  await page.mouse.click(20, 200);
  await page.waitForTimeout(200);
  console.log('calendar closed:', await page.locator('.ui-calendar').count() === 0);

  await rail.getByRole('button', { name: '待办', exact: true }).click();
  await page.waitForTimeout(700);
  const taskTrigger = page.locator('.task-card .ui-select-trigger').first();
  await taskTrigger.scrollIntoViewIfNeeded();
  await taskTrigger.click();
  await page.waitForSelector('.ui-select-menu');
  await page.waitForTimeout(260);
  console.log('task status menu options:', await page.locator('.ui-select-menu .ui-select-option').allTextContents());
  await page.screenshot({ path: path.join(shotsDir, '05-task-status-menu.png') });
  await page.keyboard.press('Escape');
  await page.mouse.click(30, 500);
  await page.waitForTimeout(200);

  await rail.getByRole('button', { name: '聊天', exact: true }).click();
  await page.waitForTimeout(700);
  const chatNative = await page.evaluate(() => document.querySelectorAll('select, datalist, input[type="date"], audio[controls]').length);
  console.log('native controls on chat:', chatNative);

  await page.locator('.titlebar-theme-btn, .theme-toggle').first().click().catch(async () => {
    await page.locator('button[title*="深色"], button[title*="浅色"]').first().click();
  });
  await page.waitForTimeout(700);
  console.log('theme:', await page.evaluate(() => document.documentElement.dataset.theme));
  await page.screenshot({ path: path.join(shotsDir, '06-dark-controls.png') });
  console.log('errors:', JSON.stringify(errors));
  await browser.close();
  try { process.kill(child.pid); } catch { /* ignore */ }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
