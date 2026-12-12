import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai';
import {
  estimateContextTokens,
  estimateMessageTokens,
  estimateTextTokens,
  estimateTokens,
  IMAGE_TOKENS,
} from './tokens';
import {
  type ContextCheckpoint,
  type ContextSegment,
  type ContextSegmentKind,
  type ContextSnapshot,
  type ContextSnapshotState,
  DEFAULT_COMPACTION_POLICY,
} from './types';

const SUMMARY_MARKER = '[上下文压缩摘要';

interface RawSegment {
  kind: ContextSegmentKind;
  label: string;
  tokens: number;
  items: number;
}

const LABELS: Record<ContextSegmentKind, string> = {
  system: 'System / 框架',
  user: '用户消息',
  assistant: '助手正文',
  tool: '工具输出',
  thinking: 'Thinking',
  tools: '工具定义',
  summary: '压缩摘要',
  image: '图片',
};

function textOf(content: string | Array<{ type: string; text?: string }>): string {
  if (typeof content === 'string') return content;
  return content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text ?? '')
    .join('');
}

function imageCount(content: string | Array<{ type: string }>): number {
  if (typeof content === 'string') return 0;
  return content.filter((block) => block.type === 'image').length;
}

function assistantSegments(message: AssistantMessage): RawSegment[] {
  const segments: RawSegment[] = [];
  let textTokens = 0;
  let thinkingTokens = 0;
  let textItems = 0;
  let thinkingItems = 0;

  for (const block of message.content) {
    if (block.type === 'text') {
      textTokens += estimateTextTokens(block.text);
      textItems += 1;
      continue;
    }
    if (block.type === 'thinking') {
      thinkingTokens += estimateTextTokens(block.thinking);
      thinkingItems += 1;
      continue;
    }
    textTokens += estimateTextTokens(JSON.stringify(block));
  }

  if (textTokens > 0 || textItems === 0) {
    segments.push({
      kind: 'assistant',
      label: LABELS.assistant,
      tokens: Math.max(1, textTokens),
      items: textItems,
    });
  }
  if (thinkingTokens > 0) {
    segments.push({
      kind: 'thinking',
      label: LABELS.thinking,
      tokens: thinkingTokens,
      items: thinkingItems,
    });
  }
  return segments;
}

function toolSegments(message: ToolResultMessage): RawSegment[] {
  const segments: RawSegment[] = [];
  const textTokens = estimateTextTokens(textOf(message.content));
  if (textTokens > 0) {
    segments.push({
      kind: 'tool',
      label: LABELS.tool,
      tokens: textTokens,
      items: 1,
    });
  }
  const images = imageCount(message.content);
  if (images > 0) {
    segments.push({
      kind: 'image',
      label: LABELS.image,
      tokens: images * IMAGE_TOKENS,
      items: images,
    });
  }
  return segments;
}

function messageSegments(message: AgentMessage): RawSegment[] {
  if (message.role === 'assistant') return assistantSegments(message);
  if (message.role === 'toolResult') return toolSegments(message);
  if (message.role === 'system') {
    const text = textOf(message.content);
    return [
      {
        kind: text.startsWith(SUMMARY_MARKER) ? 'summary' : 'system',
        label: text.startsWith(SUMMARY_MARKER) ? LABELS.summary : LABELS.system,
        tokens: Math.max(1, estimateMessageTokens(message)),
        items: 1,
      },
    ];
  }
  if (message.role === 'user') {
    const images = imageCount(message.content);
    const text = textOf(message.content);
    const segments: RawSegment[] = [
      {
        kind: 'user',
        label: LABELS.user,
        tokens: Math.max(1, estimateTextTokens(text)),
        items: 1,
      },
    ];
    if (images > 0) {
      segments.push({
        kind: 'image',
        label: LABELS.image,
        tokens: images * IMAGE_TOKENS,
        items: images,
      });
    }
    return segments;
  }
  return [];
}

/** 工具 schema 的体积：请求里每次都要带，但它是固定成本，不属于任何一条消息。 */
export interface ToolTokenEstimate {
  tokens: number;
  items: number;
}

interface ToolSchemaLike {
  name: string;
  description?: string;
  parameters?: unknown;
}

export function estimateToolTokens(tools: readonly ToolSchemaLike[]): ToolTokenEstimate {
  let tokens = 0;
  for (const tool of tools) {
    tokens += estimateTextTokens(tool.name);
    tokens += estimateTextTokens(tool.description);
    tokens += estimateTextTokens(JSON.stringify(tool.parameters));
  }
  return { tokens, items: tools.length };
}

function estimateByMessages(messages: readonly AgentMessage[]): number {
  return estimateTokens(messages);
}

