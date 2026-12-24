import type { Model } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';
import { toPiModel } from '@/lib/agent/model';
import type { ProviderConfig } from '@/lib/ipc/protocol';
import {
  buildExtractPrompt,
  buildOrganizePrompt,
  type MemoryRunDigest,
  normalizeAutoOps,
  parseAutoOps,
} from './auto';
import { applyMemoryOps } from './auto-apply';
import { listMemories } from './store';
import { MEMORY_EXTRACT_MAX_OPS, MEMORY_ORGANIZE_MAX_OPS, type MemoryLogEntry } from './types';

const streams = openAICompletionsApi();
const AUTO_CALL_TIMEOUT_MS = 30_000;
const EXTRACT_MAX_TOKENS = 1_200;
const ORGANIZE_MAX_TOKENS = 1_500;

/** 后台自动调用：走用户自己的 BYOK 配置，不经过 Agent 循环，不产生工具事件。 */
async function callAutoModel(input: {
  config: ProviderConfig;
  model?: Model<'openai-completions'>;
  system: string;
  user: string;
  maxTokens: number;
  sessionId?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (input.signal?.aborted) controller.abort();
  input.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), AUTO_CALL_TIMEOUT_MS);
  const model = input.model ?? toPiModel(input.config, input.sessionId);
  const context = normalizeContext({
    messages: [
      { role: 'system', content: input.system, timestamp: Date.now() },
      { role: 'user', content: input.user, timestamp: Date.now() },
    ],
  });
  try {
    const stream = streams.streamSimple(model, context, {
      apiKey: input.config.apiKey,
      signal: controller.signal,
      temperature: 0,
      maxTokens: input.maxTokens,
    });
    const message = await stream.result();
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
      throw new Error(message.errorMessage ?? '自动提炼模型调用失败');
    }
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim();
    if (!text) throw new Error('自动提炼模型返回空内容');
    return text;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onAbort);
  }
}

interface AutoExtractResult {
  log: MemoryLogEntry | null;
}

/**
 * 一轮任务完成后的自动提炼：带上当前记忆清单，让模型输出 add/update/merge/disable，
 * 校验后自动应用（不弹确认卡）。模型调用或解析失败时抛错，由调用方吞掉并记 trace。
 */
export async function runMemoryAutoExtract(input: {
  config: ProviderConfig;
  sessionId?: string;
  digest: MemoryRunDigest;
  signal?: AbortSignal;
  now?: number;
}): Promise<AutoExtractResult> {
  const memories = await listMemories();
  const { system, user } = buildExtractPrompt({ digest: input.digest, memories });
  const text = await callAutoModel({
    config: input.config,
    system,
    user,
    maxTokens: EXTRACT_MAX_TOKENS,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    signal: input.signal,
  });
  const rawOps = parseAutoOps(text);
  if (!rawOps) return { log: null };
  const ops = normalizeAutoOps(rawOps, memories, {
    allowAdd: true,
    maxOps: MEMORY_EXTRACT_MAX_OPS,
  });
  const log = await applyMemoryOps(ops, {
    kind: 'extract',
    sessionId: input.sessionId,
    now: input.now,
  });
  return { log };
}

export interface AutoOrganizeResult {
  ok: boolean;
  message: string;
  log: MemoryLogEntry | null;
}

/** 设置页「立即整理」：让模型通读全部启用记忆，输出 merge/update/disable 并自动应用。 */
export async function runMemoryOrganize(input: {
  config: ProviderConfig;
  signal?: AbortSignal;
  now?: number;
}): Promise<AutoOrganizeResult> {
  const memories = await listMemories();
  const enabled = memories.filter((memory) => memory.enabled);
  if (memories.length === 0) {
    return { ok: true, message: '还没有记忆可整理。', log: null };
  }
  if (enabled.length < 2) {
    return { ok: true, message: '启用的记忆少于 2 条，暂时不需要整理。', log: null };
  }
  const { system, user } = buildOrganizePrompt(memories);
  const text = await callAutoModel({
    config: input.config,
    system,
    user,
    maxTokens: ORGANIZE_MAX_TOKENS,
    signal: input.signal,
  });
  const rawOps = parseAutoOps(text);
  if (!rawOps) {
    return { ok: true, message: '模型没有给出可用的整理结果，记忆保持不变。', log: null };
  }
  const ops = normalizeAutoOps(rawOps, memories, {
    allowAdd: false,
    maxOps: MEMORY_ORGANIZE_MAX_OPS,
  });
  const log = await applyMemoryOps(ops, { kind: 'organize', now: input.now });
  if (!log) return { ok: true, message: '没有发现需要合并或停用的记忆。', log: null };
  return { ok: true, message: `整理完成：${log.summary}`, log };
}
