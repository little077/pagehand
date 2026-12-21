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

/** 短参数直接比较，长参数用完整内容生成指纹，避免在历史键里保留整份正文。 */
const INLINE_KEY_CHARS = 600;
/** 太短的输出省不出 token，替换反而不值得。 */
const DEFAULT_DEDUPE_MIN_CHARS = 400;
/** 第几次相同调用开始提示。第一次是正常调用。 */
const DEFAULT_NOTICE_AT = 2;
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
  /** 相邻步骤工具、参数、结果都相同的次数。 */
  consecutive: number;
  firstStep: number;
  chars: number;
}

interface Entry {
  count: number;
  firstStep: number;
  lastStep: number;
  consecutive: number;
  resultStep: number;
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

function argumentKey(tool: string, args: unknown): string | null {
  let serialized: string;
  try {
    serialized = stableKey(args ?? null);
  } catch {
    // 无法可靠比较时不做重复判定。
    return null;
  }
  const key =
    serialized.length <= INLINE_KEY_CHARS
      ? serialized
      : `#${serialized.length}:${hashString(serialized)}`;
  return `${tool}\u0000${key}`;
}

function textOf(blocks: readonly ToolBlock[]): string {
  return blocks
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

/** FNV-1a：仅用于识别重复的图片和长参数。 */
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
  return input.readOnly
    ? `【重复调用】这是第 ${input.repeat} 次用完全相同的参数调用 ${input.tool}（第一次在第 ${input.firstStep} 步）。若没有新信息，请换参数、先 inspect 看结构，或换工具。`
    : `【重复调用】这是第 ${input.repeat} 次用完全相同的参数调用 ${input.tool}（第一次在第 ${input.firstStep} 步）。如果上一次没生效，先用 inspect 确认目标当前状态，或改用 wait_for；不要重复点同一个目标。`;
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
  private readonly ineffective = new Map<string, number>();
  private lastImageReset = 0;

  // 同一轮中，观察操作可以穿插；用户介入或页面有进展后允许重新尝试。
  blocked(tool: string, args: unknown): boolean {
    const key = argumentKey(tool, args);
    return !!key && (this.ineffective.get(key) ?? 0) >= 2;
  }

  recordAction(tool: string, args: unknown, details: unknown, failed: boolean): void {
    const action = (args as { action?: string } | null)?.action;
    if (
      tool === 'tab' ||
      tool === 'ask_user' ||
      (tool === 'collect' && (args as { scroll?: unknown })?.scroll)
    ) {
      this.ineffective.clear();
      return;
    }
    if (tool !== 'interact') return;
    const d = details as
      | {
          changed?: boolean;
          verified?: boolean;
          code?: string;
          navigation?: string;
          already?: boolean;
          new_tab?: unknown;
        }
      | undefined;
    if (
      !failed &&
      (d?.changed ||
        d?.verified ||
        d?.new_tab ||
        d?.navigation === 'completed' ||
        action === 'wait_for')
    ) {
      this.ineffective.clear();
      return;
    }
    if (
      (action !== 'click' && action !== 'hover') ||
      d?.already ||
      (args as { job_ids?: unknown }).job_ids
    )
      return;
    if (!failed && d?.changed !== false) return;
    const key = argumentKey(tool, args);
    if (key) this.ineffective.set(key, (this.ineffective.get(key) ?? 0) + 1);
  }

  forgetImages(): void {
    this.lastImageReset = this.step;
  }

  constructor(options: RepeatGuardOptions) {
    this.options = options;
  }

  /** 每次工具返回后调用一次；返回可能要替换的结果内容。 */
  apply(input: RepeatInput): RepeatOutcome {
    this.step += 1;
    const step = this.step;
    const key = argumentKey(input.tool, input.args);
    if (key === null) {
      return {
        blocks: input.blocks,
        action: 'none',
        stuck: false,
        repeat: 1,
        consecutive: 1,
        firstStep: step,
        chars: textOf(input.blocks).length,
      };
    }
    const previous = this.calls.get(key);
    const repeat = (previous?.count ?? 0) + 1;
    const firstStep = previous?.firstStep ?? step;
    const text = textOf(input.blocks);
    const signature = signatureOf(input.blocks);
    const readOnly = this.options.isReadOnly(input.tool);
    const dedupeMinChars = this.options.dedupeMinChars ?? DEFAULT_DEDUPE_MIN_CHARS;
    const noticeAt = this.options.noticeAt ?? DEFAULT_NOTICE_AT;
    const identical = previous !== undefined && previous.signature === signature;
    const consecutive = identical && previous.lastStep === step - 1 ? previous.consecutive + 1 : 1;
    const screenshot = input.tool === 'screenshot' && input.blocks.some((b) => b.type === 'image');
    const reuse =
      readOnly &&
      screenshot &&
      identical &&
      previous.resultStep > this.lastImageReset &&
      step - previous.resultStep <= 8;
    const resultStep = identical && (!screenshot || reuse) ? previous.resultStep : step;

    let blocks: ToolBlock[] = input.blocks;
    let action: RepeatOutcome['action'] = 'none';

    if (reuse) {
      blocks = [
        {
          type: 'text',
          text: `画面与本轮第 ${resultStep} 步相同，已复用截图，未重复发送图片。请沿用原识别结果，找不到原图时改查局部。`,
        },
      ];
      action = 'dedupe';
    } else if (readOnly && identical && text.length >= dedupeMinChars && !screenshot) {
      const rest = input.blocks.filter((block) => block.type !== 'text');
      blocks = [
        {
          type: 'text',
          text: dedupeNotice({
            tool: input.tool,
            repeat,
            firstStep: resultStep,
            chars: text.length,
          }),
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

    const stuck = readOnly && consecutive >= STUCK_STOP_AT;
    if (stuck) {
      blocks = [
        {
          type: 'text',
          text: stuckNotice({
            tool: input.tool,
            repeat: consecutive,
            firstStep: step - consecutive + 1,
            chars: text.length,
          }),
        },
      ];
    }

    this.calls.delete(key);
    this.calls.set(key, {
      count: repeat,
      firstStep,
      lastStep: step,
      consecutive,
      resultStep,
      signature,
    });
    this.evict();
    return { blocks, action, stuck, repeat, consecutive, firstStep, chars: text.length };
  }

  /** 换会话 / 新一轮任务时清零；否则上一轮的「第 N 步」会误导这一轮。 */
  reset(): void {
    this.calls.clear();
    this.ineffective.clear();
    this.lastImageReset = 0;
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
