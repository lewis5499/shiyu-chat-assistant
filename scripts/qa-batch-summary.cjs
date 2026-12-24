// End-to-end check for the batch AI summary center using a local OpenAI-compatible mock.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const pkg = require('../package.json');
const { ensureDemo } = require('./qa-demo.cjs');
const root = path.resolve(__dirname, '..');
const base = path.join(root, '.test-data');
fs.mkdirSync(base, { recursive: true });
const dir = fs.mkdtempSync(path.join(base, 'batch-summary-'));
const executablePath = path.resolve(process.argv[2] || path.join(root, 'release/win-unpacked/ShiYu.exe'));
const env = {
  ...process.env,
  SHIYU_USER_DATA_DIR: path.join(dir, 'profile'),
  SHIYU_DATA_DIR: path.join(dir, 'data'),
};
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'SHIYU_DEMO_MEDIA_DIR', 'SHIYU_TEST_IMPORT_FILE', 'SHIYU_WECHAT_DB_DIR', 'SHIYU_WECHAT_KEYS_FILE']) delete env[key];

let delayMs = 25;
let calls = 0;
const callCounts = { summary: 0, map: 0, portrait: 0, selfPortrait: 0, deep: 0, other: 0 };
let unknownPrompt = '';

function firstRef(text) {
  // Use the newest transcript row so the task has a current source message.
  const matches = [...String(text || '').matchAll(/\[([A-Za-z0-9_:-]+)\]/g)];
  return matches.length ? matches[matches.length - 1][1] : '';
}

