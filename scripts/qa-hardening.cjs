const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { ensureDemo } = require('./qa-demo.cjs');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-hardening');
  const profileDir = path.join(root, '.test-data', 'qa-hardening-profile');
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(profileDir, { recursive: true, force: true });

  let calls = 0;
  const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock' }] }));
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    calls += 1;
    let parsed = {};
    try { parsed = JSON.parse(body); } catch { /* ignore */ }
    const system = parsed.messages?.[0]?.content || '';
    let payload = {};
    if (system.includes('资深对话分析师')) {
      payload = {
        title: '并发检查总结', headline: '这是一次用于检查并发处理的总结。', overview: '这段总结来自本地测试服务，用来确认重复请求不会写入两份结果。',
        keyTakeaway: '请检查结果是否只有一份。', progress: [], keyPoints: [], newContent: [], risks: [],
        trendForecast: { direction: 'stable', forecast: '暂时保持现在的节奏。', drivers: ['测试数据'], risk: 'low' },
        sentimentNote: '整体比较平稳。', highlights: [],
      };
    } else if (system.includes('会话记忆管理员')) {
      payload = {
        headline: '这是一次用于检查并发处理的聊天总结。', summary: '这段摘要来自本地测试服务，用来确认重复请求不会重复写入上下文。',
        keyPoints: [], newTopics: [], nextFocus: [], facts: [], themes: ['并发测试'],
        rollingSummary: '这是一段来自本地测试服务的摘要，用来确认聊天上下文的并发更新不会重复写入或互相覆盖。',
        highlights: [],
      };
    } else if (system.includes('检索问答助手')) {
      payload = { answer: '这是一段测试回答。[1]', cited: [1], followUps: [] };
    } else if (system.includes('回复顾问')) {
      payload = { drafts: [{ text: '这是一段测试回复。', rationale: '测试。' }] };
    }
    await sleep(1000);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }], usage: { total_tokens: 1 } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port: mockPort } = server.address();

  const port = 9337;
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = profileDir;
  const child = spawn(path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), [
    `--remote-debugging-port=${port}`, '.', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter',
    '--disable-software-rasterizer', '--force-device-scale-factor=1', `--user-data-dir=${profileDir}`,
  ], { cwd: root, env, detached: true, stdio: 'ignore' });
  child.unref();

  let browser;
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } } catch { /* retry */ }
    await sleep(300);
  }
  if (!browser) throw new Error('CDP not ready');
  await sleep(1000);
  const page = browser.contexts()[0].pages().find((p) => p.url().includes('index.html')) || browser.contexts()[0].pages()[0];
  const errors = [];
  page.on('pageerror', (error) => { errors.push(error.message); console.log('[pageerror]', error.message); });
  await page.waitForSelector('.rail', { timeout: 20_000 });
  console.log('Page loaded');
  await ensureDemo(page);

  const settingsResult = await page.evaluate(async (baseUrl) => {
    return window.shiyu.saveSettings({ baseUrl, model: 'mock', maskBeforeSend: true, apiKey: 'sk-test-hardening' });
  }, `http://127.0.0.1:${mockPort}`);
  console.log('Settings saved:', settingsResult.ok, settingsResult.settings.hasKey);
  if (!settingsResult.ok || !settingsResult.settings.hasKey) throw new Error('settings save failed');

  console.log('Test 1: two identical AI summaries at the same time');
  const concurrentReport = await page.evaluate(async () => {
    const req = { periodType: 'custom', customStart: '2026-12-01', customEnd: '2026-12-08', scopeKey: 'all', force: false };
    const [a, b] = await Promise.all([window.shiyu.generateSummary(req), window.shiyu.generateSummary(req)]);
    const ws = await window.shiyu.getWorkspace();
    const reports = ws.reports.filter((r) => r.periodType === 'custom');
    return { firstReused: a.reused, secondReused: b.reused, sameId: a.report.id === b.report.id, reports: reports.map((r) => ({ id: r.id, version: r.version, engine: r.engine })) };
  });
  console.log(JSON.stringify(concurrentReport));
  if (concurrentReport.reports.length !== 1 || concurrentReport.secondReused !== true) throw new Error('concurrent report guard failed');

  console.log('Test 2: simple task update is not blocked by a slow AI request');
  const responsiveness = await page.evaluate(async () => {
    const ws = await window.shiyu.getWorkspace();
    const task = ws.tasks.find((t) => t.status === 'todo');
    const req = { periodType: 'custom', customStart: '2026-12-09', customEnd: '2026-12-16', scopeKey: 'all', force: false };
    const pending = window.shiyu.generateSummary(req);
    await new Promise((r) => setTimeout(r, 60));
    const started = performance.now();
    await window.shiyu.updateTask({ id: task.id, status: 'doing' });
    const elapsed = performance.now() - started;
    const summary = await pending;
    const after = await window.shiyu.getWorkspace();
    return { id: task.id, elapsed, status: after.tasks.find((t) => t.id === task.id)?.status, reportId: summary.report.id };
  });
  console.log(JSON.stringify(responsiveness));
  if (responsiveness.elapsed > 600 || responsiveness.status !== 'doing') throw new Error('task update was blocked or lost');

  console.log('Test 3: two identical chat summaries at the same time');
  const concurrentChat = await page.evaluate(async () => {
    const before = await window.shiyu.getWorkspace();
    const chatId = 'c_zhou';
    const beforeContext = before.contexts[chatId]?.version || 0;
    const beforeDigests = before.digests.filter((d) => d.chatId === chatId).length;
    const [a, b] = await Promise.all([window.shiyu.summarizeChat({ chatId }), window.shiyu.summarizeChat({ chatId })]);
    const after = await window.shiyu.getWorkspace();
    return {
      beforeContext, beforeDigests,
      afterContext: after.contexts[chatId]?.version || 0,
      afterDigests: after.digests.filter((d) => d.chatId === chatId).length,
      unchangedA: a.unchanged, unchangedB: b.unchanged,
    };
  });
  console.log(JSON.stringify(concurrentChat));
  if (concurrentChat.afterContext !== concurrentChat.beforeContext + 1 || concurrentChat.afterDigests !== concurrentChat.beforeDigests + 1) throw new Error('concurrent chat summary duplicated');

  console.log('Test 4: renderer navigation and heap behaviour');
  await page.reload();
  await page.waitForSelector('.rail', { timeout: 20_000 });
  await sleep(700);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  const heapBefore = (await cdp.send('Runtime.getHeapUsage')).usedSize;
  const rail = page.locator('.rail');
  const labels = ['首页', '总结', '待办', '聊天', '提问', '导出'];
  for (let round = 0; round < 6; round += 1) {
    for (const label of labels) {
      await rail.getByRole('button', { name: label, exact: true }).click();
      await page.waitForTimeout(120);
    }
  }
  await cdp.send('HeapProfiler.collectGarbage');
  const heapAfter = (await cdp.send('Runtime.getHeapUsage')).usedSize;
  console.log(JSON.stringify({ heapBefore, heapAfter, growthMB: Number(((heapAfter - heapBefore) / 1024 / 1024).toFixed(2)) }));
  if (errors.length) throw new Error(`page errors: ${errors.join('; ')}`);
  if (await page.locator('.rail').count() === 0) throw new Error('renderer disappeared after navigation loop');
  console.log('mock server calls:', calls);
  await browser.close();
  server.close();
  try { process.kill(child.pid); } catch { /* ignore */ }
  console.log('QA hardening complete');
}

main().catch((error) => { console.error(error); process.exit(1); });
