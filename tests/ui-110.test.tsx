import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import { AppContext, type AppContextValue } from '../src/renderer/context';
import Chats from '../src/renderer/pages/Chats';
import { usePeople, PortraitPanel } from '../src/renderer/pages/ChatPeople';
import Work from '../src/renderer/pages/Work';
import Settings from '../src/renderer/pages/Settings';
import Ask from '../src/renderer/pages/Ask';
import MessageSearch from '../src/renderer/modals/MessageSearch';
import TaskEditor from '../src/renderer/modals/TaskEditor';
import type { Workspace } from '../src/shared/types';
import { saveTask } from '../src/shared/tasks';

const now = Date.now();
const ws: Workspace = {
  version:1, selfId:'self', selfName:'我', demo:false, createdAt:now, updatedAt:now,
  chats:[{id:'A',name:'测试会话',platform:'wechat',kind:'private',category:'work',color:'#3478ff'}],
  messages:Array.from({length:3500},(_,i)=>({ id:'m'+i, chatId:'A', senderName:'小禾', senderId:'other', isSelf:false, timestamp:now-(3500-i)*60000, type:'text', text:'合成测试消息 '+i })),
  tasks:[], reports:[], questions:[], contexts:{}, digests:[], exports:[],
};
function render(child: ReactNode, workspace = ws) {
  const value = { workspace, activeChatId:'A', focusMessageId:'m2', settings: { provider:'ollama', aiReady:true, baseUrl:'https://example.invalid',model:'mock',ollamaModel:'mock',ollamaBaseUrl:'http://127.0.0.1',maskBeforeSend:true }, dataDir:'mock', version:'1.1.0' } as AppContextValue;
  return renderToStaticMarkup(createElement(AppContext.Provider, {value}, child));
}
it('locates a message outside the last 30 on first render with bounded timeline output', () => {
  const html = render(createElement(Chats));
  expect(html).toContain('message-row is-focused');
  expect(html).toContain('合成测试消息 2<');
  expect(html).not.toContain('合成测试消息 3499');
  expect(html.match(/class="message-row/g)?.length).toBeLessThan(60);
  expect(html).toContain('回到最新');
});
it('renders a bounded first search page with all match counts', () => {
  const html = render(createElement(MessageSearch,{close:()=>{}}));
  expect(html).toContain('找到 3500 条');
  expect(html.match(/class="sy-hit"/g)).toHaveLength(40);
  expect(html).toContain('合成测试消息 3499');
});
it('offers creation, filters, source lookup, and a prefilled message editor', () => {
  const workspace=structuredClone(ws);
  saveTask(workspace,{title:'编制计划',project:'新项目',status:'todo',priority:'high',detail:'',messageId:'m2'},'t');
  const html=render(createElement(Work),workspace);
  for (const word of ['新建待办','编辑待办','搜索待办','筛选项目','新项目','原文']) expect(html).toContain(word);
  expect(render(createElement(TaskEditor,{message:ws.messages[2],close:()=>{}}))).toContain('value="合成测试消息 2"');
});
it('shows local-only search and all-history scope when a model is configured', () => {
  const html=render(createElement(Ask));
  expect(html).toContain('仅本地查找');
  expect(html).toContain('全部历史');
});
it('allows restoring backups on a completely empty workspace', () => {
  const html=render(createElement(Settings),{...ws,chats:[],messages:[]});
  const button=html.split('<button').find(s=>s.split('</button>')[0].includes('从备份恢复'));
  expect(button).toBeTruthy();
  expect(button!.split('>')[0]).not.toContain('disabled');
});

it('renders both profiles without a prior summary and preserves speaker scope in the details', () => {
  const data=structuredClone(ws);
  data.messages=[
    {...data.messages[0],text:'我喜欢烘焙'},
    {...data.messages[1],text:'我喜欢骑行', isSelf:true, senderId:'self', senderName:'本人'},
    {...data.messages[2],text:'我不吃辣'},
  ];
  const markup=render(createElement(Chats),data);
  expect(markup).toContain('查看对方画像');
  expect(markup).toContain('查看我的画像');
  function Panel() {
    const people=usePeople(data.chats[0],data.messages,[]);
    return createElement(PortraitPanel,{people});
  }
  const panel=render(createElement(Panel),data);
  expect(panel).toContain('我喜欢烘焙');
  expect(panel).toContain('我不吃辣');
  expect(panel).not.toContain('我喜欢骑行');
  expect(panel).toContain('AI 深入分析');
  expect(panel).toContain('原文线索');
  expect(panel).toContain('暂缺明确线索');
});
