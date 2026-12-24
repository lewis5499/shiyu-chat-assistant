import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateDeepPersonPortraitInWorkspace } from '../src/main/personDeepProfile';
import { validPortraits, facetKeys, type PersonDeepProfile, type PersonPortrait } from '../src/shared/people';
import type { Message, Workspace } from '../src/shared/types';

const NOW = Date.UTC(2026, 11, 24, 10);
const chatId = 'c_deep';
const memberId = 'peer';
const rows: Message[] = Array.from({ length: 400 }, (_, i) => ({
  id: 'm' + i, chatId, senderId: memberId, senderName: '小林', isSelf: false,
  timestamp: Date.UTC(2024, 0, 1) + i * 86400000, type: 'text',
  text: i === 4 ? '我从小就喜欢看星星，老家在青岛。' : i === 398 ? '我最近开始学攀岩，也在准备换工作。' : '第' + i + '条普通的日常聊天记录，提到了小事和安排。',
}));
const oldSection = (facet: string, title: string, evidence: string) => ({
  facet: facet as any, overview: '旧详细档案里的这一维度', points: [{ title, detail: '这是上一版详细档案里已经确认的旧事实，不能被近期消息覆盖。', evidenceIds: [evidence] }],
});
const oldDeep: PersonDeepProfile = {
  generatedAt: NOW - 20 * 86400000, provider: 'deepseek', model: 'mock', sourceCount: 300, textCount: 300,
  sampleCount: 150, digestCount: 0, summary: '旧版详细档案总览', sections: [
    oldSection('likes', '旧爱好：看星星', 'm4'),
    oldSection('background', '老家青岛', 'm4'),
  ], timeline: [{ period: '2024-01', change: '旧的成长节点，仍应保留。', evidenceIds: ['m4'] }], carriedFrom: NOW - 30 * 86400000,
};
const oldPortrait: PersonPortrait = {
  chatId, memberId, note: '我的备注',
  analysis: { generatedAt: NOW - 20 * 86400000, provider: 'deepseek', model: 'mock', sourceCount: 300, sampleCount: 150,
    items: [{ facet: 'likes', title: '看星星', detail: '喜欢看星星。', evidenceIds: ['m4'] }], deep: oldDeep },
};
const ws = (): Workspace => ({
  version: 1, demo: false, selfId: 'me', selfName: '我',
  chats: [{ id: chatId, platform: 'wechat', name: '小林', kind: 'private', color: '#000' }], messages: rows,
  tasks: [], contexts: {}, digests: [], reports: [], questions: [], exports: [], chatPortraits: [oldPortrait],
  createdAt: NOW, updatedAt: NOW,
});
const config = { provider: 'deepseek' as const, model: 'mock-deep', baseUrl: 'https://unit.invalid', apiKey: 'test', mask: true };
afterEach(() => { vi.unstubAllGlobals(); });

describe('full-history person detail profile', () => {
  it('samples across the whole history, keeps old deep points, validates evidence and fills all facets', async () => {
    const response = {
      summary: '跨全部历史的总览：这个人从喜欢看星星到开始攀岩，经历了工作方向的变化。',
      sections: [
        { facet: 'likes', overview: '喜欢户外与新的挑战。', points: [
          { title: '最近开始学攀岩', detail: '最近开始学攀岩，并把它作为新的兴趣持续练习，和过去的静态爱好形成变化。', evidenceIds: ['m398'] },
          { title: '伪造证据', detail: '这条没有任何有效证据，必须被丢弃。', evidenceIds: ['missing-id'] },
        ] },
        { facet: 'work', overview: '正在准备换工作。', points: [
          { title: '准备换工作', detail: '已经决定开始准备换工作，这是近期的主要变化之一。', evidenceIds: ['m398'] },
        ] },
        { facet: 'background', overview: '背景相关的新记录。', points: [
          { title: '新的背景线索', detail: '这条新的背景线索同样引用了最早那条消息，但它和“老家青岛”是不同的事实。', evidenceIds: ['m4'] },
        ] },
      ],
      timeline: [{ period: '2024-01', change: '在这一年开始形成自己的兴趣与生活方向。', evidenceIds: ['m4'] }],
    };
    let requestBody: any;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      requestBody = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(response) } }] }), { status: 200 });
    }));
    const updated = await generateDeepPersonPortraitInWorkspace(ws(), { chatId, memberId }, config, { now: NOW });
    const doc = updated.find((p) => p.chatId === chatId && p.memberId === memberId)!;
    const deep = doc.analysis?.deep!;
    expect(deep.sections.map((s) => s.facet)).toEqual(facetKeys);
    expect(deep.sections.every((s) => s.overview && Array.isArray(s.points))).toBe(true);
    expect(deep.sections.find((s) => s.facet === 'likes')!.points.map((p) => p.title)).toEqual(['最近开始学攀岩', '旧爱好：看星星']);
    expect(deep.sections.find((s) => s.facet === 'likes')!.points[1].carried).toBe(true);
    expect(deep.sections.find((s) => s.facet === 'background')!.points.map((p) => p.title)).toEqual(['新的背景线索', '老家青岛']);
    expect(deep.sections.find((s) => s.facet === 'background')!.points[1].carried).toBe(true);
    expect(deep.carriedFrom).toBe(oldDeep.generatedAt);
    expect(doc.analysis?.items[0].title).toBe('看星星');
    expect(deep.sampleCount).toBe(260);
    const user = requestBody.messages[1].content;
    const parsed = JSON.parse(user);
    expect(parsed.rawSample[0].id).toBe('m0');
    expect(parsed.rawSample.at(-1).id).toBe('m399');
    expect(parsed.rawSample.some((m: any) => m.id === 'm4')).toBe(true);
    expect(parsed.previousDeep.sections[0].points[0].title).toBe('旧爱好：看星星');
    expect(deep.sections.find((s) => s.facet === 'likes')!.points.some((p) => p.title === '伪造证据')).toBe(false);
    expect(validPortraits(updated, rows)).toBe(true);
  });
});
