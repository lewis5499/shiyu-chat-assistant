import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message, Workspace } from '../src/shared/types';
import { chatSpeakers, classify, describePerson, isSource, samplePerson, validPortraits } from '../src/shared/people';
import { changePortrait, readFindings } from '../src/main/personPortrait';
import { validateWorkspace } from '../src/main/store';

const t = new Date(2026, 2, 11, 8).getTime();
const msg = (id: string, senderId: string, text: string, extra: Partial<Message> = {}): Message =>
  ({ id, chatId: 'room', senderId, senderName:'同名', isSelf: senderId === 'me', timestamp: t, type: 'text', text, ...extra });
const rows = [
  msg('01','me','我喜欢看书'),
  msg('02','a','我喜欢骑行', { quotedText: '我喜欢摇滚' }),
  msg('03','b','我喜欢画画'),
  msg('04','a','我想学游泳', {chatId:'other'}),
  msg('05','a','我喜欢饮茶', {type:'system'}),
  msg('06','unknown','我喜欢未知的事'),
  msg('07','a','[图片]', {type:'image'}),
];
const ws = () => ({chats: [{id:'room', name:'小组'},{id:'other', name:'另一组'}],messages: rows} as Workspace);
const target = { chatId:'room', memberId:'a' };
const finding = { facet:'likes', title:'骑行', detail:'表示自己喜欢骑行', refs:['M1'] };
const cfg = {model:'test', baseUrl:'https://unit.invalid', apiKey:'test', mask:true};
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('per-conversation portraits', () => {
  it('isolates same-name members, self, system rows and unrelated rooms', () => {
    const people = chatSpeakers(rows,'room');
    expect(people.peers.map(v=>v.id)).toEqual(['a','b']);
    expect(people.groups.get(null)?.map(v=>v.id)).toEqual(['01']);
    expect(people.groups.get('a')?.map(v=>v.id)).toEqual(['02','07']);
    expect(rows.filter(m=>isSource(m,target)).map(v=>v.id)).toEqual(['02','07']);
    expect(isSource(msg('y','a','x',{isSelf:true}),target)).toBe(false);
  });
  it('distinguishes boundaries, preferences, commitments, dates and quotes', () => {
    expect(classify(msg('1','a','我不喜欢香水'))).toEqual(['boundaries']);
    expect(classify(msg('2','a','我平时喜欢喝茶'))).toEqual(expect.arrayContaining(['likes','routine']));
    expect(classify(msg('3','a','我明天帮你取快递'))).toContain('commitments');
    expect(classify(msg('4','a','他说“我喜欢红色”'))).toEqual([]);
    expect(classify(msg('5','a','我最近搬家了'))).toContain('changes');
    expect(classify(msg('6','a','你喜欢唱歌吗？',{quotedText:'我喜欢唱歌'}))).toEqual([]);
  });
  it('uses consecutive 30 day windows anchored to the transcript', () => {
    const dated = [61,59,30,29,0].map(d => msg(String(d),'a','今天吃饭吗？',{timestamp:new Date(2026,2,11-d,8).getTime()}));
    const stats = describePerson(dated,t);
    expect(stats).toMatchObject({total:5,activeDays:5,peak:8,questions:5,previous:2,recent:2});
    expect(stats.topics[0]).toMatchObject({label:'饮食',count:5,previous:2,recent:2});
    expect(describePerson([],t)).toMatchObject({total:0,avgLength:0,activeDays:0});
  });
  it('keeps rare, early and late evidence within a bounded sample', () => {
    const long = Array.from({length:2500},(_,i) => msg('m'+i,'a',i===702 ? '我对花生过敏' : '测试记录 '+i,{timestamp:t+i}));
    const sampled = samplePerson(long);
    expect(sampled).toHaveLength(150);
    expect(sampled.map(m=>m.id)).toEqual(expect.arrayContaining(['m0','m702','m2499']));
    expect(sampled[0].id).toBe('m0');
    expect(sampled.at(-1)?.id).toBe('m2499');
  });
  it('drops mixed, unknown, unreferenced and duplicate model claims', () => {
    expect(readFindings([finding,finding,{...finding,detail:'伪造',refs:['M1','M9']},{...finding,facet:'__proto__'},{...finding,refs:[]},null], [rows[1]]))
      .toEqual([{facet:'likes',title:'骑行',detail:'表示自己喜欢骑行',evidenceIds:['02']}]);
  });
  it('sends only selected text using aliases, preserves local notes and validates backup ownership', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({items:[finding]})}}]})));
    vi.stubGlobal('fetch',fetcher);
    const data=ws();
    data.chatPortraits=await changePortrait(data,{...target, action:'note',note:'私人备忘'},null);
    expect(fetcher).not.toHaveBeenCalled();
    data.chatPortraits=await changePortrait(data,{...target, action:'generate'},cfg);
    const request=JSON.parse((fetcher.mock.calls as any)[0][1].body);
    const payload=request.messages[1].content;
    expect(payload).toContain('我喜欢骑行');
    expect(payload).not.toMatch(/看书|摇滚|画画|游泳|饮茶|未知的事|私人备忘|图片|同名/);
    expect(data.chatPortraits[0]).toMatchObject({note:'私人备忘',analysis:{sourceCount:2,sampleCount:1}});
    expect(validateWorkspace(data).chatPortraits).toHaveLength(1);
    const changed=structuredClone(data);
    changed.chatPortraits![0].analysis!.items[0].evidenceIds=['01'];
    expect(()=>validateWorkspace(changed)).toThrow(/画像/);
    expect(validPortraits([data.chatPortraits[0],data.chatPortraits[0]],rows)).toBe(false);
    const cleared=await changePortrait(data,{...target,action:'clear'},null);
    expect(cleared).toEqual([{...target,note:'私人备忘'}]);
  });
  it('does not replace an existing document on invalid responses or missing speakers', async () => {
    const data=ws();
    data.chatPortraits=[{...target,note:'保留'}];
    vi.stubGlobal('fetch',vi.fn(async () => new Response(JSON.stringify({choices:[{message:{content:'{"items":[]}'}}]}))));
    await expect(changePortrait(data,{...target,action:'generate'},cfg)).rejects.toThrow(/保留/);
    await expect(changePortrait(data,{...target,action:'note',memberId:'x',note:'abc'},null)).rejects.toThrow();
    await expect(changePortrait(data,{...target,action:'note',note:'x'.repeat(2001)},null)).rejects.toThrow();
    expect(data.chatPortraits[0].note).toBe('保留');
  });
});
