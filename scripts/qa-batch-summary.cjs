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
const callCounts = { summary: 0, map: 0, portrait: 0, selfPortrait: 0, deep: 0, personality: 0, other: 0 };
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
function personalityPayload(user) {
  let data = {};
  try { data = JSON.parse(user); } catch { /* ignore */ }
  const ids = [...(data.rawSample || []).map((m) => m.id), ...((data.deepSections || []).flatMap((s) => (s.points || []).flatMap((p) => p.evidenceIds || [])))].filter(Boolean);
  const id = ids[ids.length - 1] || '';
  const evidence = id ? [id] : [];
  const codes = ['Te', 'Ti', 'Fe', 'Fi', 'Se', 'Si', 'Ne', 'Ni'];
  const functions = codes.map((code, i) => code === 'Se'
    ? { code, strength: 0, level: 'unclear', insight: '现有记录不足以判断这个功能。', evidenceIds: [], watch: '在具体事件里观察。' }
    : { code, strength: i === 0 ? 5 : i < 3 ? 4 : 2, level: i === 0 ? 'high' : i < 3 ? 'high' : 'mid', insight: code + ' 在这段聊天里有较具体的表现，会体现在安排、感受和边界上。', evidenceIds: evidence, watch: '找一次相反表现来核对。' });
  const dynamics = [
    { role: 'persona', insight: '在关系里常呈现体贴、稳定的一面，会先照顾气氛。', evidenceIds: evidence, alternative: '也可能只是这段关系的相处方式。' },
    { role: 'shadow', insight: '不太愿意直接说疲惫和不满，可能先自己消化。', evidenceIds: evidence, alternative: '也可能只是谨慎，而不是压抑。' },
    { role: 'complex', insight: '反复出现“不要麻烦别人”的主题，会先自己扛。', evidenceIds: evidence, alternative: '也可能来自现实责任感。' },
    { role: 'growth', insight: '练习表达自己的需要，同时允许别人靠近。', evidenceIds: evidence, alternative: '成长方向不是另一条人格结论。' },
  ];
  return {
    confidence: 'high',
    summary: '这是一个重视自主和关系温度的人；表达前会先观察，压力下更愿意先自己消化，再找信任的人说。核心需要是被尊重、被看见和拥有选择；相处时给出选项和空间，比替他做决定更容易让 ta 打开。',
    jung: {
      summary: '八维中 Fi、Ne、Si 较常出现，Te 在安排事情时也能看到；这些只是这段聊天里的显现程度，不是能力排序。',
      caveat: '这是聊天文字里的观察，不是正式测评或人格定论。', functions, typeHints: [{ label: 'INFP 式倾向（Fi–Ne）', reason: '仅作检索线索，不足以确定类型。' }], dynamics,
    },
    humanistic: {
      summary: '核心需要是被尊重、被看见和拥有选择；在安全关系里愿意表达和成长。',
      needs: [
        { name: '自主', description: '希望自己的选择被尊重，不喜欢被替自己做决定。', when: '计划、工作或边界被推动时最明显。', evidenceIds: evidence, support: '先给选项和空间，再表达你的想法。' },
        { name: '被看见', description: '需要别人注意到 ta 的认真和体贴，而不只是得到帮助。', when: '长期照顾别人之后，或被当作理所当然时最明显。', evidenceIds: evidence, support: '具体说出你欣赏的是哪一点。' },
      ],
      selfWorth: '事情做得好、关系顺利时更容易觉得自己有价值；累了或没帮上忙时会苛责自己。',
      growthDirection: '把自己的需要当作正常的事，而不是要先证明自己才配得到照顾。',
      supportiveStance: ['先问对方是想要倾听还是建议。', '尊重节奏和选择，不替对方做决定。'],
    },
    psychology: {
      summary: '情绪表达偏温和；压力下容易先独自消化，再找可信的人说。',
      dimensions: [
        { key: 'emotion', insight: '情绪表达克制、语气温和，信任后才说深层感受。', evidenceIds: evidence, alternative: '也可能是当前聊天更放松。', watch: '看 ta 说没事时是否有不同表现。' },
        { key: 'stress', insight: '压力下可能先自己扛一阵，再找信得过的人说。', evidenceIds: evidence, alternative: '也可能只是当前场景没有表达。', watch: '问 ta 最近累时怎么恢复。' },
        { key: 'attachment', insight: '需要一定空间才会靠近，稳定和可预测比热烈更重要。', evidenceIds: evidence, alternative: '可能是关系阶段的谨慎。', watch: '观察联系变少或计划被打乱时的反应。' },
        { key: 'defense', insight: '会用先讲道理、先照顾别人来绕开自己的负面情绪。', evidenceIds: evidence, alternative: '也可能是沟通习惯。', watch: '留意说没关系但继续提及时的表现。' },
        { key: 'decision', insight: '做决定前会先想清楚并收集信息，不喜欢被推着走。', evidenceIds: evidence, alternative: '有时也会用拖延避免冲突。', watch: '看时间紧的选择里如何取舍。' },
        { key: 'identity', insight: '看重可靠、真诚和独立，想成为能照顾自己也照顾别人的人。', evidenceIds: evidence, alternative: '也可能是对“懂事”角色的认同。', watch: '问 ta 若不用照顾任何人，理想的一天是什么样。' },
      ],
      strengths: [{ title: '细致体贴', detail: '能记住别人说过的细节，并在行动里体现出来。', evidenceIds: evidence }],
      tensions: [{ title: '照顾他人和表达自己', detail: '一方面想顾全关系，一方面怕自己的需要成为负担。', evidenceIds: evidence }],
    },
    guide: {
      do: ['给选项而不是直接替 ta 决定。', '具体说出一件你欣赏 ta 的小事。', '先确认 ta 是想被听见还是需要建议。', '聊不下去时给空间，约好下次继续。'],
      avoid: ['用“你想太多了”否定感受。', '在没有问过的情况下替 ta 安排。', '把一次退缩当成不在乎。'],
      questions: ['你最近一次觉得被理解，是什么情况？', '如果完全不用照顾别人的感受，你会怎么选？', '累的时候你更希望别人怎么靠近？', '哪些时刻会让你觉得自己需要退一步？'],
    },
    limits: ['只来自聊天文字，不能代表现实中的所有表现。', '关系阶段和近期事件会影响这段观察。'],
  };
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
  else if (system.includes('立体人格分析助手')) { callCounts.personality += 1; payload = personalityPayload(user); }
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
  // The demo seeds long-term contexts through yesterday. Depending on the CI
  // runner's local hour, today's demo messages may not exist yet, so some chats
  // can already have a ready summary. Never hardcode all eight summaries.
  const summaryTasks = finished.results.filter((result) => result.aspect === 'chatSummary');
  assert.ok(summaryTasks.length >= 1, 'at least one chat should need a summary task');
  assert.ok(callCounts.summary >= summaryTasks.length, 'each summary task must call the AI at least once');
  assert.ok(callCounts.map >= before.chats.length);
  assert.equal(callCounts.selfPortrait, 1);
  assert.equal(callCounts.other, 0, 'unexpected prompt: ' + unknownPrompt.slice(0, 80));
  console.log('OK batch finished:', { total: finished.total, summaryTasks: summaryTasks.length, summary: callCounts.summary, map: callCounts.map, portrait: callCounts.portrait, selfPortrait: callCounts.selfPortrait });

  await page.locator('.batch-result-hero.is-done').waitFor();
  await sleep(700);
  const after = await ws();
  const aiTasks = after.tasks.filter((task) => task.title.includes('批量测试的后续安排'));
  assert.equal(aiTasks.length, summaryTasks.length, 'one explicit AI task per generated chat summary, no regex false positives');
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

  // Generate the separate, evidence-linked whole-person reading on top of the deep profile.
  await page.locator('.person-psy-trigger').click();
  await page.getByRole('dialog', { name: '立体人格分析' }).waitFor();
  await page.locator('.person-psy-empty').waitFor();
  await page.getByRole('button', { name: '开始生成立体人格分析', exact: true }).click();
  await page.locator('.person-psy-document').waitFor({ timeout: 30000 });
  assert.equal(callCounts.personality, 1);
  assert.equal(callCounts.other, 0, 'unexpected personality prompt: ' + unknownPrompt.slice(0, 120));
  assert.equal(await page.locator('.person-jung-card').count(), 8, 'all eight Jung functions are shown');
  assert.equal(await page.locator('.person-psy-dim').count(), 6, 'all six psychology dimensions are shown');
  assert.equal(await page.locator('.person-need-card').count(), 2, 'humanistic needs are shown');
  assert.ok((await page.locator('.person-psy-document').innerText()).includes('核心需求'));
  assert.ok((await page.locator('.person-psy-document').innerText()).includes('荣格八维'));
  assert.ok(await page.locator('.person-psy-guide').count() > 0, 'interaction guide is shown');
  await page.locator('.person-psy-regen').getByRole('button', { name: '重新生成人格分析', exact: true }).click();
  assert.ok((await page.locator('.person-psy-regen').innerText()).includes('确认重新生成'));
  await page.locator('.person-psy-regen').getByRole('button', { name: '取消', exact: true }).click();
  await page.locator('.modal-footer').getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('.person-deep-teaser').waitFor();
  assert.ok((await page.locator('.person-deep-teaser').innerText()).includes('含立体人格分析'));
  await page.locator('.person-psy-trigger').click();
  await page.locator('.person-psy-document').waitFor();
  assert.ok((await page.locator('.person-psy-document').innerText()).includes('核心需求'));
  await page.locator('.modal-footer').getByRole('button', { name: '关闭', exact: true }).click();
  console.log('OK Jung eight functions, humanistic needs, psychology and interaction guide rendered with evidence');

  // Regression: regenerating the quick short portrait must not erase the full detail or personality analysis.
  await page.getByRole('button', { name: '重新生成快速画像', exact: true }).click();
  await page.getByRole('dialog', { name: '快速短画像 · AI 深入分析' }).waitFor();
  await page.getByRole('button', { name: '生成快速画像', exact: true }).click();
  await page.getByRole('dialog', { name: '快速短画像 · AI 深入分析' }).waitFor({ state: 'hidden' });
  await page.locator('.person-psy-trigger').waitFor();
  assert.ok((await page.locator('.person-deep-teaser').innerText()).includes('含立体人格分析'));
  const afterQuick = await ws();
  const quickChat = afterQuick.chats.find((chat) => chat.name === '周然');
  const quickDoc = afterQuick.chatPortraits.find((portrait) => portrait.chatId === quickChat.id && portrait.memberId !== null);
  assert.ok(quickDoc.analysis.deep?.sections?.length === 10, 'quick regeneration kept the 10-dimension deep profile');
  assert.equal(quickDoc.analysis.deep?.personality?.jung?.functions?.length, 8, 'quick regeneration kept the personality analysis');
  await page.locator('.person-deep-teaser .text-btn').click();
  await page.locator('.person-psy-cta').waitFor();
  await page.locator('.modal-footer').getByRole('button', { name: '关闭', exact: true }).click();
  console.log('OK quick portrait regeneration keeps deep detail and personality analysis');

  assert.deepEqual(errors, [], 'renderer errors: ' + errors.join(' | '));
  console.log('ALL BATCH SUMMARY QA CHECKS PASSED', path.relative(root, dir));
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => {
  try { if (app) await app.close(); } catch { /* ignore */ }
  server.close();
});
