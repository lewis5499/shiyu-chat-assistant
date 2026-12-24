/**
 * Shared speaker-attribution rules used by every built-in AI prompt that reads
 * chat content. Short alternating messages are the main source of errors, so
 * each transcript line carries an explicit role tag and the rules are repeated
 * next to the transcript for high salience.
 */
export const SPEAKER_ATTRIBUTION_RULES = `【说话人归属硬规则 · 最高优先级，先于内容理解执行】
1. 聊天记录每一行都有固定的说话人标签：【本人（你）】= 用户本人（isSelf）；【对方】= 聊天对象，或群聊中发言的其他成员；【系统】= 系统提示。标签由程序按消息原始数据写入，比语气、称呼和内容更可靠。
2. 摘要、要点、关于你、长期记忆、原话里的“你”只能指【本人（你）】；写的“对方 / TA / 她 / 他”只能指【对方】。任何情况下不得把两人对调。
3. 连续多条短消息（如“嗯”“好”“哈哈”“明天见”）经常由两个人交替发出。必须逐行按行首标签和发送者名判断；绝不能根据句子长短、语气、称呼（如“宝宝”“哥”）、表情符号、内容主题或传统性别角色猜测是谁说的。
4. 引用原话、概括某个约定/承诺/情绪/事件时，要核对对应 message ID 行的标签：这句话是谁说的，就归给谁。证据行标签与表述冲突时，以标签为准。
5. selfNotes 和“关于你”只能从【本人（你）】的行提取；对方的评价、转述、猜测不要直接写成关于你的事实；也不要把你的话写进对方的名字里。
6. 如果旧摘要、旧长期事实、先前的滚动摘要或旧引用与本次带标签的原文冲突，一律以带标签的原文为准，并在新摘要中改正旧的错误归属；不要因为旧摘要写错了就继续复制。
7. 用户人工纠偏里指出“这句是我说的 / 是她说的 / 你弄反了”等说话人更正，优先级最高；必须据此改正所有相关字段，并在之后的总结里保持。
8. 如果某条消息的标签或上下文不足以判断归属，就明确写“标签显示/记录中未明确”，不要凭感觉猜测，更不要把无法确定的内容硬塞给任何一方。`;

export function speakerRoleTag(message: { isSelf: boolean; type?: string; senderName?: string }): string {
  if (message.type === 'system' || message.senderName === '系统') return '【系统】';
  return message.isSelf ? '【本人（你）】' : '【对方】';
}
