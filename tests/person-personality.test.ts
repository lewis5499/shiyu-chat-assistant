import { afterEach, describe, expect, it, vi } from 'vitest';
import { generatePersonPersonalityInWorkspace } from '../src/main/personPersonality';
import { changePortrait } from '../src/main/personPortrait';
import { generateDeepPersonPortraitInWorkspace } from '../src/main/personDeepProfile';
import {
  facetKeys, jungFunctionKeys, psychDimensionKeys, validPortraits, type PersonDeepProfile, type PersonPortrait,
} from '../src/shared/people';
import type { Message, Workspace } from '../src/shared/types';

const NOW = Date.UTC(2026, 11, 25, 2);
const chatId = 'c_personality';
const memberId = 'peer';
const rows: Message[] = Array.from({ length: 70 }, (_, i) => ({
  id: 'pm' + i, chatId, senderId: memberId, senderName: '小林', isSelf: false,
  timestamp: Date.UTC(2024, 5, 1) + i * 86400000, type: 'text',
  text: i === 3 ? '我喜欢先听别人说完，再表达自己的想法；一个人待着也能恢复。' : '第' + i + '条聊天，聊到了日常的安排、感受和选择。',
}));
const deepSections = facetKeys.map((facet) => ({
  facet, overview: '这是详细档案中对' + facet + '的概述。', points: [{ title: '细节' + facet, detail: '这是一个带日期的具体事实，包含场景和条件。', evidenceIds: ['pm' + 3] }],
}));
const baseDeep: PersonDeepProfile = {
  generatedAt: NOW - 2 * 86400000, provider: 'deepseek', model: 'mock', sourceCount: 70, textCount: 70,
  sampleCount: 70, digestCount: 0, summary: '这个人温和、重视自主，也在意关系中的被看见。', sections: deepSections,
  timeline: [{ period: '2025-01', change: '从习惯照顾别人转向表达自己的需要。', evidenceIds: ['pm3'] }],
};
const oldPortrait: PersonPortrait = {
  chatId, memberId, note: '我的备注',
  analysis: { generatedAt: NOW - 2 * 86400000, provider: 'deepseek', model: 'mock', sourceCount: 70, sampleCount: 70,
    items: [{ facet: 'likes', title: '喜欢聊天', detail: '喜欢聊天。', evidenceIds: ['pm3'] }], deep: baseDeep },
};
const ws = (deep = baseDeep): Workspace => ({
  version: 1, demo: false, selfId: 'me', selfName: '我',
  chats: [{ id: chatId, platform: 'wechat', name: '小林', kind: 'private', color: '#000' }], messages: rows,
  tasks: [], contexts: {}, digests: [], reports: [], questions: [], exports: [],
  chatPortraits: [{ ...oldPortrait, analysis: { ...oldPortrait.analysis!, deep } }], createdAt: NOW, updatedAt: NOW,
});
const config = { provider: 'deepseek' as const, model: 'mock-psy', baseUrl: 'https://unit.invalid', apiKey: 'test', mask: true };
afterEach(() => vi.unstubAllGlobals());

