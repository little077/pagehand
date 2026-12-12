import type { ImageContent, TextContent } from '@earendil-works/pi-ai';

/**
 * 重复调用护栏。
 *
 * Agent 看不到“这一步和上一步是同一件事”：工具只返回内容，不返回“没变化”。
 * 于是模型会反复用同样的参数调同一个工具，每一轮都把整段上下文重发一次。
 *
 * 这里做两件事，都是**基于真实输出**而不是猜测页面状态：
 * 1. 同样的工具 + 同样参数，返回逐字相同且足够长 → 用摘要替换正文（省 token）；
 * 2. 同样的调用再次出现 → 附一句“重复调用”提示，告诉模型换参数或先看页面结构。
 *
 * 判定只看工具名与参数，不掺页面哈希：页面真的变了，输出文本就会不同。
 */

/** 参数指纹只取前若干个字符，避免把超长参数整串塞进内存键。 */
const KEY_MAX_CHARS = 600;
/** 太短的输出省不出 token，替换反而不值得。 */
const DEFAULT_DEDUPE_MIN_CHARS = 400;
/** 第几次相同调用开始提示。第一次是正常调用。 */
const DEFAULT_NOTICE_AT = 2;
/** 到这一次之后，提示升级为“停下来向用户说明”。 */
const STUCK_HINT_AT = 5;
/**
 * 连续这么多次「只读工具 + 逐字相同的结果」判定为没有进展，由调用方收轮。
 * 只读结果相同就是真的没有新信息；写操作重复同样参数可能是合法翻页，不在此列。
 */
const STUCK_STOP_AT = 5;
const MAX_ENTRIES = 64;

export type ToolBlock = TextContent | ImageContent;

export interface RepeatGuardOptions {
  /** 只读工具才省略正文；有副作用的工具重复执行，正文本身是事实。 */
  isReadOnly: (tool: string) => boolean;
  dedupeMinChars?: number;
  noticeAt?: number;
}

export interface RepeatInput {
  tool: string;
  args: unknown;
  blocks: ToolBlock[];
}

export interface RepeatOutcome {
  blocks: ToolBlock[];
  action: 'none' | 'dedupe' | 'notice';
  /** 只读工具连续返回逐字相同的结果，判定本轮没有进展。 */
  stuck: boolean;
  /** 第几次出现同样的工具 + 参数（1 = 首次）。 */
  repeat: number;
  firstStep: number;
  chars: number;
}

interface Entry {
  count: number;
  firstStep: number;
  /** 文本 + 图片一起算指纹：截图的文字是固定元数据，只有像素能说明画面变没变。 */
  signature: string;
}

function stableKey(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableKey).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableKey(record[key])}`).join(',')}}`;
}

function argumentKey(tool: string, args: unknown): string {
  let serialized: string;
  try {
    serialized = stableKey(args ?? null);
  } catch {
    serialized = '';
  }
  return `${tool}\u0000${serialized.slice(0, KEY_MAX_CHARS)}`;
}

