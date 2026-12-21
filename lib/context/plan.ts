import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { contextTokens } from './estimate';
import { estimateTokens } from './tokens';
import {
  type CompactionPolicy,
  type ContextAction,
  type ContextBlock,
  type ContextCheckpoint,
  type ContextPlan,
  DEFAULT_COMPACTION_POLICY,
} from './types';
import { MAX_WORKING_MEMORY_TOKENS, renderWorkingMemory } from './working-memory';

/**
 * 摘要消息的规模预估，只用来判断“这次压完能省多少”：按渲染上限算，
 * 宁可把省下的量估少一点，也不要为了一个压不出效果的切点去调模型。
 */
const SUMMARY_TOKEN_ESTIMATE = MAX_WORKING_MEMORY_TOKENS;

export interface SplitMessages {
  leadingSystem: AgentMessage[];
  body: AgentMessage[];
  blocks: ContextBlock[];
}

function roleOf(message: AgentMessage): ContextBlock['role'] {
  if (message.role === 'user') return 'user';
  if (message.role === 'assistant') return 'assistant';
  if (message.role === 'toolResult') return 'tool';
  return 'system';
}

/**
 * 把消息切成不可再分的块：一个 assistant（可能带 toolCall）连同紧跟的
 * toolResult 算一块，user 单独一块，system 单独一块。
 *
 * 压缩切点只能落在块的边界上，所以 toolCall / toolResult 永远不会被拆开。
 */
export function splitMessages(messages: readonly AgentMessage[]): SplitMessages {
  let leadingEnd = 0;
  while (messages[leadingEnd]?.role === 'system') leadingEnd += 1;
  const leadingSystem = [...messages.slice(0, leadingEnd)];
  const body = [...messages.slice(leadingEnd)];
  const blocks: ContextBlock[] = [];

  let index = 0;
  while (index < body.length) {
    const message = body[index];
    if (!message) break;
    const start = index;
    const role = roleOf(message);
    index += 1;

    if (role === 'assistant') {
      // toolResult 必须和发起它的 assistant 同块；页面跳转/中断时可能出现
      // 孤立的 toolResult，把它单独成块，重建时也不会被拆坏。
      while (body[index]?.role === 'toolResult') index += 1;
    }

    const blockMessages = body.slice(start, index);
    blocks.push({
      id: `b${start}`,
      role,
      start,
      end: index,
      messages: blockMessages,
      // 单块只占自身的空间，不能把这次请求的整个窗口都算作可压缩内容。
      tokens: estimateTokens(blockMessages),
    });
  }

  return { leadingSystem, body, blocks };
}

export interface BuildPlanInput {
  messages: readonly AgentMessage[];
  /** 已经应用过 checkpoint 的请求视图；用于算真实占比，默认等于 messages。 */
  contextMessages?: readonly AgentMessage[];
  checkpoints: readonly ContextCheckpoint[];
  window: number;
  /** 请求里工具 schema 的体积；它不参与压缩，但占窗口，判断水位时要算进去。 */
  toolTokens?: number;
  lastCompactAt?: number | null;
  failCount?: number;
  now?: number;
  policy?: CompactionPolicy;
}

/**
 * 压缩后保留多少：按 token 预算，不按“留几个块”。
 *
 * 块的大小差别极大——一个 assistant 块可能只是两句话，也可能拖着一整页正文。
 * 按块数留，小窗口下留不住、大窗口下留着十几万 token 反复重发。
 * 上限再压一道：保留区不能反超触发线的一半，否则压完仍然贴着水位，
 * 每轮都触发一次压缩却永远压不下去。
 */
function keepRecentBudget(policy: CompactionPolicy, window: number): number {
  const byWindow = Math.round(window * policy.keepRecentRatio);
  const clamped = Math.min(
    policy.keepRecentMaxTokens,
    Math.max(policy.keepRecentMinTokens, byWindow),
  );
  const trigger = window * policy.compactRatio;
  return Math.max(1, Math.min(clamped, Math.floor(trigger * policy.keepRecentCapRatio)));
}

/**
 * 失败 / 中断留下的 assistant 空壳：没有内容，也不带 toolCall。
 * 保留区不能只由这类块构成——它们等于把可用历史全扔掉，只留一条模型会忽略的空消息。
 */
function isDeadBlock(block: ContextBlock): boolean {
  const first = block.messages[0];
  if (first?.role !== 'assistant') return false;
  if (first.stopReason !== 'aborted' && first.stopReason !== 'error') return false;
  const content = (first as { content?: unknown }).content;
  if (!Array.isArray(content)) return false;
  return content.every((item) => (item as { type?: string } | null)?.type !== 'toolCall');
}

