// Node-only integration test for the packaged bundle. No Electron window or model service is started.
// Stub the native Electron shell, keep real IPC handlers, preload bridge, worker, local engines and persistence.
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { listPackage, extractFile } = require('@electron/asar');
const pkg = require('../package.json');
const root = path.resolve(__dirname,'..');
const release = path.join(root,'release','win-unpacked');
const dir = path.join(root,'.test-data');
fs.mkdirSync(dir, { recursive: true });
const tmp = fs.mkdtempSync(path.join(dir,'ipc-'));
const bundle = path.join(release,'resources','app.asar');
const names = listPackage(bundle).map(s => s.replaceAll('\\','/'));
assert.ok(names.includes('/dist-electron/importWorker.cjs'));
assert.equal(names.some(s => /settings\.json|workspace\.json|\.env|\.test-data|\/tests\//.test(s)),false);
for (const file of ['wcdb_key_tool_windows.py','wcdb_key_tool_macos.py','wcdb_legacy_scan.py','LICENSE']) {
  assert.ok(fs.existsSync(path.join(release,'resources','wechat-local',file)), 'missing bundled local WeChat helper: '+file);
}
assert.equal(JSON.parse(extractFile(bundle, 'package.json').toString()).version,pkg.version);
const files = ['main','preload','importWorker'];
for (const name of files) {
  const key = 'dist-electron/' + name + '.cjs';
  const source = extractFile(bundle, key);
  assert.ok(source.equals(fs.readFileSync(path.join(root,key))));
  fs.writeFileSync(path.join(tmp,name + '.cjs'), source);
}
const input = path.join(tmp,'微信演示.json');
const other = path.join(tmp,'微信补录.tsv');
const backup = path.join(tmp,'backup.json');
const data = path.join(tmp,'workspace');
Object.assign(process.env, {
  SHIYU_USER_DATA_DIR: path.join(tmp,'profile'), SHIYU_DATA_DIR: data, SHIYU_TEST_SAVE_DIR: tmp,
  SHIYU_TEST_IMPORT_FILE: [input,other].join(path.delimiter), SHIYU_DEMO_MEDIA_DIR: path.join(release,'resources','demo-media'),
});
delete process.env.VITE_DEV_SERVER_URL;
const noop = () => {};
assert.ok(fs.existsSync(path.join(release,'resources','app.asar.unpacked','dist-electron','importWorker.cjs')));
process.resourcesPath = path.join(release,'resources');
const app = Object.assign(new EventEmitter(), {
  isPackaged: true,
  getVersion: () => pkg.version, setName: noop, setAppUserModelId: noop, setAboutPanelOptions: noop, getAppPath: () => root,
  requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), setPath: noop, getPath:() => tmp, quit: noop,
});
const handlers = new Map();
const contents = Object.assign(new EventEmitter(), {mainFrame:{},isDestroyed:()=>false,setWindowOpenHandler:noop,send:noop});
const event = {sender:contents,senderFrame:contents.mainFrame};
const rendererBus = new EventEmitter();
let nativeWindow;
class TestWindow extends EventEmitter {
  webContents = contents;
  max = false;
  min = false;
  visible = false;
  full = false;
  skip = false;
  bounds = null;
  constructor(options) {
    super();
    assert.equal(options.maximizable, true);
    assert.equal(options.minimizable, true);
    assert.equal(options.transparent, process.platform === 'win32');
    assert.equal(options.backgroundColor, process.platform === 'win32' ? '#00000000' : '#eef2f7');
    assert.equal(options.hasShadow, process.platform !== 'win32');
    assert.ok(options.width <= 1440 && options.height <= 900);
    this.bounds = { x: 40, y: 40, width: options.width, height: options.height };
    nativeWindow = this;
  }
  getBounds() { return { ...this.bounds }; }
  setBounds(next) { this.bounds = { ...next }; this.emit('resize'); }
  isDestroyed() { return false; }
  isFullScreen() { return this.full; }
  isMaximized() { return this.max; }
  isMinimized() { return this.min; }
  isVisible() { return this.visible; }
  loadFile() { this.emit('ready-to-show'); }
  setFullScreen(value) { this.full = value; this.emit(value ? 'enter-full-screen' : 'leave-full-screen'); }
  maximize() { this.max = true; this.emit('maximize'); }
  unmaximize() { this.max = false; this.emit('unmaximize'); }
  minimize() { this.min = true; this.emit('minimize'); }
  restore() { this.min = false; this.emit('restore'); }
  hide() { this.visible = false; this.emit('hide'); }
  show() { this.visible = true; this.emit('show'); }
  setSkipTaskbar(value) { this.skip = value; }
  focus() {}
}
contents.send = (name, payload) => rendererBus.emit(name,event,structuredClone(payload));
let api;
const electron = {
  screen:{getCursorScreenPoint:()=>({x:0,y:0}), getDisplayNearestPoint:()=>({workAreaSize:{width:1440,height:900}}), getDisplayMatching:()=>({workArea:{x:0,y:0,width:1440,height:900}})},
  app, Menu:{setApplicationMenu:noop,buildFromTemplate:noop},
  protocol:{registerSchemesAsPrivileged:noop,handle:noop},safeStorage:{isEncryptionAvailable:()=>false},
  BrowserWindow:TestWindow,
  Tray:class extends EventEmitter { setToolTip(){} setContextMenu(){} destroy(){} },
  nativeImage:{createFromPath:()=>({ isEmpty:()=>true })},
  dialog:{showErrorBox: (_,s)=>{throw Error(s)},showOpenDialog: async()=>({filePaths:[backup]}),showSaveDialog: async()=>({filePath:backup})},
  ipcMain:{handle:(channel, handler)=>handlers.set(channel,handler)},
  ipcRenderer:{on:rendererBus.on.bind(rendererBus),removeListener:rendererBus.removeListener.bind(rendererBus),invoke:async(channel,...args)=>structuredClone(await handlers.get(channel)(event,...structuredClone(args)))},
  contextBridge:{exposeInMainWorld:(_,bridge)=>{api=bridge;}},
};
function load(name) {
  const filename=path.join(tmp,name+'.cjs');
  const code=fs.readFileSync(filename,'utf8');
  const fn=vm.runInThisContext('(function(require,module,exports,__dirname,__filename){\n' + code + '\n})',{filename});
  const module = {exports:{}};
  fn(key => key==='electron' ? electron : require(key),module,module.exports,tmp,filename);
}
async function run(){
  load('main');
  load('preload');
  await new Promise(resolve=>setImmediate(resolve));
  const boot=await api.bootstrap();
  assert.equal(boot.workspace.messages.length,0);
  const events = [];
  const stop = api.onWindowState(state => events.push(state));
  await api.toggleMaximizeWindow();
  assert.equal(events.at(-1).maximized,true);
  await api.minimizeWindow();
  assert.equal((await api.getWindowState()).minimized,true);
  assert.equal(nativeWindow.skip,false);
  assert.equal(nativeWindow.visible,true);
  nativeWindow.restore();
  assert.equal(events.at(-1).minimized,false);
  assert.equal(events.at(-1).maximized,true);
  await api.toggleMaximizeWindow();
  assert.equal(events.at(-1).maximized,false);
  nativeWindow.setFullScreen(true);
  assert.equal(events.at(-1).fullscreen,true);
  await api.toggleMaximizeWindow();
  assert.equal(events.at(-1).fullscreen,false);
  assert.equal(nativeWindow.isMaximized(),false);
  stop();
  const count = events.length;
  nativeWindow.maximize();
  assert.equal(events.length,count);
  console.log('PASS packaged maximize, minimize, restore, fullscreen exit and event cleanup (simulated native window)');
  const t=new Date(2026,2,10,11).getTime();
  const rows=Array.from({length:155},(_,i)=>({id:i+1,sender:'me',senderName:'我',isSelf:true,time:t+i*1000,text:i===0?'海棠项目合同需要周五确认':'海棠项目测试消息 '+i}));
  const write=()=>fs.writeFileSync(input, JSON.stringify({platform:'wechat',chats:[{id:'team',name:'海棠项目',messages:rows}]}));
  write();
  fs.writeFileSync(other,'时间\t发送者\t内容\n2026-03-10 09:00:05\t乙\t未选择的另一条会话');
  const batch=await api.listImportFiles();
  assert.equal(batch.chats.length,2);
  const sel=batch.chats.find(c=>c.name==='海棠项目');
  const {preview}=await api.pickImportFile('batch',{selectionId:batch.selectionId,chatUsernames:[sel.username],startMs:0});
  assert.equal(preview.messageCount,155);
  const imported=await api.commitImport({token:preview.token,watchFile:true,replaceDemo:false,selfSenderId:preview.suggestedSelfId});
  assert.equal(imported.importedMessages,155);
  assert.equal(imported.workspace.messages.every(m=>m.isSelf),true);
  rows.push({id:156,time:t-3000,sender:'other',senderName:'李明',text:'合同已确认'});
  write();
  assert.equal((await api.refreshExports()).added,1);
  assert.equal((await api.refreshExports()).added,0);
  assert.equal((await api.getWorkspace()).chats.length,1);
  console.log('PASS packaged files, preload, main IPC, worker, two-file selection, late update, duplicate skip');
  const first=(await api.getWorkspace()).messages[0];
  const portraitTarget = {chatId:first.chatId,memberId:first.isSelf ? null : first.senderId};
  const portraits=await api.changePortrait({...portraitTarget,action:'note',note:'只在本机'});
  assert.equal(portraits[0].note,'只在本机');
  await assert.rejects(api.changePortrait({...portraitTarget,action:'generate'}),/配置/);
  assert.equal((await api.getWorkspace()).chatPortraits[0].note,'只在本机');
  const inputTask={title:'审查合同',detail:'',status:'todo',priority:'high',date:'2026-03-11',messageId:first.id};
  const task=(await api.saveTask(inputTask)).tasks[0];
  const edit=(await api.saveTask({...inputTask,title:'复核合同',id:task.id,updatedAt:task.updatedAt})).tasks[0];
  assert.equal(edit.sourceMessageIds[0],first.id);
  const done=(await api.updateTask({id:edit.id,status:'done'})).tasks[0];
  assert.equal(done.status,'done');
  assert.equal((await api.removeTask(done)).tasks.length,0);
  const req={scopeKey:'all',anchorDate:'2026-03-10',periodType:'day'};
  const result=await api.generateSummary(req);
  assert.equal(result.report.messageCount,156);
  assert.equal((await api.generateSummary(req)).reused,true);
  await api.summarizeChat({chatId:imported.chatId});
  const settings=(await api.bootstrap()).settings;
  await api.saveSettings({...settings,provider:'ollama',ollamaBaseUrl:'http://127.0.0.1:1',ollamaModel:'mock'});
  const qa=await api.sendQuestion({question:'海棠项目合同谁来确认',scopeLabel:'全部',start:t-3600000,end:t+86400000,chatIds:null,localOnly:true});
  assert.equal(qa.engine,'local');
  assert.ok(qa.citedMessageIds.length);
  assert.equal((await api.removeQuestion(qa.id)).questions.length,0);
  console.log('PASS linked task CRUD, report reuse, timeline summary, local-only answer with citations, question deletion');
  await api.exportWorkspaceBackup();
  assert.equal(JSON.parse(fs.readFileSync(backup,'utf8')).workspace.wechatSync,undefined);
  const out=await api.createArchive({chatIds:null, includeMedia:true, includeReports:true});
  process.env.SHIYU_TEST_IMPORT_FILE=out.record.path;
  const preview2=(await api.pickImportFile('file')).preview;
  assert.equal(preview2.messageCount,156);
  await assert.rejects(api.commitImport({token:preview2.token,selfSenderId:'me',replaceDemo:true}),/确认/);
  assert.equal((await api.getWorkspace()).messages.length,156);
  assert.equal((await api.commitImport({token:preview2.token,selfSenderId:'me',replaceDemo:false})).skippedDuplicates,156);
  process.env.SHIYU_TEST_IMPORT_FILE=input;
  const preview3=(await api.pickImportFile('file')).preview;
  fs.appendFileSync(input,'\n');
  await assert.rejects(api.commitImport({token:preview3.token,selfSenderId:'me',replaceDemo:false}),/更改/);
  await api.clearAll();
  assert.equal((await api.getWorkspace()).messages.length,0);
  const restored=await api.restoreWorkspaceBackup();
  assert.equal(restored.workspace.messages.length,156);
  assert.equal(restored.workspace.wechatSync,undefined);
  assert.equal(restored.workspace.chatPortraits[0].note,'只在本机');
  assert.equal((await api.changePortrait({...portraitTarget,action:'note',note:''})).length,0);
  console.log('PASS packaged portrait note, unavailable model, backup restore and removal');
  assert.ok((await api.resetDemo()).demo);
  console.log('PASS scoped consent enforcement, changed-file rejection, archive round trip, clear, restore, demo');
}
run().catch(error=>{ console.error(error);process.exitCode=1; }).finally(()=>app.emit('before-quit'));
