import type { AgentMessage } from '@earendil-works/pi-agent-core';

/**
 * 上下文 token 估算。
 *
 * 驱动两件事：判断“该不该压缩”，以及决定“从哪里切”。估错不会报错，只会让它
 * 悄悄失效——所以这里的口径必须**保守偏高**：高估的代价是多做一次摘要调用，
 * 低估的代价是请求被 provider 拒绝、这一轮直接死掉。
 *
 * pi 自带的估算按「字符数 ÷ 4」算，那是英文 BPE 的经验值。中日韩文字一个字
 * 基本就是一个 token，除以 4 会把中文页面的体积压到实际的三分之一左右。浏览器
 * Agent 读的恰好是中文网页，所以这里把宽字符单独计数。
 */

/** 窄字符（拉丁字母、数字、空白）的经验值，沿用 pi 的口径。 */
const NARROW_CHARS_PER_TOKEN = 4;

/** 每条消息在请求里的角色标记、字段名等结构开销，按保守值计。 */
const PER_MESSAGE_OVERHEAD = 4;

/** 一张图片的折算值；不同厂商从 85 到 1600 不等，取偏保守的中段。 */
export const IMAGE_TOKENS = 1_100;

/**
 * 「一个字至少一个 token」的码点区间，按起点升序排列。
 *
 * 判据是「UTF-8 至少 3 字节，BPE 基本压不进一个 token」，所以半角假名、全角
 * 标点这类看起来窄的字符同样算宽。区间宁可并宽一点：多算几个生僻字只是让估算
 * 偏保守，漏算一整段中文就是四倍低估。
 */
const WIDE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x11ff], // 谚文字母
  [0x2e80, 0xa4cf], // CJK 部首、假名、注音、谚文兼容字母、CJK 扩展 A、彝文
  [0xa960, 0xa97f], // 谚文字母扩展 A
  [0xac00, 0xd7ff], // 谚文音节
  [0xf900, 0xfaff], // 兼容表意文字
  [0xfe10, 0xfe1f], // 竖排形式
  [0xfe30, 0xfe6f], // CJK 兼容形式与全角标点
  [0xff00, 0xffef], // 全角 / 半角形式
  [0x1f000, 0x1faff], // emoji 与图形符号
  [0x20000, 0x3fffd], // CJK 扩展 B 及以后
];

export function isWideCodePoint(codePoint: number): boolean {
  for (const [start, end] of WIDE_RANGES) {
    if (codePoint < start) return false;
    if (codePoint <= end) return true;
  }
  return false;
}

/** 一段文本的估算 token 数。空串与非法输入都是 0。 */
export function estimateTextTokens(text: unknown): number {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let wide = 0;
  let narrow = 0;
  // for...of 走字符串迭代器，代理对只产出一个码点；否则一个 emoji 会被算两次。
  for (const char of text) {
    if (isWideCodePoint(char.codePointAt(0) ?? 0)) {
      wide += 1;
      continue;
    }
    // 累加 length 而不是 1：窄字符的计价单位与 pi 的 UTF-16 口径保持一致。
    narrow += char.length;
  }
  return wide + Math.ceil(narrow / NARROW_CHARS_PER_TOKEN);
}

/**
 * 文本 + 图片混合内容的估算（user / toolResult / system 的 content 形态）。
 *
 * 形参取 unknown：历史数据里出现过 text 为 null 的坏消息，逐块判型，不信任字段。
 */
export function estimateContentTokens(content: unknown): number {
  if (typeof content === 'string') return estimateTextTokens(content);
  if (!Array.isArray(content)) return 0;
  let tokens = 0;
  for (const block of content as Array<{ type?: string; text?: unknown } | null>) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text') {
      tokens += estimateTextTokens(block.text);
      continue;
    }
    if (block.type === 'image') {
      tokens += IMAGE_TOKENS;
      continue;
    }
    tokens += estimateTextTokens(JSON.stringify(block));
  }
  return tokens;
}

function assistantTokens(message: AgentMessage): number {
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return estimateTextTokens(content);
  if (!Array.isArray(content)) return 0;
  let tokens = 0;
  for (const block of content as Array<Record<string, unknown> | null>) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text') {
      tokens += estimateTextTokens(block.text);
      continue;
    }
    if (block.type === 'thinking') {
      tokens += estimateTextTokens(block.thinking);
      continue;
    }
    // toolCall 的名字与参数是真实输入，按序列化后的文本计。
    tokens += estimateTextTokens(JSON.stringify(block));
  }
  return tokens;
}

/** 单条消息的估算 token 数（含结构开销）。 */
export function estimateMessageTokens(message: AgentMessage): number {
  if (message.role === 'assistant') {
    return assistantTokens(message) + PER_MESSAGE_OVERHEAD;
  }
  const content = (message as { content?: unknown }).content;
  return estimateContentTokens(content) + PER_MESSAGE_OVERHEAD;
}

/** 逐条累加；不依赖任何 provider 返回值。 */
export function estimateTokens(messages: readonly AgentMessage[]): number {
  let tokens = 0;
  for (const message of messages) tokens += estimateMessageTokens(message);
  return tokens;
}

export interface ContextEstimate {
  tokens: number;
  /** 由 provider 返回的用量覆盖到的部分；0 表示这次完全是本地估算。 */
  usageTokens: number;
}

function usageTotal(usage: unknown): number {
  if (!usage || typeof usage !== 'object') return 0;
  const record = usage as Record<string, unknown>;
  const pick = (key: string) => {
    const value = record[key];
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
  };
  const total = pick('totalTokens');
  if (total > 0) return total;
  return pick('input') + pick('output') + pick('cacheRead') + pick('cacheWrite');
}

/**
 * 上下文总量的估算：能找到「最后一条带 usage 的 assistant」就以它为锚点，
 * 再补上它之后新增消息的估算值；找不到锚点才逐条估算。
 *
 * usage 是 provider 数出来的真实值，比本地估算准得多，但它描述的是**那一次请求**
 * 的输入，所以只在“锚点之后没有再压缩”时才可用（判断在 estimate.ts 里）。
 * 注意 usage 含系统提示与工具 schema，而逐条估算不含，两者口径天然有差；
 * 分段占比会按锚点总量归一，不影响百分比的可读性。
 */
export function estimateContextTokens(
  messages: readonly AgentMessage[],
  compressedAt?: number,
): ContextEstimate {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'assistant') continue;
    // 压缩前的 usage 对应旧请求。新回复缺少用量时也不能回退到旧窗口。
    if (compressedAt !== undefined && !(message.timestamp > compressedAt)) continue;
    const anchor = usageTotal((message as { usage?: unknown }).usage);
    if (anchor <= 0) continue;
    let tokens = anchor;
    for (let tail = index + 1; tail < messages.length; tail += 1) {
      const next = messages[tail];
      if (next) tokens += estimateMessageTokens(next);
    }
    return { tokens, usageTokens: anchor };
  }
  return { tokens: estimateTokens(messages), usageTokens: 0 };
}