function summaryPayload(prompt) {
  const ref = firstRef(prompt);
  return {
    headline: '批量测试的深度总结',
    summary: '这次总结梳理了事件背景、变化和后续约定，也说明了双方各自的参与方式。记录中有明确的偏好、边界与未完成事项，需要在下次对话时继续确认。',
    selfSummary: '你在这段对话里主动确认进度，也表达了自己的时间安排和边界；后续可以把尚未完成的事项说清楚。',
    keyPoints: [{ title: '关键进展与未完成事项', detail: '对方说明了当前计划并提到一个尚未确认的时间点；你回应了可执行的范围和时间，后续需要再次确认。', isNew: true, evidenceIds: ref ? [ref] : [] }],
    newTopics: ['批量测试主题'], nextFocus: ['确认尚未完成的时间点'],
    facts: [{ text: '批量测试中记下了一个长期偏好和后续约定。', kind: 'preference', sourceMessageId: ref }],
    themes: ['批量测试', '工作协作'], rollingSummary: '这是一份用于批量测试的长期上下文摘要，保留背景、约定、偏好、边界以及尚未完成的事项。', highlights: [],
    tasks: ref ? [{ title: '确认批量测试的后续安排', detail: '请在下次沟通前确认尚未完成的时间点，并回复对方；没有新的截止日期就按原计划推进。', status: 'todo', owner: '你', project: '工作', evidenceIds: [ref] }] : [],
  };
}
function mapPayload() {
  return { rootTitle: '批量测试 · 记忆导图', branches: [{ title: '时间主线', summary: '从本次总结中整理出的事件发展脉络。', children: [{ title: '近期变化', summary: '近期推进了计划，也留下了一个待确认的时间点。' }] }, { title: '关于你', summary: '你在对话中表达了时间安排、边界和后续行动。' }] };
}
function portraitPayload() {
  return { items: [{ facet: 'likes', title: '偏好的具体内容', detail: '这个人明确说出了一个持续性的偏好，并补充了适用场景和例外。', refs: ['M1'] }] };
}
function deepPayload(user) {
  let data = {};
  try { data = JSON.parse(user); } catch { /* ignore */ }
  const ids = (data.rawSample || []).slice(-4).map((m) => m.id).filter(Boolean);
  const id = ids[ids.length - 1] || '';
  const sections = ['background', 'work', 'likes', 'boundaries', 'routine', 'goals', 'commitments', 'values', 'communication', 'changes'].map((facet) => ({
    facet,
    overview: '跨全部历史整理的' + facet + '维度概述，包含事实和仍待核实的空白。',
    points: id ? [{ title: '详细细节：' + facet, detail: '这是一条从全历史记录中核对出的具体事实，写清时间、条件、变化和例外，用来验证完整详细档案比短画像更细致，且不会只受近期消息影响。', evidenceIds: [id] }] : [],
  }));
  return { summary: '跨全部历史整理的人物详细档案测试总览：包含长期背景、稳定偏好、近期变化与仍需核实的部分。', sections, timeline: id ? [{ period: '2026-12', change: '完整档案记录了一个跨越时间的变化节点。', evidenceIds: [id] }] : [] };
}
function selfPayload() {
  return {
    headline: '批量测试：看重清晰与可靠的你', overview: '从多个聊天的总结看，你重视把事情说清楚，也愿意主动确认时间与边界，同时容易在关系里先承担责任。',
    deepDives: [{ dimension: '人格面具与阴影（荣格视角）', lens: '荣格视角', insight: '你重视清晰、可靠和被尊重的安排。', evidence: '多条总结都提到你会主动确认时间并把未完成的事项说清楚。', mechanism: '清晰能降低不确定性，也让你更容易兑现承诺。', nuance: '在低压力的闲聊里你更随性。', impact: '好处是可靠，代价是承担过多。', action: '下次先说出自己的时间范围再答应。' }],
    futureOutlook: { trajectory: '未来一段时间你的主线是把清晰和可靠落到更稳定的协作节奏里；如果继续先承担责任，需要留意自己的时间边界。', turningPoints: ['开始主动确认时间 → 协作更顺畅'], scenarios: [{ horizon: '未来 3–6 个月', title: '更稳的协作', ifThen: '如果你继续先确认边界，那么协作会更稳；如果继续先答应，压力会变大。', signals: '更早表达时间限制，事后压力减少' }], compass: ['答应前先看日程。'] },
    traits: [{ title: '主动确认', summary: '会在关键节点确认信息与时间。', example: '总结中你主动问清了未完成事项。' }],
    strengths: [{ title: '可靠推进', summary: '愿意把悬着的事往前推。', example: '把约定拆成下一步。' }],
    growthAreas: [{ title: '别把责任都揽走', summary: '容易先答应，随后压力变大。', example: '先说需要想一下。' }],
    relationships: [{ chat: '周然', otherIdentity: '直接、看重进度的合作对象', yourIdentity: '主动补位的人', dynamic: '你负责推进，对方负责校准。' }],
    communicationPatterns: ['先确认再答应'], replyPlaybook: { pauseSteps: ['先分事实和感受'], angles: [{ name: '先确认', hint: '先问时间点。' }], nextLines: [{ when: '需要确认时', say: '我今晚确认一下时间再告诉你。', why: '避免过度承诺。' }], techniques: [{ name: '我句式', how: '说“我需要先确认时间”。' }], avoid: ['别立刻答应'] }, practices: [{ title: '练习延迟答应', summary: '先查时间再回复。', example: '用一次非紧急邀约练习。' }],
  };
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/__control') {
    let body = ''; for await (const chunk of req) body += chunk;
    try { delayMs = Number(JSON.parse(body).delay) || 0; } catch { /* ignore */ }
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); return;
  }
  let body = '';
  for await (const chunk of req) body += chunk;
  calls += 1;
  let parsed = {};
  try { parsed = JSON.parse(body); } catch { /* ignore */ }
  const system = parsed.messages?.[0]?.content || '';
  const user = parsed.messages?.[1]?.content || '';
  let payload = {};
  if (system.includes('会话记忆管理员')) { callCounts.summary += 1; payload = summaryPayload(user); }
  else if (system.includes('长期记忆整理师')) { callCounts.map += 1; payload = mapPayload(); }
  else if (system.includes('只画出本次会话中')) { callCounts.portrait += 1; payload = portraitPayload(); }
  else if (system.includes('长期人物档案整理师')) { callCounts.deep += 1; payload = deepPayload(user); }
  else if (system.includes('自我成长教练')) { callCounts.selfPortrait += 1; payload = selfPayload(); }
  else { callCounts.other += 1; unknownPrompt = system.slice(0, 120); }
  if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }], usage: { total_tokens: 1 } }));
});

let app, page;
const errors = [];
const ws = () => page.evaluate(() => window.shiyu.getWorkspace());
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitJobDone(timeout = 60000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const job = await page.evaluate(() => window.shiyu.getBatchSummaryJob());
    if (job && job.status !== 'running') return job;
    await sleep(150);
  }
  throw new Error('batch job did not finish in time');
}

