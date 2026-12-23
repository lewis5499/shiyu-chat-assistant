const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(page, fn, arg, timeoutMs = 120_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await page.evaluate(fn, arg)) return;
    await sleep(500);
  }
  throw new Error('timed out waiting for workspace condition');
}

async function waitForCdp(port, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return true; } catch { /* keep polling */ }
    await sleep(300);
  }
  return false;
}

async function launch(root, port, dataDir, profileDir) {
  fs.rmSync(profileDir, { recursive: true, force: true });
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SHIYU_DATA_DIR = dataDir;
  env.SHIYU_USER_DATA_DIR = profileDir;
  const child = spawn(
    path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
    [`--remote-debugging-port=${port}`, '.', '--no-sandbox', '--disable-gpu', '--disable-crash-reporter', '--force-device-scale-factor=1', `--user-data-dir=${profileDir}`],
    { cwd: root, env, detached: true, stdio: 'ignore', windowsHide: false },
  );
  child.unref();
  if (!(await waitForCdp(port))) throw new Error(`CDP endpoint ${port} did not start`);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  const page = context.pages().find((p) => p.url().includes('index.html')) || context.pages()[0];
  await page.waitForSelector('.rail', { timeout: 20_000 });
  await page.waitForTimeout(900);
  return { child, browser, page };
}

