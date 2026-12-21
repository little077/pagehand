import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { Model } from '@earendil-works/pi-ai';
import { renderArchiveText } from './archive';
import { contextTokens } from './estimate';
import { buildRequestMessages } from './plan';
import { summarizeWithModel } from './summary';
import type {
  CompactionPolicy,
  ContextBlock,
  ContextCheckpoint,
  ContextPlan,
  WorkingMemory,
} from './types';
import {
  deterministicWorkingMemory,
  emptyWorkingMemory,
  MAX_WORKING_MEMORY_TOKENS,
  mergeWorkingMemory,
  parseWorkingMemory,
  workingMemoryTokens,
} from './working-memory';

export interface CompactionResult {
  checkpoint: ContextCheckpoint;
  usageTokens: number;
}

function finish(input: {
  messages: readonly AgentMessage[];
  plan: ContextPlan;
  memory: WorkingMemory;
  degraded: boolean;
  modelId: string;
}): ContextCheckpoint {
  const checkpoint: ContextCheckpoint = {
    id: `cp-${crypto.randomUUID()}`,
    createdAt: Date.now(),
    coveredTranscriptCount: input.plan.coveredCount,
    beforeTokens: input.plan.beforeTokens,
    afterTokens: 0,
    workingMemory: input.memory,
    degraded: input.degraded,
    modelId: input.modelId,
    promptVersion: 1,
  };
  checkpoint.afterTokens = contextTokens(
    buildRequestMessages(input.messages, checkpoint),
    checkpoint,
    input.plan.toolTokens,
  );
  return checkpoint;
}

/** 归档引用和事实共用一张短名单；多到看不清就等于没有。 */
const MAX_ARCHIVE_REFS = 8;

/**
 * 先把原文存到能回读的位置，再让模型写摘要。
 * 归档失败不影响压缩：摘要仍然可用，只是这段原文找不回来。
 */
async function archiveBlocks(
  archive: ((text: string) => Promise<string[]>) | undefined,
  blocks: readonly ContextBlock[],
): Promise<string[]> {
  if (!archive || blocks.length === 0) return [];
  const text = renderArchiveText(blocks);
  if (!text.trim()) return [];
  try {
    return (await archive(text)).slice(0, MAX_ARCHIVE_REFS);
  } catch {
    return [];
  }
}

function withArchiveRefs(memory: WorkingMemory, refs: string[]): WorkingMemory {
  if (refs.length === 0) return memory;
  return { ...memory, refs: [...memory.refs, ...refs].slice(-MAX_ARCHIVE_REFS) };
}

/**
 * 先试 L0 模型摘要；失败就 L1 规则摘要。
 * 这里不负责重试冷却和单飞，那些在 ContextRunner 里，避免一个函数同时管三件事。
 */
export async function compact(input: {
  messages: readonly AgentMessage[];
  plan: ContextPlan;
  previous: WorkingMemory | null;
  page?: { url: string; title: string } | null;
  model: Model<'openai-completions'>;
  apiKey: string;
  policy: CompactionPolicy;
  /** 连续失败后跳过模型摘要，直接走 L1。 */
  skipLlm?: boolean;
  /** 把这次压掉的原文存到可回读的位置，返回给模型的引用（通常是会话文件路径）。 */
  archive?: (text: string) => Promise<string[]>;
  signal?: AbortSignal;
}): Promise<CompactionResult> {
  // 用户消息不写进摘要，但必须作为“上下文”喂给摘要器，否则它不知道目标和约束。
  // 只取“这次新增覆盖”的块；旧块已经在 previous working memory 里，重复喂会越压越贵。
  const blocks = input.plan.blocks.filter(
    (block) => block.end <= input.plan.coveredCount && block.end > input.plan.previousCoveredCount,
  );
  const previous = input.previous ?? emptyWorkingMemory();
  const evidenceIds = new Set(blocks.map((block) => block.id));
  const archiveRefs = await archiveBlocks(input.archive, blocks);

  if (blocks.length > 0 && !input.skipLlm && input.apiKey) {
    try {
      const summary = await summarizeWithModel({
        model: input.model,
        apiKey: input.apiKey,
        blocks,
        previous: input.previous,
        maxInputTokens: input.policy.maxSummaryInputTokens,
        ...(input.signal ? { signal: input.signal } : {}),
      });
      const parsed = parseWorkingMemory(summary.text, evidenceIds);
      const memory = withArchiveRefs(mergeWorkingMemory(previous, parsed), archiveRefs);
      return {
        checkpoint: finish({
          messages: input.messages,
          plan: input.plan,
          memory,
          degraded: false,
          modelId: input.model.id,
        }),
        usageTokens: summary.usage.totalTokens ?? 0,
      };
    } catch (error) {
      if (input.signal?.aborted) throw error;
      // 第一次失败后缩小输入再试一次；仍然失败就走规则摘要。
      try {
        const retryBlocks = blocks.slice(-2);
        const summary = await summarizeWithModel({
          model: input.model,
          apiKey: input.apiKey,
          blocks: retryBlocks,
          previous: input.previous,
          maxInputTokens: Math.min(input.policy.maxSummaryInputTokens, 32_000),
          ...(input.signal ? { signal: input.signal } : {}),
        });
        const retryIds = new Set(retryBlocks.map((block) => block.id));
        const parsed = parseWorkingMemory(summary.text, retryIds);
        return {
          checkpoint: finish({
            messages: input.messages,
            plan: input.plan,
            memory: withArchiveRefs(mergeWorkingMemory(previous, parsed), archiveRefs),
            degraded: false,
            modelId: input.model.id,
          }),
          usageTokens: summary.usage.totalTokens ?? 0,
        };
      } catch (retryError) {
        if (input.signal?.aborted) throw retryError;
      }
    }
  }

  const memory = withArchiveRefs(
    deterministicWorkingMemory({
      blocks,
      previous,
      ...(input.page ? { page: input.page } : {}),
    }),
    archiveRefs,
  );
  const checkpoint = finish({
    messages: input.messages,
    plan: input.plan,
    memory,
    degraded: true,
    modelId: input.model.id,
  });
  // 规则摘要也做个长度保护，避免极端情况下摘要本身超预算。
  if (workingMemoryTokens(memory) > MAX_WORKING_MEMORY_TOKENS) {
    checkpoint.workingMemory = {
      ...memory,
      facts: memory.facts.slice(-5),
      completed: memory.completed.slice(-5),
      episode: memory.episode.slice(0, 200),
    };
    checkpoint.afterTokens = contextTokens(
      buildRequestMessages(input.messages, checkpoint),
      checkpoint,
      input.plan.toolTokens,
    );
  }
  return { checkpoint, usageTokens: 0 };
}
