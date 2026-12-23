import fs from 'node:fs';
import path from 'node:path';
import type {
  Chat,
  ChatDigest,
  MemoryFact,
  Message,
  MessageType,
  Platform,
  QAEntry,
  Task,
  Workspace,
} from '../shared/types';
import {
  fromDateKey,
  resolvePeriod,
  startOfDay,
  startOfYear,
  toDateKey,
} from '../shared/periods';
import { generateLocalChatDigest, emptyContext } from './engine/localChat';
import { generateLocalSummaryInWorkspace, messagesInPeriod, mergeTasksIntoWorkspace, tasksFromProgress } from './reporting';
import { retrieveMessages, localAnswer } from './engine/retrieval';

const SELF_ID = 'u_lin_zhixia';
const SELF_NAME = '林知夏';

interface Person {
  id: string;
  name: string;
}

const PEOPLE = {
  lin: { id: SELF_ID, name: SELF_NAME },
  zhou: { id: 'u_zhou_ran', name: '周然' },
  xu: { id: 'u_xu_yan', name: '许妍' },
  chen: { id: 'u_chen_yu', name: '陈屿' },
  gu: { id: 'u_gu_ning', name: '顾宁' },
  shen: { id: 'u_shen_yu', name: '沈予' },
  zhao: { id: 'u_zhao_fan', name: '赵梵' },
  wang: { id: 'u_wang_gong', name: '王工' },
  tang: { id: 'u_tang_ke', name: '唐可' },
  mom: { id: 'u_mom', name: '妈妈' },
} satisfies Record<string, Person>;

function makeChats(): Chat[] {
  return [
    {
      id: 'c_zhou',
      platform: 'wechat',
      name: '周然',
      kind: 'private',
      category: 'work',
      color: '#C78356',
      description: '产品经理 · 星云 2.0 需求与客户反馈',
      members: [SELF_NAME, '周然'],
      memberCount: 2,
    },
    {
      id: 'c_xu',
      platform: 'wechat',
      name: '许妍',
      kind: 'private',
      category: 'work',
      color: '#9A6B8C',
      description: '体验设计师 · 视觉与交互',
      members: [SELF_NAME, '许妍'],
      memberCount: 2,
    },
    {
      id: 'c_chen',
      platform: 'qq',
      name: '陈屿',
      kind: 'private',
      category: 'work',
      color: '#54739F',
      description: '研发负责人 · 发布与稳定性',
      members: [SELF_NAME, '陈屿'],
      memberCount: 2,
    },
    {
      id: 'c_gu',
      platform: 'wechat',
      name: '顾宁',
      kind: 'private',
      category: 'work',
      color: '#A55F70',
      description: '客户成功 · 栖木咨询试点',
      members: [SELF_NAME, '顾宁'],
      memberCount: 2,
    },
    {
      id: 'g_xingyun',
      platform: 'wechat',
      name: '星云 2.0 项目群',
      kind: 'group',
      category: 'work',
      color: '#237867',
      description: '8 人 · 发布作战室',
      members: ['林知夏', '周然', '许妍', '陈屿', '顾宁', '沈予', '赵梵', '王工'],
      memberCount: 8,
    },
    {
      id: 'g_design',
      platform: 'qq',
      name: '设计评审群',
      kind: 'group',
      category: 'work',
      color: '#C48A3E',
      description: '5 人 · 体验走查与设计评审',
      members: ['林知夏', '许妍', '沈予', '陈屿', '周然'],
      memberCount: 5,
    },
    {
      id: 'c_tang',
      platform: 'wechat',
      name: '唐可',
      kind: 'private',
      category: 'personal',
      color: '#B9785B',
      description: '大学室友 · 杭州',
      members: [SELF_NAME, '唐可'],
      memberCount: 2,
    },
    {
      id: 'c_mom',
      platform: 'wechat',
      name: '妈妈',
      kind: 'private',
      category: 'personal',
      color: '#7A8F58',
      description: '家人',
      members: [SELF_NAME, '妈妈'],
      memberCount: 2,
    },
  ];
}

function dayAnchor(now: number, offset: number): Date {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
}

function tsAt(now: number, offset: number, time: string): number {
  const d = dayAnchor(now, offset);
  const [h, m] = time.split(':').map(Number);
  d.setHours(h || 0, m || 0, 0, 0);
  return d.getTime();
}