function textOf(blocks: readonly ToolBlock[]): string {
  return blocks
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

/** FNV-1a：只为判断两次图片是否同一张，不做安全用途。 */
function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

/** 截图正文是固定元数据，必须把图片本身算进去，否则每次截图都被当成同一结果。 */
function signatureOf(blocks: readonly ToolBlock[]): string {
  const text = textOf(blocks);
  const images = blocks
    .filter((block): block is ImageContent => block.type === 'image')
    .map((block) => `${block.mimeType}:${block.data.length}:${hashString(block.data)}`);
  return images.length > 0 ? `${text}\u0000${images.join(',')}` : text;
}

function dedupeNotice(input: {
  tool: string;
  repeat: number;
  firstStep: number;
  chars: number;
}): string {
  return [
    `【与第 ${input.firstStep} 步的结果完全相同】${input.tool} 用同样的参数又返回了同一段内容（${input.chars} 字），正文已省略。`,
    `这是第 ${input.repeat} 次相同调用。如果你要的不是这段内容：换参数（selector / offset / limit / mode 等）、先 inspect 看页面结构，或换一个工具。`,
  ].join('\n');
}

function repeatNotice(input: {
  tool: string;
  repeat: number;
  firstStep: number;
  readOnly: boolean;
}): string {
  const head = input.readOnly
    ? `【重复调用】这是第 ${input.repeat} 次用完全相同的参数调用 ${input.tool}（第一次在第 ${input.firstStep} 步）。参数不变，结果就不会变：换参数、先 inspect 看结构，或换工具。`
    : `【重复调用】这是第 ${input.repeat} 次用完全相同的参数调用 ${input.tool}（第一次在第 ${input.firstStep} 步）。如果上一次没生效，先用 inspect 确认目标当前状态，或改用 wait_for；不要重复点同一个目标。`;
  if (input.repeat < STUCK_HINT_AT) return head;
  return `${head}\n已经连续 ${input.repeat} 次没有产生新信息：停下来向用户说明卡在哪里，比继续重试更有用。`;
}

function stuckNotice(input: {
  tool: string;
  repeat: number;
  firstStep: number;
  chars: number;
}): string {
  return [
    `【已停止：连续没有进展】${input.tool} 连续 ${input.repeat} 次返回了逐字相同的内容（${input.chars} 字，第一次在第 ${input.firstStep} 步），本轮已结束。`,
    '继续用同样的参数只会重复同样的结果。换一种问法、换一个页面，或直接告诉用户页面里没有这个信息。',
  ].join('\n');
}

export class RepeatGuard {
  private readonly options: RepeatGuardOptions;
  private readonly calls = new Map<string, Entry>();
  private step = 0;

  constructor(options: RepeatGuardOptions) {
    this.options = options;
  }

  /** 每次工具返回后调用一次；返回可能要替换的结果内容。 */
  apply(input: RepeatInput): RepeatOutcome {
    this.step += 1;
    const step = this.step;
    const key = argumentKey(input.tool, input.args);
    const previous = this.calls.get(key);
    const repeat = (previous?.count ?? 0) + 1;
    const firstStep = previous?.firstStep ?? step;
    const text = textOf(input.blocks);
    const signature = signatureOf(input.blocks);
    const readOnly = this.options.isReadOnly(input.tool);
    const dedupeMinChars = this.options.dedupeMinChars ?? DEFAULT_DEDUPE_MIN_CHARS;
    const noticeAt = this.options.noticeAt ?? DEFAULT_NOTICE_AT;
    const identical = previous !== undefined && previous.signature === signature;

    let blocks: ToolBlock[] = input.blocks;
    let action: RepeatOutcome['action'] = 'none';

    if (readOnly && identical && text.length >= dedupeMinChars) {
      const rest = input.blocks.filter((block) => block.type !== 'text');
      blocks = [
        {
          type: 'text',
          text: dedupeNotice({ tool: input.tool, repeat, firstStep, chars: text.length }),
        },
        ...rest,
      ];
      action = 'dedupe';
    } else if (repeat >= noticeAt) {
      blocks = [
        ...input.blocks,
        {
          type: 'text',
          text: repeatNotice({ tool: input.tool, repeat, firstStep, readOnly }),
        },
      ];
      action = 'notice';
    }

    const stuck = readOnly && identical && repeat >= STUCK_STOP_AT;
    if (stuck) {
      blocks = [
        {
          type: 'text',
          text: stuckNotice({ tool: input.tool, repeat, firstStep, chars: text.length }),
        },
      ];
    }

    this.calls.delete(key);
    this.calls.set(key, { count: repeat, firstStep, signature });
    this.evict();
    return { blocks, action, stuck, repeat, firstStep, chars: text.length };
  }

  /** 换会话 / 新一轮任务时清零；否则上一轮的「第 N 步」会误导这一轮。 */
  reset(): void {
    this.calls.clear();
    this.step = 0;
  }

  private evict(): void {
    while (this.calls.size > MAX_ENTRIES) {
      const oldest = this.calls.keys().next().value;
      if (oldest === undefined) break;
      this.calls.delete(oldest);
    }
  }
}