function personalityResponse() {
  const evidence = ['pm3', 'pm4'];
  const functions = jungFunctionKeys.filter((code) => code !== 'Se').map((code, i) => ({
    code, strength: i === 0 ? 5 : 3, level: i === 0 ? 'high' : 'mid',
    insight: code + ' 在此人的日常表达里有具体表现，会体现在安排、感受和边界上。',
    evidenceIds: i === 0 ? ['pm3', 'not-a-real-id'] : [evidence[i % 2]], watch: '在更具体的事件里核对是否稳定。',
  }));
  return {
    confidence: 'high', summary: '这是一个重视自主、也在意关系温度的人；表达前常先观察，遇到压力时倾向先说清事实再谈感受，需要被尊重和留有选择。',
    jung: { summary: '八维中 Fi、Si 和 Ne 较突出；这不是能力排序，而是这段聊天里常被用到的功能。', caveat: '这是聊天文字中的观察，不是正式心理测评。',
      functions, typeHints: [{ label: 'INFP 式倾向（Fi-Ne）', reason: '仅作检索线索，不足以确定类型。' }],
      dynamics: [
        { role: 'persona', insight: '在关系里常扮演体谅、稳定的那个人，先把场面照顾好。', evidenceIds: ['pm3'], alternative: '也可能只是当时关系阶段的相处方式。' },
        { role: 'shadow', insight: '不太愿意把疲惫和不满说出口，可能会积压后突然退开。', evidenceIds: ['pm4'], alternative: '也可能是对冲突的谨慎，而非压抑。' },
        { role: 'complex', insight: '反复出现“不能麻烦别人”的主题，重要时刻会先自己扛。', evidenceIds: ['pm5'], alternative: '这也可能来自现实中的责任感。' },
        { role: 'growth', insight: '练习把自己的需要说出来，同时允许别人照顾自己。', evidenceIds: ['pm6'], alternative: '成长方向不是另一条人格结论。' },
      ] },
    humanistic: { summary: '核心需要是被尊重、被看见和拥有选择；在安全的关系里会愿意成长和表达。',
      needs: [
        { name: '自主', description: '希望自己的选择被尊重，不喜欢被安排或被替自己做决定。', when: '在计划、工作和关系边界被推动时最明显。', evidenceIds: ['pm3'], support: '先给选项和空间，再表达你的想法。' },
        { name: '被看见', description: '需要别人注意到 ta 的认真和体贴，而不只是得到帮助。', when: '在长期照顾别人后，或被当作理所当然时最明显。', evidenceIds: ['pm4'], support: '具体说出你欣赏 ta 的哪一点，而不是只说谢谢。' },
      ], selfWorth: '当事情做得好、关系顺利时更容易觉得自己有价值；累了或没帮上忙时会苛责自己。',
      growthDirection: '更多地把“我的需要”当作正常的，而不是需要先证明自己才配得到照顾。',
      supportiveStance: ['先问对方是想要倾听还是建议，再决定是否给意见。', '尊重 ta 的节奏和选择，不替 ta 做决定。'] },
    psychology: { summary: '情绪表达偏温和；压力下容易先独自消化，再寻求可信的人。', dimensions: [
      { key: 'emotion', insight: '情绪表达克制、语气温和，通常先用平静的话带过，信任后才说深层感受。', evidenceIds: ['pm3'], alternative: '也可能是这段聊天里更放松或更正式。', watch: '留意 ta 说“没事”时是否有不同表现。' },
      { key: 'stress', insight: '压力下可能先自己扛一阵，再找信得过的人说。', evidenceIds: ['pm4'], alternative: '也可能只是当前聊天场景没有表达。', watch: '问 ta 最近累的时候通常怎么恢复。' },
      { key: 'attachment', insight: '需要一定空间才会靠近；稳定和可预测比热烈更重要。', evidenceIds: ['pm5'], alternative: '这可能是关系阶段的谨慎，而不是稳定风格。', watch: '观察 ta 在计划被打乱或联系变少时的反应。' },
      { key: 'defense', insight: '会用“先讲道理、先照顾别人”来绕开自己的负面情绪。', evidenceIds: ['pm6'], alternative: '也可能是文化或家庭中的沟通习惯。', watch: '当 ta 说“没关系”但继续提及时，是否在回避真实需要。' },
      { key: 'decision', insight: '做决定前会先想清楚并收集信息，不喜欢被推着走。', evidenceIds: ['pm3'], alternative: '有时也会用拖延来避免冲突。', watch: '看 ta 在时间紧的选择里会怎样取舍。' },
      { key: 'identity', insight: '看重可靠、真诚和独立，想成为能照顾自己也照顾别人的人。', evidenceIds: ['pm4'], alternative: '也可能是对“懂事”角色的长期认同。', watch: '问 ta 若不需要照顾任何人，理想的一天会是什么样。' },
    ], strengths: [{ title: '细致体贴', detail: '能记住别人说过的细节，并在行动里体现出来。', evidenceIds: ['pm3'] }],
      tensions: [{ title: '照顾他人和表达自己', detail: '一方面想顾全关系，另一方面也怕自己的需要成为负担。', evidenceIds: ['pm4'] }] },
    guide: { do: ['给选项而不是直接替 ta 决定。', '具体说出一件你欣赏 ta 的小事。'], avoid: ['用“你想太多了”否定感受。'], questions: ['你最近一次觉得被理解，是什么情况？', '如果完全不用照顾别人的感受，你会怎么选？'] },
    limits: ['只来自聊天文字，不能代表现实中的所有表现。', '关系阶段和近期事件会影响这段观察。'],
  };
}