async function main() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  app = await _electron.launch({ executablePath, cwd: root, args: ['--disable-gpu', '--disable-crash-reporter'], env, timeout: 25000 });
  page = await app.firstWindow({ timeout: 18000 });
  page.setDefaultTimeout(10000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.rail');
  assert.equal((await page.evaluate(() => window.shiyu.bootstrap())).version, pkg.version);

  const saved = await page.evaluate(async ({ baseUrl }) => window.shiyu.saveSettings({ baseUrl, model: 'mock-batch', maskBeforeSend: true, apiKey: 'sk-test-batch' }), { baseUrl: 'http://127.0.0.1:' + port });
  assert.equal(saved.ok, true);
  assert.equal(saved.settings.aiReady, true);
  await ensureDemo(page);
  await page.waitForSelector('.batch-entry-btn');
  const before = await ws();
  assert.ok(before.chats.length >= 6, 'demo should have several chats');
  console.log('OK demo workspace with mock provider', before.chats.length, 'chats');

  await page.locator('.batch-entry-btn').click();
  await page.getByRole('dialog', { name: '批量 AI 总结' }).waitFor();
  assert.ok(before.chats.length >= 6, 'demo should have enough chats');
  await page.getByRole('tab', { name: /^全部/ }).click();
  await page.getByRole('button', { name: /全选当前/ }).click();
  await page.getByRole('button', { name: '全选内容', exact: true }).click();
  await page.locator('.batch-plan-card').waitFor();
  const planText = await page.locator('.batch-plan-card').innerText();
  console.log('PLAN:', planText.replace(/\s+/g, ' ').slice(0, 260));
  await page.screenshot({ path: path.join(dir, 'batch-setup.png') });

  const startButton = page.getByRole('button', { name: /开始批量总结/ });
  assert.equal(await startButton.isDisabled(), false);
  await startButton.click();
  await page.locator('.batch-result-hero.is-running').waitFor();
  const running = await page.evaluate(() => window.shiyu.getBatchSummaryJob());
  assert.equal(running.status, 'running');
  assert.ok(running.total > before.chats.length, 'multiple aspects should create multiple tasks');
  const progressText = await page.locator('.batch-result-hero').innerText();
  assert.ok(progressText.includes('成功'));
  console.log('OK batch running UI; planned tasks =', running.total);

  const finished = await waitJobDone();
  assert.equal(finished.status, 'done');
  assert.equal(finished.failed, 0);
  assert.equal(finished.succeeded, finished.total);
  assert.equal(finished.completed, finished.total);
  assert.ok(callCounts.summary >= before.chats.length);
  assert.ok(callCounts.map >= before.chats.length);
  assert.equal(callCounts.selfPortrait, 1);
  assert.equal(callCounts.other, 0, 'unexpected prompt: ' + unknownPrompt.slice(0, 80));
  console.log('OK batch finished:', { total: finished.total, summary: callCounts.summary, map: callCounts.map, portrait: callCounts.portrait, selfPortrait: callCounts.selfPortrait });

  await page.locator('.batch-result-hero.is-done').waitFor();
  await sleep(700);
  const after = await ws();
  const aiTasks = after.tasks.filter((task) => task.title.includes('批量测试的后续安排'));
  assert.equal(aiTasks.length, before.chats.length, 'one explicit AI task per chat, no regex false positives');
  assert.ok(aiTasks.every((task) => task.origin === 'deepseek' && task.sourceMessageIds.length === 1));
  assert.ok(after.chats.every((chat) => after.contexts[chat.id]?.initialComplete), 'all selected chats got a context');
  assert.ok(after.chats.every((chat) => after.contexts[chat.id]?.memoryMap), 'all selected chats got a memory map');
  assert.ok((after.chatPortraits || []).length > 0, 'portraits were created');
  assert.ok(after.selfPortrait?.deepDives?.length, 'self portrait includes deep dives');
  assert.equal(after.selfPortrait.deepDives[0].lens, '荣格视角');
  assert.ok(after.selfPortrait.futureOutlook?.scenarios.length);
  assert.equal(after.selfPortrait.futureOutlook.compass.length, 1);
  assert.equal(after.demo, true);
  console.log('OK workspace received summaries, maps, portraits and deep self portrait');

  // Running the same request again is a no-op and must not spend another AI call.
  const callsBeforeNoop = calls;
  const noopRequest = { chatIds: before.chats.map((chat) => chat.id), aspects: ['chatSummary', 'memoryMap', 'myPortrait', 'otherPortrait', 'selfPortrait'], refreshExisting: false };
  const noop = await page.evaluate(async (req) => {
    try { await window.shiyu.startBatchSummary(req); return 'started'; }
    catch (error) { return String(error.message || error); }
  }, noopRequest);
  assert.ok(noop.includes('没有需要处理的 AI 内容'), 'duplicate run should be rejected: ' + noop.slice(0, 120));
  assert.equal(calls, callsBeforeNoop, 'duplicate run must not call AI');
  console.log('OK idempotent "only missing" run: no duplicate AI calls');

  await page.getByRole('button', { name: '新建一批', exact: true }).click();
  await page.getByRole('dialog', { name: '批量 AI 总结' }).waitFor();
  await page.locator('.batch-refresh-option input').check();
  await page.locator('.batch-plan-card').waitFor();
  assert.ok(await page.getByRole('button', { name: /开始批量总结/ }).isEnabled());
  await page.screenshot({ path: path.join(dir, 'batch-refresh-setup.png') });
  delayMs = 500;
  await page.getByRole('button', { name: /开始批量总结/ }).click();
  await page.locator('.batch-result-hero.is-running').waitFor();
  await sleep(120);
  const beforeCancel = await page.evaluate(() => window.shiyu.cancelBatchSummary());
  assert.equal(beforeCancel?.status, 'running');
  assert.equal(beforeCancel?.cancelling, true);
  const cancelled = await waitJobDone(30000);
  assert.equal(cancelled.status, 'cancelled');
  assert.ok(cancelled.completed < cancelled.total, 'cancel should stop before all tasks: ' + cancelled.completed + '/' + cancelled.total);
  console.log('OK cancel stops after current item; completed', cancelled.completed, 'of', cancelled.total);
  delayMs = 25;
  await page.locator('.modal-footer').getByRole('button', { name: '关闭', exact: true }).click();
  assert.equal(await page.getByRole('dialog', { name: '批量 AI 总结' }).count(), 0);

  // Open a chat that just got batch portraits and generate the separate full-history detail profile.
  await page.locator('.rail').getByRole('button', { name: '聊天', exact: true }).click();
  await page.locator('.chat-row').filter({ hasText: '周然' }).first().click();
  await page.locator('.tabs').getByRole('button', { name: /人物画像/ }).click();
  await page.locator('.person-panel').waitFor();
  await page.getByRole('button', { name: /AI 完整详细档案/ }).first().click();
  await page.getByRole('dialog', { name: 'AI 完整详细档案' }).waitFor();
  await page.getByRole('button', { name: '开始生成完整档案', exact: true }).click();
  await page.locator('.person-deep-document').waitFor({ timeout: 30000 });
  assert.equal(callCounts.deep, 1);
  assert.equal(await page.locator('.person-deep-index-card').count(), 10, 'all ten facets are present in the detail profile');
  assert.ok((await page.locator('.person-deep-lead').innerText()).includes('跨全部历史'));
  assert.ok(await page.locator('.person-deep-timeline article').count(), 'timeline is rendered');
  await page.locator('.person-deep-index-card').first().click();
  await page.locator('.person-deep-point').first().waitFor();
  assert.ok((await page.locator('.person-deep-point').first().innerText()).includes('详细细节'));
  await page.locator('.modal-footer').getByRole('button', { name: '返回总览', exact: true }).click();
  await page.locator('.person-deep-timeline').waitFor();
  await page.locator('.modal-footer').getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('.person-deep-teaser').waitFor();
  assert.ok(await page.locator('.person-deep-open').count() > 0, 'each facet card can open the detailed profile');
  console.log('OK detailed full-history portrait generated and clickable from facet cards');

  assert.deepEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  console.log('ALL BATCH SUMMARY QA CHECKS PASSED', path.relative(root, dir));
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try { if (app) await app.close(); } catch { /* ignore */ }
  server.close();
});