function safeContextEstimate(
  messages: readonly AgentMessage[],
  checkpoint?: ContextCheckpoint,
  toolTokens = 0,
): { tokens: number; usageTokens: number } {
  // 压缩后，最后一条 assistant 的 usage 是“压缩前那次请求”的真实用量；
  // 拿它当锚点会把新的小上下文算回旧的大上下文。只有它发生在 checkpoint
  // 之后，才说明它是按新上下文生成的真实用量。
  const lastAssistant = [...messages]
    .reverse()
    .find((message) => message.role === 'assistant' && message.usage);
  const usageIsFresh =
    !checkpoint || (lastAssistant !== undefined && lastAssistant.timestamp > checkpoint.createdAt);
  if (!usageIsFresh) {
    // 没有可信锚点时按消息估算；工具定义是固定成本，要一起算进去。
    return { tokens: estimateByMessages(messages) + toolTokens, usageTokens: 0 };
  }

  try {
    const estimate = estimateContextTokens(messages);
    // 有锚点时工具定义已经在 usage 里；没有锚点（首轮、压缩后）才需要补上。
    const tokens = estimate.usageTokens > 0 ? estimate.tokens : estimate.tokens + toolTokens;
    return { tokens, usageTokens: estimate.usageTokens };
  } catch {
    // 旧记录/测试夹具可能缺 usage；退回逐条估算，别让整个快照挂掉。
    return { tokens: estimateByMessages(messages), usageTokens: 0 };
  }
}

/** 按消息拆成 UI 需要的分段；同一 kind 会合并。工具定义单独成段。 */
export function buildRawSegments(
  messages: readonly AgentMessage[],
  tools?: ToolTokenEstimate | null,
): ContextSegment[] {
  const merged = new Map<ContextSegmentKind, ContextSegment>();
  for (const message of messages) {
    for (const segment of messageSegments(message)) {
      const current = merged.get(segment.kind);
      if (current) {
        current.tokens += segment.tokens;
        current.items = (current.items ?? 0) + segment.items;
      } else {
        merged.set(segment.kind, {
          kind: segment.kind,
          label: segment.label,
          tokens: segment.tokens,
          ratio: 0,
          items: segment.items,
        });
      }
    }
  }
  if (tools && tools.tokens > 0) {
    merged.set('tools', {
      kind: 'tools',
      label: LABELS.tools,
      tokens: tools.tokens,
      ratio: 0,
      items: tools.items,
    });
  }
  return [...merged.values()].sort((a, b) => b.tokens - a.tokens);
}

/** 把估算值按真实总量归一，保证 UI 上的百分比加起来是 100%。 */
export function normalizeSegments(
  segments: ContextSegment[],
  totalTokens: number,
): ContextSegment[] {
  const sum = segments.reduce((total, segment) => total + segment.tokens, 0);
  if (sum <= 0 || totalTokens <= 0) {
    return segments.map((segment) => ({ ...segment, ratio: 0 }));
  }
  const scale = totalTokens / sum;
  const scaled = segments.map((segment) => ({
    ...segment,
    tokens: Math.round(segment.tokens * scale),
  }));
  const scaledSum = scaled.reduce((total, segment) => total + segment.tokens, 0);
  const diff = totalTokens - scaledSum;
  if (diff !== 0) {
    const largest = scaled.reduce((best, segment) =>
      segment.tokens > best.tokens ? segment : best,
    );
    largest.tokens = Math.max(0, largest.tokens + diff);
  }
  return scaled.map((segment) => ({
    ...segment,
    ratio: totalTokens > 0 ? segment.tokens / totalTokens : 0,
  }));
}

export interface SnapshotInput {
  messages: readonly AgentMessage[];
  window: number;
  checkpoint?: ContextCheckpoint;
  compactionCount: number;
  /** 请求里工具 schema 的体积；它不在消息里，但每次都发给模型。 */
  tools?: ToolTokenEstimate | null;
  /** 判定阈值；不传就用默认策略，避免 UI 与运行时各写一套百分比。 */
  thresholds?: { compact: number; stop: number };
  state?: ContextSnapshotState;
}

function defaultState(
  input: SnapshotInput,
  ratio: number,
  thresholds: ContextSnapshot['thresholds'],
): ContextSnapshotState {
  if (input.state) return input.state;
  if (ratio >= thresholds.stop) return 'exhausted';
  if (ratio >= thresholds.compact) return 'near';
  return input.checkpoint ? 'compacted' : 'ok';
}

export function buildContextSnapshot(input: SnapshotInput): ContextSnapshot {
  const toolTokens = Math.max(0, input.tools?.tokens ?? 0);
  const estimate = safeContextEstimate(input.messages, input.checkpoint, toolTokens);
  const used = Math.max(1, estimate.tokens);
  const ratio = Math.min(1, used / Math.max(1, input.window));
  const segments = normalizeSegments(buildRawSegments(input.messages, input.tools), used);
  const thresholds = input.thresholds ?? {
    compact: DEFAULT_COMPACTION_POLICY.compactRatio,
    stop: DEFAULT_COMPACTION_POLICY.stopRatio,
  };
  return {
    window: input.window,
    used,
    ratio,
    source: estimate.usageTokens > 0 ? 'actual' : 'estimate',
    segments,
    thresholds,
    ...(input.checkpoint
      ? {
          checkpoint: {
            id: input.checkpoint.id,
            count: input.checkpoint.coveredTranscriptCount,
            before: input.checkpoint.beforeTokens,
            after: input.checkpoint.afterTokens,
            at: input.checkpoint.createdAt,
            degraded: input.checkpoint.degraded,
          },
        }
      : {}),
    state: defaultState(input, ratio, thresholds),
    compactionCount: input.compactionCount,
  };
}

/** 给计划层用的规模估算；不要求 UI 分段。 */
export function contextTokens(
  messages: readonly AgentMessage[],
  checkpoint?: ContextCheckpoint,
): number {
  return Math.max(0, safeContextEstimate(messages, checkpoint).tokens);
}