async function stop(instance) {
  try { await instance.browser.close(); } catch { /* ignore */ }
  try { process.kill(instance.child.pid); } catch { /* ignore */ }
  await sleep(700);
  try { execFileSync('taskkill', ['/PID', String(instance.child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already stopped */ }
  await sleep(500);
}

async function main() {
  const root = process.cwd();
  const dataDir = path.join(root, '.test-data', 'qa-wechat-sync');
  const profile1 = path.join(root, '.test-data', 'qa-wechat-sync-profile1');
  const profile2 = path.join(root, '.test-data', 'qa-wechat-sync-profile2');
  const shotsDir = path.join(root, 'artifacts', 'screenshots', 'wechat-sync');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.rmSync(profile1, { recursive: true, force: true });
  fs.rmSync(profile2, { recursive: true, force: true });

  let instance = await launch(root, 9346, dataDir, profile1);
  let page = instance.page;
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

  console.log('setup: importing a few chats via IPC');
  const setup = await page.evaluate(async () => {
    const list = await window.shiyu.listWechatChats();
    const now = Date.now();
    const chosen = [];
    const seen = new Set();
    for (const chat of list.chats) {
      if (chosen.length >= 4) break;
      if (chat.kind === 'group' && chosen.filter((c) => c.kind === 'group').length >= 2) continue;
      if (chosen.filter((c) => c.kind === 'private').length >= 2) continue;
      if (!seen.has(chat.username)) { chosen.push(chat); seen.add(chat.username); }
    }
    const picked = await window.shiyu.pickImportFile('wechat', {
      startMs: now - 30 * 86_400_000, endMs: now, chatUsernames: chosen.map((c) => c.username),
    });
    if (!picked.preview) throw new Error('no preview');
    const committed = await window.shiyu.commitImport({
      token: picked.preview.token,
      selfSenderId: picked.preview.suggestedSelfId,
      replaceDemo: true,
    });
    const ws = await window.shiyu.getWorkspace();
    return {
      chosen: chosen.map((c) => ({ name: c.name, kind: c.kind })),
      chats: ws.chats.length,
      messages: ws.messages.length,
      self: ws.messages.filter((m) => m.isSelf).length,
      others: ws.messages.filter((m) => !m.isSelf).length,
      syncChats: ws.wechatSync?.chatUsernames.length,
      enabled: ws.wechatSync?.enabled,
    };
  });
  console.log('setup result:', JSON.stringify(setup));
  if (setup.chats < 2 || setup.messages < 5 || setup.self === 0 || setup.others === 0) {
    throw new Error('setup chats lacked both sent and received messages');
  }
  const originalCount = setup.messages;
  await stop(instance);

  // Simulate a restart where the workspace lost its messages (or had lagged behind)
  // while the WeChat local database still holds them. The poller should notice the
  // changed shards and bring those same chats back, including sent + received items.
  const wsFile = path.join(dataDir, 'workspace.json');
  const backupFile = path.join(dataDir, 'workspace.backup.json');
  const ws = JSON.parse(fs.readFileSync(wsFile, 'utf8'));
  ws.messages = [];
  ws.contexts = {};
  ws.wechatSync.cursorMs = Date.now() - 31 * 86_400_000;
  ws.wechatSync.signatures = {};
  delete ws.wechatSync.lastSyncAt;
  delete ws.wechatSync.lastError;
  fs.writeFileSync(wsFile, JSON.stringify(ws), 'utf8');
  fs.writeFileSync(backupFile, JSON.stringify(ws), 'utf8');
  console.log('cleared workspace messages for sync test; restarting app');

  instance = await launch(root, 9347, dataDir, profile2);
  page = instance.page;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await waitUntil(page, async () => (await window.shiyu.getWorkspace()).messages.length > 0, null, 120_000);
  await waitUntil(page, async (expected) => (await window.shiyu.getWorkspace()).messages.length >= expected, originalCount, 120_000);
  await page.waitForTimeout(1200);
  const synced = await page.evaluate(async () => {
    const current = await window.shiyu.getWorkspace();
    return {
      messages: current.messages.length,
      self: current.messages.filter((m) => m.isSelf).length,
      others: current.messages.filter((m) => !m.isSelf).length,
      chats: current.chats.filter((c) => c.sourceUsername).length,
      enabled: current.wechatSync?.enabled,
      lastSyncAt: current.wechatSync?.lastSyncAt,
      lastError: current.wechatSync?.lastError || '',
      signatures: Object.keys(current.wechatSync?.signatures || {}).length,
      sorted: current.messages.every((m, i) => i === 0 || current.messages[i - 1].timestamp <= m.timestamp),
    };
  });
  console.log('after automatic sync:', JSON.stringify(synced));
  if (synced.messages < originalCount || synced.self === 0 || synced.others === 0 || !synced.lastSyncAt || synced.lastError) {
    throw new Error('auto sync did not restore both directions');
  }
  const disk = JSON.parse(fs.readFileSync(wsFile, 'utf8'));
  const diskBackup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
  console.log('on disk:', JSON.stringify({ messages: disk.messages.length, backup: diskBackup.messages.length, cursor: disk.wechatSync.cursorMs }));
  if (disk.messages.length !== synced.messages || diskBackup.messages.length !== synced.messages) {
    throw new Error('auto save / backup did not persist synced messages');
  }

  // Wait one more poll interval: a second pass must not duplicate messages.
  await page.waitForTimeout(9000);
  const again = await page.evaluate(async () => {
    const ws = await window.shiyu.getWorkspace();
    return { count: ws.messages.length, unique: new Set(ws.messages.map((m) => m.id)).size };
  });
  console.log('message count after another poll:', again);
  if (again.count < synced.messages || again.unique !== again.count) throw new Error('duplicate messages appended by polling');

  const rail = page.locator('.rail');
  await rail.getByRole('button', { name: '设置', exact: true }).click();
  await page.waitForTimeout(700);
  const syncCard = (await page.locator('.wechat-sync-card').innerText()).replace(/\n+/g, ' | ');
  console.log('settings sync card:', syncCard);
  await page.screenshot({ path: path.join(shotsDir, '01-sync-card.png') });
  const stats = await page.locator('.data-stats-grid strong').allInnerTexts();
  console.log('settings stats:', stats);

  await page.getByRole('button', { name: /暂停自动同步/ }).click();
  await waitUntil(page, async () => (await window.shiyu.getWorkspace()).wechatSync?.enabled === false, null, 10_000);
  console.log('toggle off works:', await page.getByRole('button', { name: /开启自动同步/ }).count());
  await page.getByRole('button', { name: /开启自动同步/ }).click();
  await waitUntil(page, async () => (await window.shiyu.getWorkspace()).wechatSync?.enabled === true, null, 10_000);
  console.log('toggle on works');
  console.log('errors:', JSON.stringify(errors));
  await stop(instance);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