function makeMessages(now: number): Message[] {
  const out: Message[] = [];
  let seq = 0;
  const add = (
    offset: number,
    time: string,
    chatId: string,
    person: Person,
    text: string,
    type: MessageType = 'text',
    extra: Partial<Message> = {},
  ): string | null => {
    const ts = tsAt(now, offset, time);
    if (offset === 0 && ts > now - 60_000) return null;
    seq += 1;
    const id = `m_seed_${seq.toString(36)}`;
    out.push({
      id,
      chatId,
      senderId: person.id,
      senderName: person.name,
      isSelf: person.id === SELF_ID,
      timestamp: ts,
      type,
      text,
      ...extra,
    });
    return id;
  };

  // ---------- Curated storyline: today ----------
  add(0, '08:12', 'c_zhou', PEOPLE.zhou, '早，栖木咨询昨晚的反馈我整理好了：权限分级、导出速度、移动端查看，是他们签约前最关心的三件事。');
  add(0, '08:18', 'c_zhou', PEOPLE.lin, '收到，我十点前给顾宁一个排序。权限分级可以进企业版首批，导出速度我今天拉陈屿确认。');
  add(0, '08:26', 'c_chen', PEOPLE.chen, '早，RC2 昨晚 11 点打好包了。同步队列的重复消费已经修掉，压测 1 万条消息通过。');
  add(0, '08:30', 'c_chen', PEOPLE.lin, '太好了，发布评审前能定下来就稳了。');
  add(0, '08:35', 'c_chen', PEOPLE.chen, '今天下午 3 点评审前，我把灰度回滚脚本和监控看板再过一遍。');
  add(0, '08:41', 'c_gu', PEOPLE.gu, '栖木的周老师刚补充：他们最关心旧数据迁移后权限边界会不会乱。我约了他下午 4 点做演示。');
  add(0, '08:46', 'c_gu', PEOPLE.lin, '可以，我下午 4 点一起参加。迁移校验清单我 2 点前发你。');
  add(0, '08:52', 'c_xu', PEOPLE.xu, '最终版发布海报定稿，设计文件已同步共享盘，下午评审直接用。', 'image', {
    text: '最终版发布海报定稿，评审时可以直接用。',
    mediaRef: 'demo/release-poster.png',
    mediaName: '星云2.0_发布海报_定稿.png',
    mediaMime: 'image/png',
  });
  add(0, '08:56', 'c_xu', PEOPLE.lin, '辛苦啦，视觉终于收口了。发布海报我很喜欢。');
  add(0, '09:05', 'g_xingyun', PEOPLE.chen, '同步：RC2 性能回归通过，P0 / P1 清零。现在只剩帮助中心的两处文案。');
  add(0, '09:06', 'g_xingyun', PEOPLE.zhou, '文案我 11 点前改完，评审材料我来收口。');
  add(0, '09:08', 'g_xingyun', PEOPLE.xu, '设计稿已定稿，评审时我讲空状态和引导流程。');
  add(0, '09:09', 'g_xingyun', PEOPLE.shen, '埋点看板 v2 已上线，新版漏斗能看到从注册到首次总结的转化。');
  add(0, '09:13', 'g_xingyun', PEOPLE.wang, '提醒一下：企业版 SSO 接口联调顺延两天，灰度前要重新确认，可能影响周四的发布窗口。');
  add(0, '09:16', 'g_xingyun', PEOPLE.chen, '收到，我今天下午先和对方确认新的联调时间，其余模块按原计划走。');
  add(0, '09:18', 'g_xingyun', PEOPLE.lin, '先不调整发布窗口。下午 3 点评审重点过 SSO 和灰度回滚，能拆开的依赖就拆开。');
  add(0, '09:21', 'g_xingyun', PEOPLE.zhou, '好，我把评审议程更新一下，3 点见。');
  add(0, '09:36', 'c_tang', PEOPLE.tang, '周六去径山古道吗？预报说晴，我开车，还带你上次说想吃的栗子糕。');
  add(0, '09:40', 'c_tang', PEOPLE.lin, '去！我周六上午有空，好久没爬山了。');
  add(0, '09:44', 'c_tang', PEOPLE.tang, '[语音] 周六九点出发，别赖床。', 'voice', {
    mediaRef: 'demo/voice-tangke.wav',
    mediaName: '唐可的语音_周六九点出发.wav',
    mediaMime: 'audio/wav',
    durationSec: 4.2,
  });
  add(0, '09:48', 'c_mom', PEOPLE.mom, '晚上回来吃饭吗？包了荠菜饺子，降温了多穿点。');
  add(0, '09:52', 'c_mom', PEOPLE.lin, '回！下班就回来。');
  add(0, '10:02', 'c_zhou', PEOPLE.zhou, '对了，发布后的用户访谈约在下周一、周二，先招 6 位种子用户。');
  add(0, '10:05', 'c_zhou', PEOPLE.lin, '好，访谈提纲用上次那版，补上企业版权限的问题。');
  add(0, '10:08', 'g_xingyun', PEOPLE.lin, '我 10:30 前把发布评审材料最终版发群里，大家有补充直接标注。');

  // ---------- Curated storyline: yesterday & this week ----------
  add(-1, '09:10', 'c_zhou', PEOPLE.zhou, '栖木咨询今天反馈：企业版权限分级是签单前必须解决的问题，最好这周给出方案。');
  add(-1, '09:42', 'c_chen', PEOPLE.chen, '同步队列的重复消费定位到了：重试时没做幂等。我今晚修掉，明早发 RC2。');
  add(-1, '10:00', 'g_xingyun', PEOPLE.zhou, '站会同步：RC1 回归还剩 3 个 P1，登录白屏、导出卡顿、权限文案。');
  add(-1, '10:02', 'g_xingyun', PEOPLE.chen, '登录白屏已修复，导出卡顿是大量图片一起加载，我加了分页。');
  add(-1, '10:04', 'g_xingyun', PEOPLE.xu, '权限文案我下午给新版本，会更直白。');
  add(-1, '10:05', 'g_xingyun', PEOPLE.shen, '昨天新增 28 位内测用户，首日总结完成率 74%。');
  add(-1, '14:21', 'c_xu', PEOPLE.xu, '发布海报初稿发你，今晚我再调一版字距。', 'image', {
    mediaRef: 'demo/release-poster.png',
    mediaName: '星云2.0_发布海报_初稿.png',
    mediaMime: 'image/png',
  });
  add(-1, '14:28', 'c_xu', PEOPLE.lin, '喜欢这个方向，字距松一点、主标题再大一号就更好。');
  add(-1, '16:05', 'c_gu', PEOPLE.gu, '栖木试点第一周：37 位成员，29 人完成首次总结，次留 68%。');
  add(-1, '20:12', 'c_tang', PEOPLE.tang, '最近忙不忙？冬至快到了，记得吃饺子。');
  add(-1, '20:25', 'c_mom', PEOPLE.mom, '明天晚上回来吃饺子吗？');
  add(-1, '20:30', 'c_mom', PEOPLE.lin, '回，忙完这周就好了。');
  add(-2, '09:30', 'g_xingyun', PEOPLE.zhou, '本周目标：12 月 23 日 RC2 发布评审，12 月 30 日灰度。');
  add(-2, '09:32', 'g_xingyun', PEOPLE.chen, 'RC2 只收录 P0 / P1，不再加新需求。');
  add(-2, '09:34', 'g_xingyun', PEOPLE.lin, '同意，需求冻结到发布评审结束。');
  add(-2, '09:36', 'g_xingyun', PEOPLE.xu, '设计侧我负责发布海报、空状态和引导流程，周二前交。');
  add(-2, '10:05', 'c_gu', PEOPLE.gu, '栖木咨询的试点范围确认：40 个席位，首批 20 人先开通。');
  add(-2, '10:12', 'c_zhou', PEOPLE.zhou, '合同流程已提交，预计周三前走完。');
  add(-3, '11:05', 'c_tang', PEOPLE.tang, '周日去吃火锅？新开的那家番茄锅。');
  add(-3, '11:12', 'c_tang', PEOPLE.lin, '好呀，叫上小陶一起。');
  add(-3, '19:20', 'c_mom', PEOPLE.mom, '今天视频吗？你爸想你了。');
  add(-3, '19:35', 'c_mom', PEOPLE.lin, '好，九点我打给你。');
  add(-4, '15:22', 'c_tang', PEOPLE.tang, '刚看完那部电影，结尾有点后劲。');
  add(-4, '15:30', 'c_tang', PEOPLE.lin, '留着，等我忙完这阵一起看。');
  add(-4, '18:05', 'c_mom', PEOPLE.lin, '妈，周末我去买点水果带回去。');
  add(-5, '15:20', 'g_xingyun', PEOPLE.chen, 'RC1 回归回来 4 个 P1：登录白屏、导出大量图片卡顿、权限提示文案、同步队列重复消费。');
  add(-5, '15:24', 'g_xingyun', PEOPLE.lin, '按影响排序：白屏、重复消费、导出卡顿、文案。周一前把阻塞项清掉。');
  add(-5, '15:27', 'g_xingyun', PEOPLE.xu, '空状态插画我周末加班改完，周一给终稿。');
  add(-5, '15:29', 'g_xingyun', PEOPLE.lin, '辛苦，别熬太晚。');
  add(-5, '17:10', 'c_gu', PEOPLE.gu, '栖木咨询第二周数据：活跃成员从 19 涨到 31，首次总结完成率 81%。');
  add(-6, '14:00', 'g_design', PEOPLE.xu, '设计走查只剩引导页 2 个问题：跳过按钮位置、空状态说明太长。');
  add(-6, '14:06', 'g_design', PEOPLE.shen, '埋点方案同步：新手引导每一步都要有曝光和点击，周五前接入。');
  add(-6, '14:12', 'g_design', PEOPLE.lin, '跳过按钮放到右上，空状态文案收短；没问题的话今天就定稿。');
  add(-6, '14:18', 'g_design', PEOPLE.xu, '好，我改完发最终稿。');
  add(-7, '10:20', 'c_chen', PEOPLE.chen, '企业版 SSO 联调通过了，OIDC 登录和租户级权限都验过。');
  add(-7, '10:24', 'c_chen', PEOPLE.lin, '太好了，我同步给栖木。');
  add(-7, '11:02', 'g_xingyun', PEOPLE.zhou, '发布检查清单更新到最新，大家看下自己负责的事项。', 'file', {
    mediaRef: 'demo/星云2.0_发布检查清单.xlsx',
    mediaName: '星云2.0_发布检查清单.xlsx',
    mediaMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  add(-8, '16:40', 'g_xingyun', PEOPLE.chen, '本地优先架构图更新了，方便给客户解释数据边界。', 'image', {
    mediaRef: 'demo/architecture.png',
    mediaName: '星云2.0_本地优先架构.png',
    mediaMime: 'image/png',
  });
  add(-8, '16:46', 'g_xingyun', PEOPLE.zhou, '收到，客户演示时用这张图讲本地归档。');
  add(-10, '10:30', 'c_xu', PEOPLE.lin, '周末好好休息，周一见。');
  add(-10, '10:31', 'c_xu', PEOPLE.xu, '好，周一把终稿带给你。');
  add(-12, '11:05', 'c_zhou', PEOPLE.zhou, '《2026 企业协作体验趋势》：72% 的团队希望聊天记录可以本地归档，和我们的方向一致。', 'link', {
    url: 'https://example.com/trends/2026-collaboration',
    mediaName: '2026 企业协作体验趋势.pdf',
  });
  add(-12, '11:08', 'c_zhou', PEOPLE.lin, '这个数据很适合放在发布稿里，先收藏。');
  add(-13, '16:00', 'g_xingyun', PEOPLE.lin, '周会结论：12 月 23 日发布评审，12 月 30 日灰度，1 月 5 日启动第二批种子客户招募。');
  add(-13, '16:04', 'g_xingyun', PEOPLE.zhou, '收到，我按这个时间更新排期表。');
  add(-13, '16:07', 'g_xingyun', PEOPLE.chen, '研发这边倒排到本周五，先完成 RC1 回归。');
  add(-15, '10:20', 'g_xingyun', PEOPLE.chen, '发布排期 v2 发群里，12 月 23 日评审，12 月 30 日灰度。', 'image', {
    mediaRef: 'demo/release-schedule.png',
    mediaName: '星云2.0_发布排期_v2.png',
    mediaMime: 'image/png',
  });
  add(-15, '10:23', 'g_xingyun', PEOPLE.lin, '这一版清晰，就按这个执行。');

  // ---------- Curated story milestones earlier in the year ----------
  add(-27, '16:10', 'g_xingyun', PEOPLE.zhou, '周会结论：12 月 23 日发布候选版，12 月 30 日灰度，1 月 5 日启动第二批种子客户招募。');
  add(-27, '16:14', 'g_xingyun', PEOPLE.lin, '时间点定了，接下来每一个依赖都按这个倒排。');
  add(-22, '09:40', 'c_gu', PEOPLE.gu, '栖木咨询进入试点，40 个席位，首批先开通 20 人。');
  add(-19, '15:10', 'c_zhou', PEOPLE.zhou, '栖木咨询的合同走到法务了，预计周五前走完。');
  add(-35, '11:20', 'g_xingyun', PEOPLE.shen, '公测一个月：累计用户 512，周留存 46%，高活跃用户每天查看 2.3 次简报。');
  add(-35, '11:24', 'g_xingyun', PEOPLE.lin, '留存比上周好，接下来重点看企业版能不能把价值感拉高。');
  add(-43, '14:30', 'g_xingyun', PEOPLE.chen, '企业版 SSO 方案评审通过，采用 OIDC + 租户级权限。');
  add(-43, '14:34', 'g_xingyun', PEOPLE.zhou, '我同步给栖木，他们会安排 IT 侧一起参与联调。');
  add(-50, '10:12', 'c_zhou', PEOPLE.zhou, '定价方案定了：个人版免费，团队版 49 元/人/月，企业版按年报价。');
  add(-50, '10:18', 'c_zhou', PEOPLE.lin, 'OK，先按这个版本做客户报价单。');
  add(-56, '15:00', 'g_xingyun', PEOPLE.shen, '新版漏斗看板开发中，预计下周三上线。');
  add(-66, '11:40', 'c_xu', PEOPLE.xu, '新版设计系统 v2 组件库发布，空状态和引导流程进入走查。');
  add(-69, '09:50', 'g_xingyun', PEOPLE.lin, '节后第一次周会：先把留存拆开看，再确定商业化版本的功能范围。');
  add(-76, '17:05', 'c_zhou', PEOPLE.zhou, '[语音] 国庆后我们复盘一下公测数据，节后第一天开个会。', 'voice', {
    mediaRef: 'demo/voice-zhou.wav',
    mediaName: '周然的语音_节后复盘.wav',
    mediaMime: 'audio/wav',
    durationSec: 3.8,
  });
  add(-83, '10:02', 'c_tang', PEOPLE.tang, '国庆回杭州吗？');
  add(-83, '10:08', 'c_tang', PEOPLE.lin, '回的，3 号到。');
  add(-84, '16:10', 'c_zhou', PEOPLE.zhou, '公测两周：312 位用户，周留存 41%，AI 摘要使用率 63%。');
  add(-95, '11:15', 'g_xingyun', PEOPLE.chen, '搜索速度优化完成，平均查询从 1.8 秒降到 280 毫秒。');
  add(-104, '14:50', 'g_xingyun', PEOPLE.lin, '决定把「每条结论可追溯」作为 P0，每个要点都要带原文证据。');
  add(-104, '14:54', 'g_xingyun', PEOPLE.chen, '收到，我把证据跳转放到这一版里。');
  add(-110, '10:20', 'g_xingyun', PEOPLE.shen, '内测第一轮反馈：性能没问题，搜索速度再快一点，摘要要能点回原文。');
  add(-129, '09:30', 'c_tang', PEOPLE.tang, '周末去西溪湿地走走？');
  add(-129, '09:35', 'c_tang', PEOPLE.lin, '走，顺便吃那家面。');
  add(-133, '15:00', 'g_xingyun', PEOPLE.chen, '内测版打通微信和 QQ 导入，单次可处理 1 万条消息。');
  add(-148, '16:20', 'g_xingyun', PEOPLE.shen, '内测名单招满了 60 人，下周开始灰度。');
  add(-158, '11:00', 'c_xu', PEOPLE.xu, '把 7 月访谈纪要发你，三个发现都在里面。', 'file', {
    mediaRef: 'demo/用户访谈纪要_0718.docx',
    mediaName: '用户访谈纪要_0718.docx',
    mediaMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
  add(-158, '11:05', 'c_xu', PEOPLE.lin, '收到，我下午转成需求语言。');
  add(-164, '17:30', 'c_zhou', PEOPLE.zhou, '用户访谈完成 18 位，最重要的结论：用户最怕聊天记录丢，其次才是总结不准。');
  add(-164, '17:36', 'c_zhou', PEOPLE.lin, '那我们的第一价值就是本地归档，其次才是 AI 总结。');
  add(-166, '14:10', 'c_xu', PEOPLE.xu, '第一版视觉稿更新了，颜色不再走冷紫，换成纸张感的暖底和墨绿。');
  add(-180, '15:40', 'g_design', PEOPLE.lin, '原型评审通过，下周进入视觉探索。');
  add(-191, '11:20', 'c_zhou', PEOPLE.zhou, '用户访谈完成 18 位，访谈纪要我来整理。');
  add(-205, '10:10', 'c_chen', PEOPLE.chen, '技术选型定了：本地优先，SQLite + FTS5，不依赖云端也能检索。');
  add(-205, '10:14', 'g_xingyun', PEOPLE.chen, '技术选型定了：本地优先，SQLite + FTS5，不依赖云端也能检索。');
  add(-220, '14:30', 'g_design', PEOPLE.xu, '首页信息架构定了：简报优先、时间线其次，搜索和洞察放第二层。');
  add(-229, '10:20', 'c_chen', PEOPLE.chen, '本地方案的数据目录我会放到用户目录下，便于备份。');
  add(-245, '09:45', 'g_xingyun', PEOPLE.zhou, '星云 2.0 正式立项，目标一句话：帮用户每天 3 分钟看完重要消息。');
  add(-245, '09:48', 'g_xingyun', PEOPLE.lin, '终于立项了，接下来把访谈和原型跑起来。');
  add(-257, '16:20', 'c_zhou', PEOPLE.zhou, '竞品调研完成：大部分工具重分析，真正做本地归档和逐会话上下文的很少。');
  add(-270, '11:30', 'g_design', PEOPLE.xu, '初版信息架构画了三套，我倾向「今日简报 + 时间线 + 洞察」这个方向。');
  add(-280, '15:30', 'c_zhou', PEOPLE.zhou, '需求池收敛到 12 个 P0，PRD v0.5 发你邮箱了。');
  add(-295, '10:20', 'c_zhou', PEOPLE.zhou, '访谈提纲改好了，这周先约 6 位高频 IM 用户，重点问他们最怕丢什么。');
  add(-306, '14:00', 'c_zhou', PEOPLE.lin, '访谈提纲收到，我补上群聊和跨平台两个场景。');
  add(-320, '10:00', 'g_xingyun', PEOPLE.zhou, '新年目标：把聊天的价值沉淀下来。先把用户访谈做扎实。');
  add(-320, '10:05', 'g_xingyun', PEOPLE.lin, '好，从这周开始，每周至少访谈 2 位用户。');

  // ---------- Sticker / location examples ----------
  add(-7, '10:30', 'c_xu', PEOPLE.xu, '辛苦啦，下午评审见！', 'sticker', {
    mediaRef: 'demo/sticker-thanks.png',
    mediaName: '辛苦啦.png',
    mediaMime: 'image/png',
  });
  add(-2, '10:20', 'c_tang', PEOPLE.tang, '周六爬山定位：径山古道入口', 'location', {
    text: '径山古道入口 · 杭州市余杭区',
  });
  add(-8, '16:42', 'c_zhou', PEOPLE.zhou, '评审地点改到 3 楼梧桐会议室，别走错。');

  // ---------- Deterministic background rhythm ----------
  const yearStart = startOfYear(now);
  const start = Math.max(yearStart, startOfDay(now) - 354 * 86400000);
  const bank: Record<'foundation' | 'beta' | 'growth' | 'launch', Record<string, string[]>> = {
    foundation: {
      g_xingyun: [
        '周会同步：本周继续访谈用户，目标是再完成 6 位。',
        'PRD v0.5 的评论我都标在文档里了，大家抽空看一下。',
        '原型第二稿已经上传，重点看首页的信息层级。',
        '技术预研这周开始，先验证本地数据库和全文检索。',
        '用户访谈反馈：最怕换手机后聊天记录丢失。',
        '需求评审定在周五下午，评审前把优先级再对一遍。',
        '调研显示，工作沟通横跨微信和 QQ，群聊里的承诺最容易漏。',
        '星云 2.0 的北极星指标先定为「每周完成总结的用户数」。',
      ],
      c_zhou: [
        '访谈提纲我更新到 v0.3 了，你看下还有没有要补的问题。',
        '需求池收敛到 12 个 P0，其余都放进了后续版本。',
        '竞品调研完成，差异点整理成一页发你。',
        'PRD 里关于本地归档的边界，我们再确认下。',
        '周会结论我发文档了，重点是先完成 20 位用户访谈。',
        '种子用户群里有人问什么时候能用，我先把期待管理好。',
      ],
      c_xu: [
        '初版信息架构画了三套，我倾向简报 + 时间线 + 洞察。',
        '视觉探索我先试了暖底墨绿，跟常见工具区分开。',
        '图标库整理好了，统一用 1.8 描边。',
        '空状态文案不能太长，我会控制在两行以内。',
        '原型评审的修改我都记下了，明天给第二版。',
        '设计规范初稿更新了，按钮、列表和卡片都统一了圆角。',
      ],
      c_chen: [
        '技术预研开始，先验证本地数据库和全文检索。',
        '导入解析先支持 TXT / JSON / CSV，后面再补 HTML。',
        '本地方案的数据目录我会放到用户目录下，便于备份。',
        '检索 benchmark 跑完了，1 万条消息基本能在 300 毫秒内。',
        '本地存储会做自动备份，不让用户担心记录丢。',
      ],
      g_design: [
        '视觉探索我选了暖纸色和墨绿，大家看下方向。',
        '组件命名规范更新到文档了，按功能而不是颜色来命名。',
        '这次设计评审只看首页和总结页，其他页面下次过。',
        '图标风格统一成 1.8 描边，避免太重的视觉。',
      ],
    },
    beta: {
      g_xingyun: [
        '内测群今天新增 12 位用户，反馈入口我置顶了。',
        '第一轮内测反馈：摘要命中率不错，搜索还可以更快。',
        '同步一下，可追溯证据已上线，每条要点都能点回原文。',
        '这周关闭了 18 个问题，还剩 3 个 P1。',
        '公测数据出来了：312 位用户，周留存 41%。',
        '性能优化完成，搜索平均耗时降到 280 毫秒。',
        '这周重点看留存，别急着加新功能。',
        '公测反馈：早上的每日简报是最受喜欢的功能。',
      ],
      c_zhou: [
        '内测招募文案写好了，帮我看看是否太像广告。',
        '第一轮反馈里，用户最在意搜索速度和能否点回原文。',
        '公测前把帮助文档补齐，我列了 8 个常见问题。',
        '用户访谈第 18 位刚结束，本地归档的诉求特别强。',
        '节后复盘时间定了，10 月 8 日上午 10 点。',
        '种子用户建议我们加一个周报，方便周一直接发给团队。',
      ],
      c_xu: [
        '新版组件库 v2 已发布，颜色和圆角都更新了。',
        '空状态和引导流程进入走查，还剩 2 个交互细节。',
        '发布海报初稿晚上发你，想试试纸张质感。',
        '引导页每一步的插画我补完了，整体更轻一点。',
        '走查问题我建了清单，按优先级排好了。',
        '日报的版式调了一版，阅读节奏更舒服。',
      ],
      c_chen: [
        '内测版打通了微信和 QQ 导入，单次可处理 1 万条消息。',
        '搜索速度优化完成，平均查询从 1.8 秒降到 280 毫秒。',
        '可追溯证据已上线，每条要点都能点回原文。',
        '今天修了 2 个 P1：图片加载失败、导入重复计数。',
        '摘要模型接口加了超时重试，防止偶尔的失败卡住队列。',
        '增量总结的游标存储已完成，不会重复处理旧消息。',
      ],
      g_design: [
        '设计走查第一轮：引导页跳过按钮位置不统一。',
        '空状态文案收短后好很多，我按这个改。',
        '发布海报需要预留安全区，群里发了尺寸规范。',
        '新版组件库已经同步给研发。',
      ],
    },
    growth: {
      g_xingyun: [
        '公测第二周：累计 420 位用户，周留存提升到 46%。',
        '企业版需求调研中，客户最关心权限分级和审计日志。',
        '新版漏斗看板开发中，预计下周上线。',
        '定价方案已定，团队版 49 元/人/月。',
        '客户成功同步：栖木咨询下周开始试点。',
        '发布前最后阶段，只看 P0/P1，不加新需求。',
        '本周复盘结论：用户最愿意为「总结后可追溯」付费。',
        '企业版试点名额还剩 6 个，优先给活跃的团队用户。',
      ],
      c_zhou: [
        '企业版首批客户名单我梳理好了，栖木咨询排第一。',
        '栖木合同已经提交法务，预计周五前走完。',
        '发布节奏不变：12 月 23 日评审，12 月 30 日灰度。',
        '发布后的用户访谈先招 6 位种子用户，安排在周一周二。',
        '周会结论我发了，大家按这三个时间点倒排。',
        '栖木的 IT 想提前看权限模型，我约了周三。',
      ],
      c_xu: [
        '空状态插画终稿明早给你，今晚再顺一下细节。',
        '发布海报方向定了：墨绿底配星光，和产品主题一致。',
        '设计走查只剩引导页 2 个问题，我今天改完。',
        '组件库文档更新了，按钮和输入框规范都补全了。',
        '我在做企业版控制台的设计，重点把权限层级讲清楚。',
        '发布海报我做了两版排版，周然说第一版更稳。',
      ],
      c_chen: [
        '企业版 SSO 方案评审通过，采用 OIDC + 租户级权限。',
        'SSO 联调已排期，周五前完成第一轮。',
        'RC1 回归回来 4 个 P1：登录白屏、导出卡顿、权限文案、同步队列重复消费。',
        '发布检查清单更新了，我在跟进回滚脚本和监控看板。',
        '本地归档的 ZIP 导出速度优化了 30%，大附件改成流式写入。',
        '压测跑完了，1 万条消息导入和总结均无超时。',
      ],
      c_gu: [
        '栖木客户最关心权限分级和旧数据迁移，我先收集问题清单。',
        '试点前培训安排在下周一上午，我来准备演示环境。',
        '栖木那边问能不能先试用 40 个席位，我再确认下合同进度。',
        '企业版试用反馈不错，已经有 3 家客户在问报价。',
      ],
    },
    launch: {
      g_xingyun: [
        '发布倒计时：本周目标 RC2 评审通过、灰度准备就绪。',
        '需求冻结到评审结束，只处理 P0 / P1。',
        '帮助中心文档今天收口，评审材料 11 点前完成。',
        '栖木试点反馈：导出速度和权限分级最重要。',
        '发布评审今天 15:00，地点 3 楼梧桐会议室。',
        '灰度名单先选 30 位种子用户，回滚预案已准备好。',
        '运营物料今天定稿，明天发发布预告。',
      ],
      c_zhou: [
        '发布评审议程我更新了，先过阻塞项再讲发布节奏。',
        '帮助中心两处文案我 11 点前改完。',
        '周三前把栖木的迁移校验清单收口，有问题直接群里说。',
        '发布稿里想引用那张趋势报告的数据，作者那边已经同意。',
        '客户访谈安排在下周一和周二，每天三位。',
      ],
      c_xu: [
        '最终版发布海报定稿，设计文件已同步共享盘。',
        '设计评审通过，就按这个版本走，不再改大方向。',
        '发布海报最终版我导出了 3 个尺寸，群里可以直接用。',
        '走查顺利结束，没有新增问题。下午评审我可以讲引导流程。',
        '发布海报文案再核对一下，主语用「每天的对话」。',
      ],
      c_chen: [
        '下午 3 点评审前，我把灰度回滚脚本和监控看板再过一遍。',
        'SSO 接口联调顺延两天，我先和对方确认新的时间，其他模块照原计划。',
        'RC2 只收录 P0 / P1，不再加新需求。',
        '今晚做最后一轮回归，明早给结论。',
        '灰度回滚脚本已准备好，监控看板新增了错误率和队列积压。',
        '同步队列已经加幂等保护，重复消费不会再有。',
      ],
      c_gu: [
        '栖木的周老师想约一次演示，重点看权限边界和旧数据迁移。',
        '栖木反馈里提到导出速度稍慢，我约了他们下午 4 点再演示一次。',
        '试点周报我发文档了，本周活跃成员 31 人。',
        '栖木那边说演示效果不错，愿意参加灰度。',
      ],
    },
  };

  const personalBank = {
    tang: [
      '最近忙不忙？冬至快到了，记得吃饺子。',
      '周六去径山古道吗？天气预报说晴。',
      '我新发现一家面馆，周末去试试？',
      '最近项目是不是快上线了，别老熬夜。',
      '我妈寄了橘子，给你留一箱。',
      '周日有空吗，去西湖边走走？',
      '上次说的那部电影上映了，要不要去看？',
      '今天降温，出门多穿点。',
      '我今天下班早，去买了你爱吃的栗子糕。',
      '周末我开车，九点出发怎么样？',
      '刚下班，今天累不累？',
      '别忘了周日中午一起吃饭。',
    ],
    mom: [
      '今天晚上回来吃饭吗？',
      '降温了，多穿点，别只要风度。',
      '你爸把阳台的花搬进来了，说怕冻着。',
      '周末回来吗？我买了好多菜。',
      '工作再忙也要按时吃饭。',
      '今天包了饺子，给你留了一碗。',
      '最近睡得好吗？别总是熬夜。',
      '我给你寄了点橘子，记得取快递。',
      '冬至记得吃饺子，热乎一点。',
      '刚才看天气预报，杭州要下雨，记得带伞。',
    ],
  };

  // Seeded PRNG so the demo is stable for the same anchor day.
  let seed = 0x5eed1234;
  const rng = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(arr: T[]): T => arr[Math.floor(rng() * arr.length)];
  const weightPick = (weights: [string, number][]): string => {
    const total = weights.reduce((s, w) => s + w[1], 0);
    let r = rng() * total;
    for (const [key, w] of weights) {
      r -= w;
      if (r <= 0) return key;
    }
    return weights[0][0];
  };
  const groupMember = (chatId: string): Person => {
    if (chatId === 'g_xingyun') {
      const candidates = [PEOPLE.zhou, PEOPLE.xu, PEOPLE.chen, PEOPLE.gu, PEOPLE.shen, PEOPLE.zhao, PEOPLE.wang];
      return pick(candidates);
    }
    if (chatId === 'g_design') return pick([PEOPLE.xu, PEOPLE.shen, PEOPLE.chen, PEOPLE.zhou]);
    return PEOPLE.lin;
  };

  const todayStart = startOfDay(now);
  for (let ts = start; ts < todayStart; ts += 86400000) {
    const date = new Date(ts);
    date.setHours(0, 0, 0, 0);
    const offset = Math.round((date.getTime() - todayStart) / 86400000);
    if (offset >= 0) continue;
    const stage: keyof typeof bank = offset > -45 ? 'launch' : offset > -135 ? 'growth' : offset > -240 ? 'beta' : 'foundation';
    const weekday = date.getDay();
    const isWeekend = weekday === 0 || weekday === 6;
    const recent = offset >= -30;
    const count = isWeekend
      ? (rng() < (recent ? 0.7 : 0.4) ? 1 + Math.floor(rng() * 2) : 0)
      : (recent ? 2 + Math.floor(rng() * 2) : (rng() < 0.8 ? 1 + Math.floor(rng() * 2) : 0));
    if (count === 0) continue;
    const times = recent ? ['09:24', '11:08', '14:36', '16:12', '18:40'] : ['09:30', '11:20', '15:10', '17:30'];
    for (let i = 0; i < count; i += 1) {
      if (isWeekend) {
        const chatId = rng() < 0.72 ? 'c_tang' : 'c_mom';
        const other = chatId === 'c_tang' ? PEOPLE.tang : PEOPLE.mom;
        const speaker = i % 2 === 0 ? other : PEOPLE.lin;
        const text = speaker.id === SELF_ID
          ? pick(chatId === 'c_tang'
            ? ['好呀，周六见。', '最近在忙发布，周末好好放松一下。', '收到，路上注意安全。', '哈哈，还是你懂我。', '好，我请客。']
            : ['好，我晚上回去。', '知道啦，你也注意身体。', '周末回，想吃你做的红烧肉。', '刚忙完，明天给你打电话。', '好，我下班就回。'])
          : pick(chatId === 'c_tang' ? personalBank.tang : personalBank.mom);
        add(offset, times[i % times.length], chatId, speaker, text);
      } else {
        const chatId = weightPick([
          ['g_xingyun', 36], ['c_zhou', 22], ['c_chen', 22], ['c_xu', 15], ['g_design', 10], ['c_gu', offset > -135 ? 8 : 2],
        ]);
        const isGroup = chatId.startsWith('g_');
        let speaker: Person;
        if (chatId === 'c_zhou') speaker = rng() < 0.36 ? PEOPLE.lin : PEOPLE.zhou;
        else if (chatId === 'c_xu') speaker = rng() < 0.36 ? PEOPLE.lin : PEOPLE.xu;
        else if (chatId === 'c_chen') speaker = rng() < 0.36 ? PEOPLE.lin : PEOPLE.chen;
        else if (chatId === 'c_gu') speaker = rng() < 0.4 ? PEOPLE.lin : PEOPLE.gu;
        else speaker = rng() < 0.28 ? PEOPLE.lin : groupMember(chatId);
        const texts = bank[stage][chatId] || bank[stage].g_xingyun;
        let text = pick(texts);
        if (speaker.id === SELF_ID) {
          const replies = ['收到，我下午看一下。', '好，我来跟进。', '这个方向可以，先按这个推进。', '明白，有变化及时在群里同步。', '辛苦了，注意别熬夜。', '同意，先把关键依赖确认下来。'];
          if (rng() < 0.5) text = pick(replies);
        }
        add(offset, times[i % times.length], chatId, speaker, text);
      }
    }
  }

  return out.sort((a, b) => a.timestamp - b.timestamp);
}

function applyDemoPolish(ws: Workspace, now: number): void {
  const day = resolvePeriod('day', { anchorDate: toDateKey(now) });
  const week = resolvePeriod('week', { anchorDate: toDateKey(now) });
  const month = resolvePeriod('month', { anchorDate: toDateKey(now) });
  const year = resolvePeriod('year', { anchorDate: toDateKey(now) });
  const find = (key: string) => ws.reports.find((r) => r.periodKey === key && r.scopeKey === 'all' && r.engine === 'local');
  const msgIn = (period: { start: number; end: number }, needle: string) =>
    ws.messages.find((m) => m.timestamp >= period.start && m.timestamp < period.end && m.text.includes(needle));
  type PSpec = [title: string, detail: string, status: Task['status'], owner: string, dueLabel: string, project: string, needles: string[], isNew?: boolean];
  type KSpec = [title: string, detail: string, category: string, importance: 'high' | 'medium' | 'low', needles: string[], isNew?: boolean];
  const setProgress = (report: any, period: { start: number; end: number }, specs: PSpec[]) => {
    report.progress = specs.map(([title, detail, status, owner, dueLabel, project, needles, isNew], i) => {
      const ids = needles.map((n) => msgIn(period, n)?.id).filter(Boolean) as string[];
      return { id: `p_demo_${report.periodType}_${i}`, title, detail, status, owner, dueLabel: dueLabel || undefined, project, evidenceIds: ids, isNew: !!isNew };
    }).filter((p: any) => p.evidenceIds.length > 0);
  };
  const setPoints = (report: any, period: { start: number; end: number }, specs: KSpec[]) => {
    report.keyPoints = specs.map(([title, detail, category, importance, needles, isNew], i) => {
      const ids = needles.map((n) => msgIn(period, n)?.id).filter(Boolean) as string[];
      return { id: `k_demo_${report.periodType}_${i}`, title, detail, category, importance, isNew: !!isNew, evidenceIds: ids };
    }).filter((k: any) => k.evidenceIds.length > 0);
  };
  const setHighlights = (report: any, needles: string[], tags: string[], titles: string[]) => {
    report.highlights = needles.map((needle, i) => {
      const m = msgIn({ start: report.start, end: report.end }, needle);
      return m ? { title: titles[i] || '片段', tag: tags[i] || '高光', text: m.text.length > 110 ? `${m.text.slice(0, 109)}…` : m.text, messageId: m.id, senderName: m.senderName, timestamp: m.timestamp } : null;
    }).filter(Boolean);
  };
  const refreshSources = (report: any) => {
    report.sourceMessageIds = [...new Set([
      ...report.progress.flatMap((p: any) => p.evidenceIds),
      ...report.keyPoints.flatMap((k: any) => k.evidenceIds),
      ...report.highlights.map((h: any) => h.messageId),
    ])];
  };

  const d = find(day.key);
  if (d) {
    d.title = `${new Date(day.start).getMonth() + 1}月${new Date(day.start).getDate()}日 · 今日简报`;
    d.headline = '今天的讨论集中在发布评审，栖木咨询提出了三项签约前的要求。';
    d.overview = '今天团队主要在准备星云 2.0 的发布评审。RC2 的性能回归已经通过，P0 和 P1 问题都已清零，设计稿和发布海报也已定稿，埋点看板 v2 上线了。企业版 SSO 的接口联调往后推了两天，可能影响周四的灰度。栖木咨询则更关心权限分级、导出速度和移动端查看。';
    d.keyTakeaway = '建议先确认 SSO 联调的新时间，再按计划推进下午 3 点的发布评审。';
    setProgress(d, day, [
      ['确认 SSO 新的联调时间', '企业版 SSO 接口联调顺延两天，灰度前需重新确认；先和对方对齐时间，其他模块按原计划推进。', 'blocked', '陈屿', '明天', '版本发布', ['企业版 SSO 接口联调顺延两天'], true],
      ['走查灰度回滚脚本与监控看板', '评审前再过一遍灰度回滚脚本和监控看板。', 'doing', '陈屿', '今天 15:00', '版本发布', ['我把灰度回滚脚本']],
      ['改完帮助中心文案，整理评审材料', '帮助中心还剩两处文案需要修改，周然要在 11 点前改完，并整理好发布评审材料。', 'doing', '周然', '今天 11:00', '版本发布', ['文案我 11 点前改完']],
      ['发送栖木咨询迁移校验清单', '下午 4 点演示前，林知夏要在 2 点前把迁移校验清单发给顾宁。', 'doing', '林知夏', '今天 14:00', '客户成功', ['迁移校验清单我 2 点前发你']],
      ['评估栖木三项签约前诉求', '权限分级、导出速度、移动端查看是栖木签约前最关心的三件事，十点前给出排序。', 'todo', '林知夏', '今天 10:00', '客户成功', ['我十点前给顾宁一个排序'], true],
      ['RC2 打包与性能回归', 'RC2 已打包，同步队列重复消费已修复；性能回归通过，P0 / P1 清零。', 'done', '陈屿', '', '版本发布', ['RC2 性能回归通过', 'RC2 昨晚 11 点打好包了']],
      ['空状态插画与发布海报定稿', '最终版空状态插画、发布海报和引导流程已定稿，设计文件已同步。', 'done', '许妍', '', '体验设计', ['最终版发布海报定稿']],
      ['埋点看板 v2 上线', '新版漏斗可以看到从注册到首次总结的转化。', 'done', '沈予', '', '数据复盘', ['埋点看板 v2 已上线']],
    ]);
    setPoints(d, day, [
      ['栖木把三项需求列为签约前重点', '权限分级、导出速度和移动端查看，是栖木咨询签约前最关心的三件事。', '反馈', 'high', ['栖木咨询昨晚的反馈我整理好了'], true],
      ['RC2 打包完成，性能回归通过', 'RC2 昨晚打包，同步队列重复消费的问题已经修好；性能回归通过，P0 和 P1 问题清零。', '进展', 'high', ['RC2 性能回归通过']],
      ['企业版 SSO 接口联调顺延两天', '接口联调往后推了两天，灰度前需要重新确认时间，可能会影响周四的发布窗口。', '风险', 'high', ['企业版 SSO 接口联调顺延两天'], true],
      ['不调整发布窗口，评审聚焦 SSO 与灰度回滚', '下午 3 点的发布评审会重点讨论 SSO 和灰度回滚，能分开处理的依赖就分开处理。', '决策', 'high', ['先不调整发布窗口']],
      ['空状态、发布海报与引导流程定稿', '空状态插画、发布海报和引导流程的最终版已经定稿，设计文件也已同步到共享盘。', '设计', 'medium', ['最终版发布海报定稿']],
    ]);
    d.newContent = [
      '栖木咨询提出三项签约前需求：权限分级、导出速度和移动端查看',
      '埋点看板 v2 上线，可以查看从注册到首次总结的转化情况',
      '企业版 SSO 接口联调顺延两天，灰度时间需要重新确认',
    ];
    d.risks = ['企业版 SSO 接口联调顺延两天，可能影响周四的发布窗口'];
    setHighlights(d, ['最终版发布海报定稿', '先不调整发布窗口', '辛苦啦，视觉终于收口了'], ['完成的工作', '重要决定', '温暖的话'], ['最终版海报定稿', '先不改发布窗口', '设计工作收尾']);
    refreshSources(d);
  }
  const w = find(week.key);
  if (w) {
    w.headline = '本周设计和测试基本就绪，企业版 SSO 联调时间还需要确认。';
    w.overview = '本周修好了登录白屏、导出卡顿等 P1 问题，RC2 完成回归，P0 和 P1 问题清零。设计走查结束，空状态插画、发布海报和引导流程都已定稿。栖木咨询开始试用的第一周，37 位成员中有 29 人完成了第一次总结，第二天还会继续使用的比例是 68%，他们最关心的还是权限边界和旧数据迁移。';
    w.keyTakeaway = '建议先确认 SSO 联调时间，再按计划准备发布评审。';
    setProgress(w, week, [
      ['确认 SSO 新的联调时间', '接口联调顺延两天，灰度前要重新确认；陈屿先和对方对齐时间，其他模块按原计划走。', 'blocked', '陈屿', '明天', '版本发布', ['企业版 SSO 接口联调顺延两天'], true],
      ['准备发布评审，整理评审材料', '评审议程已经更新，周然负责整理发布评审材料，下午 3 点讨论 RC2、SSO 联调和灰度回滚。', 'doing', '周然', '今天 15:00', '版本发布', ['评审材料我来收口']],
      ['发布后用户访谈：招募 6 位种子用户', '访谈安排在下周一、周二，提纲补上企业版权限问题。', 'todo', '周然', '下周一', '客户成功', ['发布后的用户访谈约在下周一、周二']],
      ['RC1 回归问题修复', '登录白屏、导出卡顿等 P1 已处理；RC2 性能回归通过，P0 / P1 清零。', 'done', '陈屿', '', '版本发布', ['登录白屏已修复', 'RC2 性能回归通过']],
      ['设计走查与发布物料定稿', '空状态插画、发布海报与引导流程定稿，设计评审通过。', 'done', '许妍', '', '体验设计', ['最终版发布海报定稿']],
      ['企业版 SSO 首轮联调', 'OIDC 登录和租户级权限已验收通过。', 'done', '陈屿', '', '版本发布', ['企业版 SSO 联调通过了']],
      ['栖木试点首周复盘', '37 位成员中有 29 人完成了第一次总结，第二天还会继续使用的比例是 68%。', 'done', '顾宁', '', '客户成功', ['栖木试点第一周：37 位成员']],
    ]);
    setPoints(w, week, [
      ['RC2 性能回归通过，P0 和 P1 问题清零', 'RC2 已经打包，设计稿也已定稿，只剩帮助中心的两处文案。', '进展', 'high', ['RC2 性能回归通过']],
      ['企业版 SSO 联调顺延两天', '接口联调往后推了两天，灰度前需要重新确认时间，可能影响周四的发布窗口。', '风险', 'high', ['企业版 SSO 接口联调顺延两天'], true],
      ['栖木咨询开始试用，第二天继续使用的比例是 68%', '37 位成员中已有 29 人完成了第一次总结，客户最关心旧数据迁移后的权限边界。', '反馈', 'high', ['栖木试点第一周：37 位成员']],
      ['空状态、海报与引导流程定稿', '设计走查结束，最终版设计文件已经同步到共享盘。', '设计', 'medium', ['最终版发布海报定稿']],
      ['发布节奏确定：12 月 23 日、12 月 30 日和 1 月 5 日', '本周的目标是准备 12 月 23 日的 RC2 发布评审，12 月 30 日进行灰度。', '计划', 'medium', ['本周目标：12 月 23 日 RC2 发布评审']],
    ]);
    w.newContent = [
      '新聊到的话题：企业版 SSO 的联调时间和灰度安排',
      '有进展：空状态插画、发布海报和引导流程都已定稿',
      '客户反馈：栖木咨询提出权限分级等三项签约前需求',
    ];
    w.risks = [
      '企业版 SSO 接口联调顺延两天，可能影响周四的灰度',
      '栖木咨询的权限分级与迁移校验需要在演示和签约前确认',
    ];
    setHighlights(w, ['设计评审通过', '先不调整发布窗口'], ['完成的工作', '重要决定'], ['设计评审通过', '先不改发布窗口']);
    refreshSources(w);
  }
  const m = find(month.key);
  if (m) {
    m.headline = '12 月主要在准备发布：12 月 23 日发布评审，12 月 30 日灰度。';
    m.overview = '12 月的工作重点是让星云 2.0 从公测走到正式发布。目前确定的安排是：12 月 23 日发布评审，12 月 30 日灰度，1 月 5 日开始招募第二批种子客户。企业版 SSO 完成了第一轮联调，栖木咨询也开始试用。发布前的最后一周，团队主要在处理 P0、P1 问题和设计收尾。';
    m.keyTakeaway = '发布准备基本就绪。现在最需要提前决定的是 SSO 联调时间和灰度安排。';
    setProgress(m, month, [
      ['发布评审与灰度准备', '目前的安排是 12 月 23 日发布评审，12 月 30 日灰度，1 月 5 日开始招募第二批种子客户。', 'doing', '林知夏', '12月23日', '版本发布', ['周会结论：12 月 23 日发布评审']],
      ['SSO 灰度前联调复核', '企业版 SSO 接口联调顺延两天，灰度前需要重新确认。', 'blocked', '陈屿', '明天', '版本发布', ['企业版 SSO 接口联调顺延两天']],
      ['RC2 候选版打包与回归', 'RC2 性能回归通过，P0 / P1 清零；重复消费问题已修复。', 'done', '陈屿', '', '版本发布', ['RC2 性能回归通过']],
      ['企业版 SSO 方案与首轮联调', 'OIDC 登录和租户级权限已验收通过。', 'done', '陈屿', '', '版本发布', ['企业版 SSO 联调通过了']],
      ['栖木咨询试点启动', '栖木咨询进入试点，首批开通 20 人，第二天继续使用的比例是 68%。', 'done', '顾宁', '', '客户成功', ['栖木咨询进入试点']],
      ['发布物料与设计走查完成', '空状态插画、发布海报与引导流程都已定稿。', 'done', '许妍', '', '体验设计', ['最终版发布海报定稿']],
    ]);
    setPoints(m, month, [
      ['栖木咨询开始试用，首批开通 20 人', '栖木咨询的 40 个席位中，首批开通了 20 人。首周有 37 位成员活跃，其中 29 人完成了第一次总结。', '反馈', 'high', ['栖木试点第一周：37 位成员']],
      ['RC2 回归通过，发布物料定稿', 'RC2 性能回归通过，P0 和 P1 问题清零；空状态、发布海报和引导流程定稿，埋点看板 v2 上线。', '进展', 'high', ['RC2 性能回归通过']],
      ['SSO 接口联调顺延两天', '灰度前需要重新确认联调时间，可能影响周四的发布窗口。', '风险', 'high', ['企业版 SSO 接口联调顺延两天'], true],
      ['发布安排确定：12 月 23 日评审，12 月 30 日灰度', '周会明确 1 月 5 日开始招募第二批种子客户，研发按这些时间往前安排。', '决策', 'high', ['周会结论：12 月 23 日发布评审']],
      ['空状态、引导页和发布海报定稿', '设计评审通过，空状态、引导页和发布海报都已确定最终版本。', '设计', 'medium', ['最终版发布海报定稿']],
    ]);
    m.newContent = [
      '新聊到的话题：企业版 SSO 方案和灰度时间',
      '新客户：栖木咨询开始试用，首批开通 20 人',
      '新安排：12 月 23 日评审，12 月 30 日灰度，1 月 5 日开始招募第二批种子客户',
    ];
    m.risks = [
      'SSO 联调延后可能影响灰度窗口，需在发布评审上确认',
      '栖木咨询对权限分级与旧数据迁移边界仍有顾虑',
    ];
    setHighlights(m, ['栖木试点第一周：37 位成员', '周会结论：12 月 23 日发布评审', '设计评审通过'], ['客户原话', '重要决定', '完成的工作'], ['栖木试点第一周', '发布安排确定', '设计评审通过']);
    refreshSources(m);
  }
  const y = find(year.key);
  if (y) {
    y.headline = '2026 年总结：星云 2.0 从用户访谈走到了 RC2 发布评审。';
    y.overview = '2026 年，星云 2.0 从一个想法开始，经历了用户访谈、需求整理、信息架构和技术选型，又完成了内测和公测，现在即将进入发布评审。最有价值的一条用户反馈是：先让人相信聊天记录不会丢，再让人看到总结的价值。今年年底，企业版和栖木咨询的试点让产品开始走向团队协作。';
    y.keyTakeaway = '2026 年，星云 2.0 从验证想法走到了发布候选。接下来会根据灰度期间的用户反馈继续改进。';
    setProgress(y, year, [
      ['完成 18 位用户访谈与需求收敛', '访谈确认：用户最怕聊天记录丢，其次才是总结不准；需求池收敛到 12 个 P0。', 'done', '周然', '', '产品规划', ['用户访谈完成 18 位', '需求池收敛到 12 个 P0']],
      ['确定本地优先技术路线并打通导入', '采用本地优先、SQLite + FTS5；内测版打通微信和 QQ 导入。', 'done', '陈屿', '', '版本发布', ['技术选型定了', '内测版打通微信和 QQ 导入']],
      ['发布公测并完成多轮体验迭代', '公测一个月累计 512 位用户，一周后还在使用的比例是 46%，常用的人每天会查看 2.3 次简报。', 'done', '林知夏', '', '数据复盘', ['公测一个月：累计用户 512']],
      ['企业版 SSO 方案完成首轮联调', 'OIDC 登录和租户级权限已通过验收。', 'done', '陈屿', '', '版本发布', ['企业版 SSO 联调通过了']],
      ['RC2 发布候选与发布评审准备', 'RC2 性能回归通过、P0 / P1 清零，发布评审定在 12 月 23 日。', 'doing', '陈屿', '12月23日', '版本发布', ['RC2 性能回归通过', '周会结论：12 月 23 日发布评审']],
      ['栖木咨询试点与企业版验证', '栖木咨询进入试点，首周 37 位成员、29 人完成首次总结。', 'doing', '顾宁', '', '客户成功', ['栖木咨询进入试点', '栖木试点第一周：37 位成员']],
      ['需求冻结至发布评审结束', 'RC2 只收录 P0 / P1，不再加新需求。', 'done', '林知夏', '', '版本发布', ['需求冻结到发布评审结束']],
    ]);
    setPoints(y, year, [
      ['星云 2.0 正式立项', '最初的目标是帮用户每天花 3 分钟看完重要消息。', '决策', 'high', ['星云 2.0 正式立项']],
      ['用户最怕聊天记录丢失，其次才是总结不准', '这是 18 位用户访谈中最重要的发现，本地归档也因此成为第一优先级。', '反馈', 'high', ['用户访谈完成 18 位']],
      ['确定本地优先的技术路线', '团队选择了本地优先的技术方案，并决定让每条结论都能回到原始消息。', '决策', 'high', ['技术选型定了', '决定把「每条结论可追溯」作为 P0']],
      ['公测满月累计 512 位用户，46% 一周后仍在使用', '常用的人每天会查看 2.3 次简报，说明每天看简报正在成为习惯。', '进展', 'medium', ['公测一个月：累计用户 512']],
      ['企业版 SSO 首轮联调通过，栖木咨询开始试用', 'OIDC 登录和租户级权限通过了验收，栖木咨询成为企业版首批试点客户。', '进展', 'high', ['企业版 SSO 联调通过了', '栖木咨询进入试点']],
      ['年末确定了发布评审和灰度时间', '周会确定 12 月 23 日发布评审，12 月 30 日灰度，1 月 5 日开始招募第二批种子客户。', '计划', 'high', ['周会结论：12 月 23 日发布评审']],
    ]);
    y.newContent = [
      '新方向：从本地归档和可追溯的总结开始',
      '新阶段：从用户访谈、内测走到 RC2 发布候选',
      '新客户：栖木咨询开始试用企业版',
    ];
    y.risks = [
      '发布安排依赖企业版 SSO 和关键研发人员，需要提前确认时间',
    ];
    setHighlights(y, ['星云 2.0 正式立项', '用户访谈完成 18 位', '栖木试点第一周：37 位成员'], ['完成的工作', '用户反馈', '客户原话'], ['星云 2.0 立项', '访谈里的发现', '栖木试点第一周']);
    refreshSources(y);
  }
}

function seedQuestions(ws: Workspace, now: number): QAEntry[] {
  const month = resolvePeriod('month', { anchorDate: toDateKey(now) });
  const scopeChatIds = ws.chats.map((c) => c.id);
  const nameById = new Map(ws.chats.map((c) => [c.id, c.name]));
  const make = (question: string, createdAt: number): QAEntry => {
    const scope = { start: month.start, end: month.end, chatIds: scopeChatIds, label: '所有聊天' };
    const retrieval = retrieveMessages(ws.messages, question, scope, ws.chats, 12);
    const ans = localAnswer(question, retrieval, ws.messages, '所有聊天', month.label, ws.chats);
    return {
      id: `qa_seed_${createdAt}`,
      question,
      answer: ans.answer,
      citedMessageIds: ans.citedMessageIds,
      scope: { ...scope, label: '全部会话' },
      engine: 'local',
      createdAt,
      followUps: ans.followUps,
      retrievalCount: retrieval.matchedCount,
    };
  };
  return [
    make('这个月客户反馈里最值得跟进的三件事是什么？', now - 32 * 60 * 1000),
    make('本周有哪些还没完成的承诺？', now - 10 * 60 * 1000),
  ];
  void nameById;
}

export interface DemoWorkspaceOptions {
  now?: number;
  mediaDir: string;
  demoMediaSourceDir: string;
}

export function createDemoWorkspace(opts: DemoWorkspaceOptions): Workspace {
  const now = opts.now ?? Date.now();
  fs.mkdirSync(opts.mediaDir, { recursive: true });
  if (fs.existsSync(opts.demoMediaSourceDir)) {
    fs.cpSync(opts.demoMediaSourceDir, path.join(opts.mediaDir, 'demo'), { recursive: true });
  }
  const chats = makeChats();
  const messages = makeMessages(now);
  const ws: Workspace = {
    version: 1,
    demo: true,
    selfId: SELF_ID,
    selfName: SELF_NAME,
    chats,
    messages,
    tasks: [],
    contexts: {},
    digests: [],
    reports: [],
    questions: [],
    exports: [],
    createdAt: now,
    updatedAt: now,
  };

  const todayStart = startOfDay(now);
  const yesterdayStart = startOfDay(todayStart - 1);
  const namesByChat = new Map(chats.map((c) => [c.id, [...new Set([c.name, ...(c.members || [])])]]));

  // Seed rolling context through yesterday. Today's messages remain an explicit increment.
  for (const chat of chats) {
    if (chat.id === 'g_design') continue; // demonstrates the first-time full-history baseline flow
    const all = ws.messages.filter((m) => m.chatId === chat.id).sort((a, b) => a.timestamp - b.timestamp);
    const base = all.filter((m) => m.timestamp < yesterdayStart);
    const yday = all.filter((m) => m.timestamp >= yesterdayStart && m.timestamp < todayStart);
    let context = emptyContext(chat.id);
    if (base.length > 0) {
      const res = generateLocalChatDigest({
        chat,
        context,
        delta: base,
        previousMessages: [],
        selfName: ws.selfName,
        knownNames: namesByChat.get(chat.id) || [],
        now: Math.min(now, yesterdayStart - 1),
      });
      context = res.context;
      ws.contexts[chat.id] = context;
      ws.digests.push(res.digest);
      mergeTasksIntoWorkspace(ws, tasksFromProgress(res.progress, ws, now, 'local').slice(0, 4));
    }
    if (yday.length > 0) {
      const res = generateLocalChatDigest({
        chat,
        context,
        delta: yday,
        previousMessages: base,
        selfName: ws.selfName,
        knownNames: namesByChat.get(chat.id) || [],
        now: Math.min(now, todayStart - 1),
      });
      ws.contexts[chat.id] = res.context;
      ws.digests.push(res.digest);
      mergeTasksIntoWorkspace(ws, tasksFromProgress(res.progress, ws, now, 'local').slice(0, 3));
    }
  }

  const nowKey = toDateKey(now);
  for (const type of ['year', 'month', 'week', 'day'] as const) {
    const period = resolvePeriod(type, { anchorDate: nowKey });
    generateLocalSummaryInWorkspace(ws, period, 'all', { force: true, now });
  }
  applyDemoPolish(ws, now);

  // A focused, hand-curated work ledger for the demo workspace.
  ws.tasks = [];
  const findMsg = (substring: string) => ws.messages.find((m) => m.text.includes(substring));
  const dueAtFor = (label?: string): number | undefined => {
    if (!label) return undefined;
    const base = new Date(now);
    base.setHours(18, 0, 0, 0);
    const time = label.match(/(\d{1,2}):(\d{2})/);
    if (time) base.setHours(Number(time[1]), Number(time[2]), 0, 0);
    if (label.startsWith('明天')) base.setDate(base.getDate() + 1);
    else if (label.startsWith('周五')) base.setDate(base.getDate() + ((5 - base.getDay() + 7) % 7 || 7));
    else if (label.startsWith('下周一')) base.setDate(base.getDate() + ((1 - base.getDay() + 7) % 7 || 7));
    else if (label.startsWith('1月5日')) base.setMonth(base.getMonth() + 1, 5);
    return base.getTime();
  };
  const taskSpecs: [string, string, Task['status'], string, string, Task['priority'], string, string][] = [
    ['确认 SSO 新的联调时间', '企业版 SSO 接口联调顺延两天，需要先和对方确认新时间，其他模块按原计划。', 'blocked', '陈屿', '版本发布', 'high', '明天', '企业版 SSO 接口联调顺延两天'],
    ['走查灰度回滚脚本与监控看板', '下午 3 点发布评审前，把灰度回滚脚本和监控看板再过一遍。', 'doing', '陈屿', '版本发布', 'high', '今天 15:00', '我把灰度回滚脚本'],
    ['改完帮助中心两处文案', '帮助中心还剩两处文案需要修改，周然要在 11 点前改完，供发布评审使用。', 'doing', '周然', '版本发布', 'high', '今天 11:00', '文案我 11 点前改完'],
    ['发送栖木咨询迁移校验清单', '下午 4 点演示前，2 点前把迁移校验清单发给顾宁。', 'doing', '林知夏', '客户成功', 'high', '今天 14:00', '迁移校验清单我 2 点前发你'],
    ['给栖木的三项需求排优先级', '权限分级、导出速度、移动端查看。林知夏要在十点前给出先后顺序。', 'doing', '林知夏', '客户成功', 'medium', '今天 10:00', '我十点前给顾宁一个排序'],
    ['更新发布评审议程', '把 SSO 依赖加入议程并同步评审材料，15:00 开会。', 'todo', '周然', '版本发布', 'medium', '今天 15:00', '我把评审议程更新一下'],
    ['参加栖木咨询权限边界演示', '下午 4 点和顾宁一起参加栖木的演示，重点讲权限边界和旧数据迁移。', 'todo', '林知夏', '客户成功', 'medium', '今天 16:00', '我约了他下午 4 点做演示'],
    ['招募 6 位发布后访谈用户', '发布后的用户访谈安排在下周一、周二，先招 6 位种子用户，提纲补上企业版权限问题。', 'todo', '周然', '客户成功', 'medium', '下周一', '发布后的用户访谈约在下周一、周二'],
    ['评估栖木三项签约前诉求', '权限分级、导出速度、移动端查看，是栖木咨询签约前最关心的三件事。', 'todo', '林知夏', '客户成功', 'medium', '周五', '权限分级、导出速度、移动端查看'],
    ['RC2 打包与性能回归', 'RC2 已经打包，同步队列重复消费的问题已经修好；性能回归通过，P0 和 P1 问题清零。', 'done', '陈屿', '版本发布', 'medium', '', 'RC2 性能回归通过'],
    ['空状态插画与发布海报定稿', '空状态插画、发布海报和引导流程已定稿，设计文件已同步到共享盘。', 'done', '许妍', '体验设计', 'medium', '', '最终版发布海报定稿'],
    ['埋点看板 v2 上线', '新版漏斗可以看到从注册到首次总结的转化。', 'done', '沈予', '数据复盘', 'medium', '', '埋点看板 v2 已上线'],
    ['企业版 SSO 首轮联合调试', 'OIDC 登录和租户级权限已验收通过。', 'done', '陈屿', '版本发布', 'medium', '', '企业版 SSO 联调通过了'],
    ['栖木咨询试点第一周复盘', '37 位成员中有 29 人完成了第一次总结，第二天继续使用的比例是 68%。', 'done', '顾宁', '客户成功', 'medium', '', '栖木试点第一周：37 位成员'],
  ];
  const order: Record<Task['status'], number> = { blocked: 0, doing: 1, todo: 2, done: 3 };
  ws.tasks = taskSpecs.map(([title, detail, status, owner, project, priority, dueLabel, needle], i) => {
    const msg = findMsg(needle);
    const dueAt = dueAtFor(dueLabel || undefined);
    return {
      id: `task_demo_${i}`,
      title,
      detail,
      status,
      owner,
      dueAt,
      dueLabel: dueLabel || undefined,
      project,
      priority,
      chatId: msg?.chatId,
      sourceMessageIds: msg ? [msg.id] : [],
      createdAt: now,
      updatedAt: now,
      origin: 'local' as const,
    };
  }).filter((t) => t.sourceMessageIds.length > 0).sort((a, b) => order[a.status] - order[b.status] || (a.dueAt ?? 9e15) - (b.dueAt ?? 9e15));

  ws.questions = [];
  ws.updatedAt = now;
  return ws;
}
