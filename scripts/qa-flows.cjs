const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { ensureDemo } = require('./qa-demo.cjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-flows');
  const saveDir = path.join(root, '.test-data', 'qa-exports');
  const shotsDir = path.join(root, 'artifacts', 'screenshots', 'flows');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(saveDir, { recursive: true, force: true });
  const port = 9334;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_TEST_SAVE_DIR = saveDir;
  env.SHIYU_USER_DATA_DIR = path.join(root, '.test-data', 'qa-userdata-flows');
  const exe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const child = spawn(exe, [
    `--remote-debugging-port=${port}`, '.', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter',
    '--disable-software-rasterizer', '--force-device-scale-factor=1',
    `--user-data-dir=${path.join(root, '.test-data', 'qa-userdata-flows')}`,
  ], { cwd: root, env, detached: true, stdio: 'ignore' });
  child.unref();
  let browser;
  for (let i = 0; i < 50; i += 1) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
    } catch { /* retry */ }
    await sleep(300);
  }
  if (!browser) throw new Error('no CDP');
  await sleep(1000);
  const page = browser.contexts()[0].pages().find((p) => p.url().includes('index.html')) || browser.contexts()[0].pages()[0];
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('[pageerror]', e.message); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('[console.error]', m.text()); });
  const snap = (name) => page.screenshot({ path: path.join(shotsDir, name) });
  const rail = page.locator('.rail');
  const go = async (label) => { await rail.getByRole('button', { name: label, exact: true }).click(); await page.waitForTimeout(450); };
  await page.waitForSelector('.rail');
  await page.waitForTimeout(800);
  await ensureDemo(page);

  console.log('Step: dashboard generate/reuse');
  await page.getByRole('button', { name: /更新今日简报/ }).click();
  await page.waitForTimeout(700);
  console.log('toast:', (await page.locator('.toast').last().textContent().catch(() => '')).slice(0, 80));

  console.log('Step: reports');
  await go('总结');
  await page.waitForSelector('.report-summary-card h2');
  await page.screenshot({ path: path.join(shotsDir, 'reports-day-top.png') });
  const ms = page.locator('.main-scroll');
  await ms.evaluate((el) => { el.scrollTop = 560; });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shotsDir, 'reports-day-mid.png') });
  await ms.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shotsDir, 'reports-day-bottom.png') });
  await ms.evaluate((el) => { el.scrollTop = 0; });
  await page.getByRole('button', { name: '月报', exact: true }).click();
  await page.waitForTimeout(600);
  console.log('month headline:', await page.locator('.report-summary-card h2').first().textContent());
  await page.getByRole('button', { name: '自定义', exact: true }).click();
  await page.waitForTimeout(300);
  const dates = page.locator('.date-range-pair .ui-date-trigger');
  await dates.nth(0).click();
  await page.waitForSelector('.ui-calendar');
  await page.locator('.ui-calendar .ui-calendar-day[aria-label="2026-12-10"]').click();
  await page.waitForTimeout(250);
  await dates.nth(1).click();
  await page.waitForSelector('.ui-calendar');
  await page.locator('.ui-calendar .ui-calendar-day[aria-label="2026-12-15"]').click();
  await page.waitForTimeout(400);
  console.log('custom button:', await page.locator('.page-actions .btn.primary').textContent());
  await page.locator('.page-actions .btn.primary').click();
  await page.waitForSelector('.report-summary-card h2', { timeout: 15_000 });
  await page.waitForTimeout(700);
  console.log('custom headline:', await page.locator('.report-summary-card h2').first().textContent());
  await page.screenshot({ path: path.join(shotsDir, 'reports-custom.png') });
  const customReports = await page.evaluate(async () => (await window.shiyu.getWorkspace()).reports.filter((r) => r.periodType === 'custom').length);
  console.log('custom reports count:', customReports);
  // evidence modal
  await page.locator('.progress-row .evidence-inline').first().click();
  await page.waitForSelector('.modal');
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shotsDir, 'evidence-modal.png') });
  await page.locator('.modal-header .icon-btn').click();
  await page.waitForTimeout(250);

  console.log('Step: work');
  await go('待办');
  await page.waitForSelector('.kanban-board');
  await page.screenshot({ path: path.join(shotsDir, 'work-actions.png') });
  const select = page.locator('.kanban-todo .task-card .ui-select-trigger').first();
  await select.click();
  await page.locator('.ui-select-menu .ui-select-option').filter({ hasText: '进行中' }).click();
  await page.waitForTimeout(800);
  console.log('work toast:', (await page.locator('.toast').last().textContent().catch(() => '')).slice(0, 80));
  await page.screenshot({ path: path.join(shotsDir, 'work-after-status.png') });

  console.log('Step: chats');
  await page.locator('.sidebar .chat-row').filter({ hasText: '周然' }).first().click();
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(shotsDir, 'chat-timeline.png') });
  await page.getByRole('button', { name: /聊天总结/ }).click();
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(shotsDir, 'chat-memory.png') });
  await page.getByRole('button', { name: /统计分析/ }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shotsDir, 'chat-insights.png') });
  await page.getByRole('button', { name: /回复建议/ }).click();
  await page.waitForSelector('.reply-drawer');
  await page.locator('.reply-drawer textarea').fill('先确认收到，十点前给排序，并约下午四点演示。');
  await page.getByRole('button', { name: /生成 3 个回复/ }).click();
  await page.waitForSelector('.draft-card', { timeout: 12_000 });
  await page.waitForTimeout(300);
  console.log('drafts:', await page.locator('.draft-card').count());
  await page.screenshot({ path: path.join(shotsDir, 'chat-reply-drawer.png') });
  await page.locator('.drawer-head .icon-btn').click();
  await page.waitForTimeout(250);
  await page.getByRole('button', { name: /聊天记录/ }).click();
  await page.waitForTimeout(300);
  const updateBtn = page.locator('.page-actions .btn.primary');
  if ((await updateBtn.textContent()).includes('总结新消息')) {
    await updateBtn.click();
    await page.waitForTimeout(1500);
    console.log('after chat summarize button:', (await updateBtn.textContent()).trim());
    console.log('chat summarize toast:', (await page.locator('.toast').last().textContent().catch(() => '')).slice(0, 90));
  }
  await page.screenshot({ path: path.join(shotsDir, 'chat-after-summary.png') });

  console.log('Step: ask');
  await go('提问');
  await page.waitForSelector('.ask-welcome');
  await page.screenshot({ path: path.join(shotsDir, 'ask-welcome.png') });
  await page.locator('.prompt-card').first().click();
  await page.waitForTimeout(200);
  console.log('ask button:', await page.locator('.send-btn').textContent());
  await page.locator('.send-btn').click();
  await page.waitForSelector('.qa-pair', { timeout: 15_000 });
  await page.waitForTimeout(900);
  console.log('ask answer:', (await page.locator('.qa-answer-card .rich-answer').last().textContent()).slice(0, 220));
  await page.screenshot({ path: path.join(shotsDir, 'ask-answer.png') });
  await page.locator('.qa-source-item').first().click();
  await page.waitForSelector('.modal');
  await page.waitForTimeout(300);
  await page.locator('.modal-header .icon-btn').click();

  console.log('Step: export');
  await go('导出');
  await page.getByRole('button', { name: /导出全部聊天记录/ }).click();
  await page.waitForTimeout(2200);
  console.log('export toast:', (await page.locator('.toast').last().textContent().catch(() => '')).slice(0, 100));
  await page.screenshot({ path: path.join(shotsDir, 'export-after.png') });
  console.log('saved zips:', fs.existsSync(saveDir) ? fs.readdirSync(saveDir) : []);

  console.log('Step: dark theme');
  await page.locator('.titlebar-icon-btn').click();
  await page.waitForTimeout(350);
  await go('首页');
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(shotsDir, 'dashboard-dark.png') });
  await page.locator('.titlebar-icon-btn').click();
  await page.waitForTimeout(300);

  console.log('errors:', errors);
  await browser.close();
  try { process.kill(child.pid); } catch { /* ignore */ }
}

main().catch((error) => { console.error(error); process.exit(1); });