/** 从尾部往回累计，返回保留区首块的下标。 */
function firstKeptIndex(blocks: readonly ContextBlock[], budget: number): number {
  let index = Math.max(0, blocks.length - 1);
  let accumulated = blocks[index]?.tokens ?? 0;
  while (index > 0 && accumulated < budget) {
    index -= 1;
    accumulated += blocks[index]?.tokens ?? 0;
  }
  while (index > 0 && blocks.slice(index).every(isDeadBlock)) index -= 1;
  return index;
}

/**
 * 只做纯计算：这次该不该压、压到哪一条。
 * 真正的模型调用、重试、冷却后的落盘在 ContextRunner / Compactor 里。
 */
export function buildPlan(input: BuildPlanInput): ContextPlan {
  const policy = input.policy ?? DEFAULT_COMPACTION_POLICY;
  const now = input.now ?? Date.now();
  const latest = input.checkpoints[input.checkpoints.length - 1];
  const covered = Math.max(0, latest?.coveredTranscriptCount ?? 0);
  const { body, blocks } = splitMessages(input.messages);
  // 注意：占比要用“这次真正发给模型的消息”算。压缩后 transcript 仍是全量，
  // 拿全量算会让每一轮都显示 90%，从而误判成还需要压缩。
  const toolTokens = Math.max(0, input.toolTokens ?? 0);
  const beforeTokens = contextTokens(input.contextMessages ?? input.messages, latest, toolTokens);
  const ratio = input.window > 0 ? beforeTokens / input.window : 0;

  const keptFrom = blocks[firstKeptIndex(blocks, keepRecentBudget(policy, input.window))];
  const candidate = Math.max(covered, keptFrom?.start ?? body.length);
  // 用户消息永远保留，所以它们不贡献“可释放 token”；只算 assistant/tool 块。
  const removableTokens = blocks
    .filter((block) => block.role !== 'user' && block.end <= candidate && block.end > covered)
    .reduce((total, block) => total + block.tokens, 0);
  const savingsTokens = Math.max(0, removableTokens - SUMMARY_TOKEN_ESTIMATE);

  const noNewRange = candidate <= covered || removableTokens === 0;
  const base = {
    toolTokens,
    blocks,
    previousCoveredCount: covered,
    coveredCount: candidate,
    beforeTokens,
    savingsTokens,
  };

  if (ratio >= policy.stopRatio) {
    return { ...base, action: { kind: 'stop', reason: 'context' } };
  }
  if (ratio < policy.compactRatio || noNewRange) {
    return { ...base, action: { kind: 'ok' } };
  }
  if (savingsTokens < input.window * policy.minSavingsRatio) {
    return { ...base, action: { kind: 'offload' } };
  }
  if ((input.failCount ?? 0) >= 2) {
    return { ...base, action: { kind: 'offload' } };
  }
  if (input.lastCompactAt && now - input.lastCompactAt < policy.cooldownMs) {
    return { ...base, action: { kind: 'ok' } };
  }

  const action: ContextAction = { kind: 'compact' };
  return { ...base, action };
}

function summaryMessage(checkpoint: ContextCheckpoint): AgentMessage {
  return {
    role: 'system',
    content: renderWorkingMemory(checkpoint.workingMemory),
    timestamp: Date.now(),
  };
}

/**
 * 重建“这一次发给模型”的消息：跳过已覆盖的 assistant/tool 块，插入一次摘要，
 * 用户消息和未覆盖的尾部原样保留。
 */
export function buildRequestMessages(
  messages: readonly AgentMessage[],
  checkpoint?: ContextCheckpoint | null,
): AgentMessage[] {
  if (!checkpoint || checkpoint.coveredTranscriptCount <= 0) return [...messages];

  const { leadingSystem, blocks } = splitMessages(messages);
  const out: AgentMessage[] = [...leadingSystem];
  let summaryInserted = false;

  for (const block of blocks) {
    if (block.role === 'user') {
      out.push(...block.messages);
      continue;
    }
    if (block.end <= checkpoint.coveredTranscriptCount) {
      if (!summaryInserted) {
        out.push(summaryMessage(checkpoint));
        summaryInserted = true;
      }
      continue;
    }
    out.push(...block.messages);
  }

  // 极端情况：被覆盖的全是 user 块（理论上不会，因为 user 不摘要）。
  if (!summaryInserted) out.splice(leadingSystem.length, 0, summaryMessage(checkpoint));
  return out;
}
