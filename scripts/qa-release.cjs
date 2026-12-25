// Smoke test a packaged Windows or macOS build against a fresh profile and generated conversations.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const root = path.resolve(__dirname, '..');
const base = path.join(root, '.test-data');
fs.mkdirSync(base, { recursive: true });
const dir = fs.mkdtempSync(path.join(base, 'release-'));
const executablePath = path.resolve(process.argv[2] || path.join(root, 'release/win-unpacked/ShiYu.exe'));
const input = path.join(dir, '微信测试导出.json');
const start = new Date(2026, 2, 10, 10).getTime();
const records = Array.from({ length: 132 }, (_, i) => ({
  id: i + 1, time: start + i * 60000, senderId: i % 2 ? 'me' : 'other', senderName: i % 2 ? '我' : '林青',
  isSelf: !!(i % 2), text: i === 2 ? '周五请核对海棠项目的合同金额' : i === 19 ? '我每周去游泳' : i === 24 ? '我喜欢骑行和爬山' :
    i === 40 ? '我最近开始学摄影' : i === 66 ? '我不吃芥末' : i === 50 ? '我打算周末去海边' :
    i === 52 ? '我在学日语' : i === 57 ? '我喜欢看书' : i === 84 ? '我每天跑步' : '海棠项目进度更新 ' + (i + 1),
}));
Object.assign(records[78], {senderId:'third', senderName:'周明', text:'我喜欢羽毛球'});
function write() {
  fs.writeFileSync(input, JSON.stringify({ platform: 'wechat', chats: [
    { id: 'team', name: '海棠项目组', kind: 'group', messages: records },
    { id: 'archive', name: '其他会话', messages: [{ senderName: '远山', time: start, text: '未选会话' }] },
  ] }));
}
const env = {
  ...process.env, SHIYU_USER_DATA_DIR: path.join(dir, 'profile'), SHIYU_DATA_DIR: path.join(dir, 'data'),
  SHIYU_TEST_IMPORT_FILE: input, SHIYU_TEST_SAVE_DIR: path.join(dir, 'exports'),
};
for (const key of ['ELECTRON_RUN_AS_NODE','VITE_DEV_SERVER_URL','SHIYU_DEMO_MEDIA_DIR']) delete env[key];
const errors = [];
let app, page;
const snap = name => page.screenshot({ path: path.join(dir, name + '.png') });
const go = name => page.locator('.rail').getByRole('button', { name, exact: true }).click();
const btn = name => page.getByRole('button', { name, exact: true }).first();
const ws = () => page.evaluate(() => window.shiyu.getWorkspace());
async function open() {
  app = await _electron.launch({ executablePath, cwd: root, args: ['--disable-gpu','--disable-crash-reporter'], env, timeout: 25000 });
  page = await app.firstWindow({ timeout: 18000 });
  page.setDefaultTimeout(7500);
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('.rail');
  const boot = await page.evaluate(() => window.shiyu.bootstrap());
  assert.equal(boot.version, pkg.version);
  assert.equal(path.resolve(boot.dataDir), env.SHIYU_DATA_DIR);
}
async function waitNative(condition, label) {
  for (let n = 0; n < 90; n++) {
    const state = await app.evaluate(({BrowserWindow}) => {
      const w = BrowserWindow.getAllWindows()[0];
      return {max:w.isMaximized(), min:w.isMinimized(), visible:w.isVisible(), bounds:w.getBounds()};
    });
    if (condition(state)) return state;
    await new Promise(resolve => setTimeout(resolve,100));
  }
  throw Error('Window state did not arrive: ' + label);
}
async function waitAppState(condition, label) {
  for (let n = 0; n < 90; n++) {
    const state = await page.evaluate(() => window.shiyu.getWindowState());
    if (condition(state)) return state;
    await new Promise(resolve => setTimeout(resolve,100));
  }
  throw Error('Window UI state did not arrive: ' + label);
}
async function windowChecks() {
  const start = await waitNative(s => s.visible && !s.min, 'first show');
  if (process.platform === 'win32') {
    const shell = await page.evaluate(() => {
      const el = document.querySelector('.app-frame');
      const style = getComputedStyle(el);
      return { radius: style.borderRadius, marginLeft: style.marginLeft, marginTop: style.marginTop, shadow: style.boxShadow };
    });
    assert.deepEqual(shell, { radius: '22px', marginLeft: '10px', marginTop: '10px', shadow: 'none' });
  }
  await btn('最大化').click();
  await waitAppState(s => s.maximized, 'maximize');
  await btn('还原窗口').waitFor();
  if (process.platform === 'win32') {
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.app-frame')).borderRadius === '0px');
  }
  await btn('最小化').click();
  await waitNative(s => s.min, 'minimize');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].restore());
  await waitAppState(s => s.maximized && s.visible === true && !s.minimized, 'restore from minimized');
  await btn('还原窗口').click();
  await waitAppState(s => !s.maximized && !s.minimized && s.visible, 'unmaximize');
  if (process.platform === 'win32') {
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.app-frame')).borderRadius === '22px');
  }
  const restored = await waitNative(s => !s.min && s.visible, 'native restored');
  if (process.platform === 'win32') {
    // Transparent frameless windows add a small invisible border on setBounds; allow 4px.
    const near = (a, b) => Math.abs(a - b) <= 4;
    assert.ok(near(restored.bounds.x, start.bounds.x) && near(restored.bounds.y, start.bounds.y)
      && near(restored.bounds.width, start.bounds.width) && near(restored.bounds.height, start.bounds.height),
      `restored bounds ${JSON.stringify(restored.bounds)} differ from ${JSON.stringify(start.bounds)}`);
    await page.locator('.titlebar').dblclick();
    await waitAppState(s => s.maximized, 'double click title');
    await page.locator('.titlebar').dblclick();
    await waitAppState(s => !s.maximized && s.visible, 'double click restore');
  }
  await btn('最大化').waitFor();
  await btn('最小化').click();
  await waitNative(s => s.min, 'minimize normal');
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].restore());
  await waitAppState(s => s.visible && !s.minimized && !s.maximized, 'restore normal');
  console.log('OK maximize, minimize, restore, and title controls');
}
async function portraits() {
  await btn('查看对方画像').waitFor();
  await btn('查看我的画像').waitFor();
  await snap('sidebar');
  await btn('查看对方画像').click();
  const panel = page.locator('.person-panel');
  await panel.getByText('我喜欢骑行和爬山',{exact:true}).waitFor();
  assert.doesNotMatch(await panel.innerText(), /我喜欢羽毛球|我喜欢看书/);
  await snap('portraits');
  await panel.getByText('我喜欢骑行和爬山',{exact:true}).click();
  await page.getByRole('dialog',{name:'原始消息'}).waitFor();
  await page.getByRole('dialog').getByRole('button',{name:'关闭',exact:true}).last().click();
  await btn('个人备注').click();
  await page.getByLabel('画像备注').fill('测试用的更正');
  await btn('保存备注').click();
  await page.locator('.person-note').waitFor();
  await btn('关于你').click();
  await panel.getByText('我喜欢看书',{exact:true}).waitFor();
  assert.doesNotMatch(await panel.innerText(), /我喜欢骑行和爬山|测试用的更正/);
  await page.getByLabel('选择画像成员').selectOption({index:1});
  await panel.getByText('我喜欢羽毛球',{exact:true}).waitFor();
  assert.doesNotMatch(await panel.innerText(), /我喜欢骑行和爬山|测试用的更正/);
  await panel.getByText('我喜欢羽毛球',{exact:true}).click();
  await btn('在聊天中查看').click();
  await page.locator('.message-row.is-focused',{hasText:'羽毛球'}).waitFor();
  console.log('OK dual portraits, group isolation, note, original and timeline jump');
}
async function run() {
  write();
  console.log('QA folder', dir);
  await open();
  assert.equal((await ws()).messages.length, 0);
  await windowChecks();
  await btn('批量导入').click();
  await page.getByRole('checkbox', { name: /其他会话/ }).click();
  await btn('读取并预览').click();
  await page.getByRole('checkbox', { name: /本次运行/ }).check();
  await snap('import');
  await btn('导入').click();
  await page.locator('.message-row').first().waitFor();
  assert.equal((await ws()).messages.length, 132);
  console.log('OK batch import and conversation selection');
  await portraits();
  await page.keyboard.press('Control+k');
  await page.getByLabel('搜索全部消息').fill('合同 海棠');
  await page.locator('.sy-hit', { hasText: '合同金额' }).first().waitFor();
  await snap('search');
  await page.locator('.sy-hit', { hasText: '合同金额' }).first().click();
  const row = page.locator('.message-row.is-focused');
  await row.waitFor();
  assert.match(await row.innerText(), /合同金额/);
  assert.ok(await page.locator('.message-row').count() < 60);
  await row.locator('.sy-to-task').click();
  await page.getByLabel('截止日期', { exact: true }).fill('2026-03-15');
  await snap('task');
  await btn('保存待办').click();
  await page.locator('.sy-editor').waitFor({ state: 'hidden' });
  const first = (await ws()).tasks[0];
  assert.equal(first.sourceMessageIds[0], (await ws()).messages[2].id);
  await go('待办');
  await btn('编辑待办').click();
  await page.getByLabel('标题', {exact:true}).fill('核对项目合同');
  await btn('保存待办').click();
  await page.locator('.sy-editor').waitFor({state:'hidden'});
  await page.getByLabel('搜索待办').fill('合同');
  await page.getByLabel('筛选截止日期').selectOption('overdue');
  await page.getByText('核对项目合同',{exact:true}).waitFor();
  await snap('work');
  await page.locator('.task-chat-link').first().click();
  await row.waitFor();
  console.log('OK search, locate early message, edit and filter source-linked tasks');
  records.push({ id: 133, time: start - 1000, senderId: 'other', senderName: '林青', text: '补录的项目备注' });
  write();
  const fresh = await page.evaluate(() => window.shiyu.refreshExports());
  assert.equal(fresh.workspace.messages.length, 133);
  assert.equal((await page.evaluate(() => window.shiyu.refreshExports())).added, 0);
  assert.equal((await ws()).chats.length, 1);
  await go('导出');
  await btn('选择文件').click();
  await btn('合并导入').waitFor();
  await page.locator('.replace-option').first().click();
  assert.equal(await btn('替换并导入').isDisabled(), true);
  await btn('取消').click();
  const qa = await page.evaluate(async ({start}) => window.shiyu.sendQuestion({
    question: '海棠项目的合同金额是什么？', scopeLabel: '本机测试', start, end: start + 86400000, chatIds: null, localOnly: true,
  }), { start });
  assert.equal(qa.engine,'local');
  assert.ok(qa.citedMessageIds.length);
  const summary = await page.evaluate(() => window.shiyu.generateSummary({periodType:'day',anchorDate:'2026-03-10',scopeKey:'all'}));
  assert.ok(summary.report);
  const archive = await page.evaluate(() => window.shiyu.createArchive({chatIds: null, includeMedia: true, includeReports:true}));
  assert.ok(fs.statSync(archive.record.path).size > 0);
  console.log('OK incremental update, duplicate skip, safe replace, offline answer, report and archive');
  await app.close();
  app = undefined;
  await open();
  const saved = await ws();
  assert.equal(saved.messages.length,133);
  assert.equal(saved.chatPortraits[0].note,'测试用的更正');
  assert.equal(saved.wechatSync,undefined);
  assert.ok(saved.tasks.find(t => t.id === first.id && t.title === '核对项目合同'));
  await go('提问');
  await snap('ask');
  await go('设置');
  await snap('settings');
  assert.equal(path.resolve((await page.evaluate(() => window.shiyu.bootstrap())).dataDir), env.SHIYU_DATA_DIR);
  const userExport = fs.readFileSync(archive.record.path);
  const sourceExport = fs.readFileSync(input);
  const backup = path.join(dir, 'workspace-backup.json');
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = async () => ({ canceled:false, filePath:f });
    dialog.showOpenDialog = async () => ({ canceled:false, filePaths:[f] });
  }, backup);
  await page.evaluate(() => window.shiyu.exportWorkspaceBackup());
  assert.equal(JSON.parse(fs.readFileSync(backup)).workspace.messages.length,133);
  await btn('清空拾语数据').click();
  const confirm = page.getByRole('dialog', { name: '要清空拾语里的聊天数据吗？' });
  assert.match(await confirm.innerText(), /不会删除或修改微信/);
  await snap('clear-confirm');
  await confirm.getByRole('button', { name: '取消' }).click();
  assert.equal((await ws()).messages.length,133);
  await btn('清空拾语数据').click();
  await confirm.getByRole('button',{name:'清空拾语数据',exact:true}).click();
  await confirm.waitFor({state:'hidden'});
  assert.equal((await ws()).messages.length,0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(env.SHIYU_DATA_DIR,'workspace.backup.json'))).messages.length,0);
  assert.ok(fs.readFileSync(input).equals(sourceExport));
  assert.ok(fs.readFileSync(archive.record.path).equals(userExport));
  await go('设置');
  await btn('从备份恢复').click();
  await btn('选择备份文件并恢复').click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.equal((await ws()).messages.length,133);
  assert.equal((await ws()).chatPortraits[0].note,'测试用的更正');
  console.log('OK cancel, clear app copies, unchanged external files, restore from blank workspace');
  assert.deepEqual(errors, []);
  console.log('OK restart and consent expiry. No renderer errors.');
}
run().catch(async error => {
  console.error(error.message);
  if (page && !page.isClosed()) {
    await snap('failed').catch(() => {});
    console.error((await page.locator('body').innerText({timeout:2000}).catch(() => '')).slice(-500), errors);
  }
  process.exitCode = 1;
}).finally(async () => { if (app) await app.close(); });