describe('whole-person personality analysis', () => {
  it('fills all eight Jung functions, keeps evidence valid, and preserves existing deep data', async () => {
    let userPayload: any;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); userPayload = JSON.parse(body.messages[1].content);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(personalityResponse()) } }] }), { status: 200 });
    }));
    const updated = await generatePersonPersonalityInWorkspace(ws(), { chatId, memberId }, config, { now: NOW });
    const doc = updated.find((p) => p.chatId === chatId && p.memberId === memberId)!;
    const deep = doc.analysis?.deep!; const p = deep.personality!;
    expect(p.jung.functions.map((f) => f.code)).toEqual(jungFunctionKeys);
    expect(p.jung.functions.find((f) => f.code === 'Se')!.level).toBe('unclear');
    expect(p.jung.functions.find((f) => f.code === 'Te')!.evidenceIds).toEqual(['pm3']);
    expect(p.jung.dynamics).toHaveLength(4);
    expect(p.psychology.dimensions.map((d) => d.key)).toEqual(psychDimensionKeys);
    expect(p.psychology.dimensions.find((d) => d.key === 'identity')!.evidenceIds).toEqual(['pm4']);
    expect(p.humanistic.needs.map((n) => n.name)).toEqual(['自主', '被看见']);
    expect(p.deepGeneratedAt).toBe(baseDeep.generatedAt);
    expect(deep.summary).toBe(baseDeep.summary);
    expect(doc.analysis?.items[0].title).toBe('喜欢聊天');
    expect(p.evidenceCount).toBeGreaterThan(0);
    expect(validPortraits(updated, rows)).toBe(true);
    expect(userPayload.deepSummary).toContain('温和');
    expect(userPayload.rawSample[0].id).toBe('pm0');
    expect(userPayload.rawSample.at(-1).id).toBe('pm69');
  });

  it('keeps deep detail and personality when the quick portrait is regenerated', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(personalityResponse()) } }] }), { status: 200 })));
    const withPersonality = await generatePersonPersonalityInWorkspace(ws(), { chatId, memberId }, config, { now: NOW });
    const before = withPersonality.find((p) => p.chatId === chatId && p.memberId === memberId)!.analysis!.deep!;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      items: [{ facet: 'likes', title: '快速画像新发现', detail: '快速画像这一次写出了新的细节，它来自当前抽样中的原话。', refs: ['M1'] }],
    }) } }] }), { status: 200 })));
    const updated = await changePortrait({ ...ws(), chatPortraits: withPersonality }, { chatId, memberId, action: 'generate' }, config);
    const doc = updated.find((p) => p.chatId === chatId && p.memberId === memberId)!;
    expect(doc.analysis!.items[0].title).toBe('快速画像新发现');
    expect(doc.analysis!.deep).toEqual(before);
    expect(doc.analysis!.deep!.personality?.jung.functions).toHaveLength(8);
    expect(validPortraits(updated, rows)).toBe(true);
  });

  it('preserves previous personality snapshot and evidence choices when factual detail is regenerated', async () => {
    let firstPayload: any;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)); firstPayload = JSON.parse(body.messages[1].content);
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(personalityResponse()) } }] }), { status: 200 });
    }));
    const withPersonality = await generatePersonPersonalityInWorkspace(ws(), { chatId, memberId }, config, { now: NOW });
    const deep = withPersonality[0].analysis!.deep!;
    const previousPersonality = deep.personality!;
    // Regenerating the factual detail must carry the existing personality snapshot unchanged.
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      summary: '更新后的详细档案总览。', sections: [{ facet: 'likes', overview: '新细节。', points: [{ title: '新细节', detail: '这是一条新证据支持的详细事实，描述了新的情况。', evidenceIds: ['pm5'] }] }], timeline: [],
    }) } }] }), { status: 200 })));
    const updated = await generateDeepPersonPortraitInWorkspace(ws(deep), { chatId, memberId }, config, { now: NOW + 1000 });
    const nextDeep = updated[0].analysis!.deep!;
    expect(nextDeep.personality).toEqual(previousPersonality);
    expect(nextDeep.generatedAt).toBe(NOW + 1000);
    expect(nextDeep.personality!.deepGeneratedAt).toBe(baseDeep.generatedAt);
    expect(firstPayload.deepSummary).toContain('温和');
  });
});
