import { expect, it, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { AppStore, validateWorkspace } from '../src/main/store';
import { parseTimestamp, parseImportFile, commitParsedImport } from '../src/main/importer';
import { buildArchive } from '../src/main/archive';
import { chatKey, combineExports, filterExport, fileSignature, verifySelection } from '../src/main/exportFiles';
import { saveTask, deadline } from '../src/shared/tasks';
import { maskSensitive } from '../src/main/deepseek';
import { mergeTasksIntoWorkspace } from '../src/main/reporting';
import type { Workspace, TaskInput } from '../src/shared/types';

let root: string, store: AppStore, ws: Workspace;
const now = new Date(2026, 9, 4, 12, 30, 12, 77).getTime();
const sender = { sender: 'wx1', senderName: '甲', time: now };
const task: TaskInput = { title: '整理会议记录', detail: '', date: '2026-10-04', status: 'todo', priority: 'medium' };
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shiyu-110-'));
  store = new AppStore({ dataDir: root, demoMediaSourceDir: path.resolve('resources/demo-media'), now });
  store.init();
  ws = store.getWorkspace();
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { force: true, recursive: true });
});
function parse(data: unknown, name = '微信测试.json') {
  const file = path.join(root, name);
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  return parseImportFile(file, ws);
}
function importChats() {
  const { parsed } = parse({platform:'wechat', chats: [
    {id: 'c01', name:'项目组', messages: [{ ...sender, id:'1', text:"=1+1\n新的一行" }, { ...sender, id:'2', text:"'原文" }]},
    {id: 'c02', name:'项目组', messages: [{ ...sender, id:'1', text:'绝不外发的消息' }]},
  ]});
  commitParsedImport(ws, store.mediaDir, parsed, { selfSenderId: '__none__', category: 'personal' });
  return parsed;
}
it('preserves long messages, equal timestamps, identical names and distinct exported IDs', () => {
  const long = '字'.repeat(150);
  const { parsed } = parse([
    { ...sender, text: long + 'A' }, { ...sender, text: long + 'B' }, { ...sender, text: long + 'A', sender: 'wx2' },
    { ...sender, id:1, text: '收到' }, { ...sender, id:2, text: '收到' },
  ]);
  expect(commitParsedImport(ws, store.mediaDir, parsed, { selfSenderId:'wx1' }).importedMessages).toBe(5);
  expect(ws.messages[0].senderName).toBe('甲');
  expect(ws.messages.filter(m => m.isSelf)).toHaveLength(4);
  expect(commitParsedImport(ws, store.mediaDir, parsed, {}).skippedDuplicates).toBe(5);
});
it('accepts tab-separated quoted records and rejects incomplete tables', () => {
  const table = '时间\t发送者\t内容\t是否本人\t会话ID\n2026-10-04 10:00:00\t阿白\t"你好\t世界\n下一段"\t是\ta01';
  const { parsed, preview } = parse(table, '微信.tsv');
  expect(preview.suggestedSelfId).toBeTruthy();
  expect(parsed.chats[0].messages[0].text).toBe('你好\t世界\n下一段');
  expect(parsed.chats[0].sourceUsername).toBe('a01');
  expect(() => parse(table + '\n"不完整', '微信.tsv')).toThrow(/引号/);
});
it('honors offsets, milliseconds and seconds, drops invalid dates with a warning', () => {
  expect(parseTimestamp('2026-03-05T11:11:11.123+08:00')).toBe(Date.parse('2026-03-05T03:11:11.123Z'));
  expect(parseTimestamp(now)).toBe(now);
  expect(parseTimestamp(1700000000)).toBe(1700000000000);
  const { preview } = parse([{...sender,text:'ok'}, {...sender,time:'2026-02-29',text:'bad'}, {senderName:'甲',text:'bad'}]);
  expect(preview.messageCount).toBe(1);
  expect(preview.warnings[0]).toMatch(/2 条/);
});
it('handles exported columns and multiple per-chat identities', () => {
  const { parsed, preview } = parse([{ StrTalker:'A', StrContent:'测试1', Type:1, CreateTime:now, IsSender:1, senderId:'myA' },
    { StrTalker:'B', StrContent:'测试2', Type:1, CreateTime:now, IsSender:1, senderId:'myB' }]);
  expect(preview.suggestedSelfId).toBe('__marked__');
  commitParsedImport(ws, store.mediaDir, parsed, { selfSenderId: preview.suggestedSelfId! });
  expect(ws.chats).toHaveLength(2);
  expect(ws.messages.every(m => m.type === 'text' && m.isSelf)).toBe(true);
});
it('limits tracked history to selected conversations and date bounds even when an export grows', () => {
  const parsed = importChats();
  const next = parse([{...sender,chatId:'c01',time:now + 1,text:'更新'}, {...sender,chatId:'c03',time:now + 1,text:'未选'}], '微信新增.json').parsed;
  const all = combineExports([parsed, next]);
  const options = {chatUsernames:[chatKey(parsed.chats[0])], startMs: now + 1};
  const subset = filterExport(all, options);
  expect(subset.chats[0].messages.map(m => m.text)).toEqual(['更新']);
  expect(() => filterExport(all, { ...options, endMs:now })).toThrow();
  expect(commitParsedImport(ws, store.mediaDir, subset, {}).importedMessages).toBe(1);
  expect(ws.chats).toHaveLength(2);
  expect(ws.chats.every(c => c.category === 'personal')).toBe(true);
});
it('rejects files changed after preview, non-file targets and missing files', () => {
  const file = path.join(root,'test.csv');
  fs.writeFileSync(file, 'ok');
  const selection = {files: [file], signature:fileSignature([file])};
  fs.appendFileSync(file, '\nmodified');
  expect(() => verifySelection(selection)).toThrow(/已更改/);
  expect(() => fileSignature([root])).toThrow();
  expect(() => fileSignature([file + 'gone'])).toThrow();
});
it('excludes global tasks and reports from scoped ZIPs, even for an empty selection', () => {
  importChats();
  saveTask(ws, { ...task, title:'禁止出现在归档里的任务'}, 'secret', now);
  for (const chatIds of [[ws.chats[0].id], []]) {
    const output = path.join(root,'subset.zip');
    const record = buildArchive(ws,store.mediaDir,{ chatIds,includeReports:true },output);
    expect(record.messageCount).toBe(chatIds.length * 2);
    const zip = new AdmZip(output);
    for (const entry of zip.getEntries()) {
      expect(entry.entryName).not.toMatch(/11_AI总结/);
      expect(entry.getData().toString('utf8')).not.toMatch(/禁止出现在归档里的任务|绝不外发的消息/);
    }
  }
});
it('round trips same-named chats, safe spreadsheet text, timestamps, sender identity and categories', () => {
  importChats();
  const output = path.join(root,'full.zip');
  buildArchive(ws,store.mediaDir,{},output);
  const zip = new AdmZip(output);
  expect(zip.getEntries().filter(e => e.entryName.includes('/按会话/'))).toHaveLength(2);
  expect(zip.getEntry('索引/消息明细.csv')!.getData().toString()).toContain("'=1+1");
  const restored = parseImportFile(output,ws).parsed;
  expect(restored.chats).toHaveLength(2);
  expect(restored.chats[0].messages[0]).toMatchObject({timestamp: now, senderId:'wx1',text:'=1+1\n新的一行'});
  expect(restored.chats[0].messages[1].text).toBe("'原文");
  expect(restored.chats[0].category).toBe('personal');
  expect(commitParsedImport(ws, store.mediaDir, restored, {}).importedMessages).toBe(0);
});
it('does not clear user data on an empty replacement, drops old profile and sync on confirmed replacement', () => {
  const parsed = importChats();
  ws.demoExplicit = true;
  ws.selfPortrait = {} as Workspace['selfPortrait'];
  ws.wechatSync = { enabled: true, dbDir: 'session', chatUsernames:['x'], cursorMs:0, accountName:'x' };
  expect(() => commitParsedImport(ws,store.mediaDir,{ ...parsed,chats:[] }, {replaceDemo:true})).toThrow();
  expect(ws.messages).toHaveLength(3);
  commitParsedImport(ws, store.mediaDir, parsed, {replaceDemo:true, selfSenderId:'__none__'});
  expect(ws.demoExplicit || ws.wechatSync || ws.selfPortrait).toBeUndefined();
});
it('does not restore session tracking from disk and validates unique references', () => {
  importChats();
  ws.wechatSync = {enabled:true,dbDir:'session',chatUsernames:[],accountName:'files',cursorMs:0};
  store.save();
  expect(JSON.parse(fs.readFileSync(path.join(root,'workspace.json'),'utf8')).wechatSync).toBeUndefined();
  expect(() => validateWorkspace({...ws,messages:[ws.messages[0],ws.messages[0]]})).toThrow(/重复/);
  expect(() => validateWorkspace({...ws,chats:[]})).toThrow(/不存在/);
  expect(store.resolveMediaPath('../private.txt')).toBeNull();
});
it('does not remove media or mutate saved settings if a disk or secure storage write fails', () => {
  importChats();
  const media = path.join(store.mediaDir,'test.png');
  fs.writeFileSync(media,'test');
  const settings = store.getPublicSettings();
  expect(() => store.updateSettings({ ...settings, model:'changed',apiKey:'secret' })).toThrow();
  expect(store.getPublicSettings()).toEqual(settings);
  vi.spyOn(store,'save').mockImplementationOnce(() => { throw new Error('disk full'); });
  expect(() => store.clearAll()).toThrow('disk full');
  expect(store.getWorkspace().messages).toHaveLength(3);
  expect(fs.existsSync(media)).toBe(true);
});
it('links edits to the original evidence, rejects stale edits and protects manual items when the cache rolls over', () => {
  importChats();
  const first = saveTask(ws,{...task,messageId:ws.messages[0].id},'original',now);
  const edit = saveTask(ws,{...task,id:first.id,updatedAt:now,title:'记录修订'},'ignored',now + 1);
  expect(edit.sourceMessageIds).toEqual([ws.messages[0].id]);
  expect(() => saveTask(ws,{...task,id:first.id,updatedAt:now},'ignored',now + 2)).toThrow(/变更/);
  expect(() => saveTask(ws,{...task,messageId:'missing'},'unknown')).toThrow(/原消息/);
  mergeTasksIntoWorkspace(ws, Array.from({length:180},(_,i) => ({...edit,origin:'local',title:'建议'+i,id:'auto'+i})), now);
  expect(ws.tasks).toHaveLength(141);
  expect(ws.tasks).toContainEqual(edit);
});
it('computes deadlines by local calendar day and validates invalid dates', () => {
  const item = saveTask(ws,task,'1',now);
  expect(deadline(item, now)).toBe('today');
  expect(deadline(item, new Date(2026,9,5).getTime())).toBe('overdue');
  expect(deadline(item, new Date(2026,9,3).getTime())).toBe('soon');
  expect(deadline({...item,status:'done'},now)).toBe('none');
  expect(() => saveTask(ws, { ...task,date:'2026-02-29'}, '2')).toThrow(/截止日期/);
});
it('masks verification codes and credential-like text while retaining common project numbers', () => {
  const masked = maskSensitive('验证码 123456  Bearer mock_token  sk-dummyvalue123456 合同编号 567811');
  expect(masked).not.toMatch(/123456|mock_token|dummyvalue/);
  expect(masked).toContain('567811');
});
