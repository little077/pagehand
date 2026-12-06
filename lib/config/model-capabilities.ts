/**
 * 模型上下文窗口的本地能力表。
 *
 * 多数 OpenAI 兼容端点不返回可靠的 context_length，所以这里按 modelId 前缀给一个
 * **保守下限**：宁可提前收尾，也不要等请求报 context_length_exceeded。
 * 用户在设置里显式填写的值优先于这张表。
 */

import { MAX_CONTEXT_WINDOW, MIN_CONTEXT_WINDOW } from '@/lib/agent/budget';

export const FALLBACK_CONTEXT_WINDOW = 128_000;

export interface ModelCapability {
  pattern: RegExp;
  contextWindow: number;
}

/** 顺序敏感：先匹配到的先生效，所以更具体的前缀要排在前面。 */
export const MODEL_CAPABILITIES: readonly ModelCapability[] = [
  // V4 一代（含 API 别名 deepseek-flash）官方标称 1M 窗口；老款 V3/R1 仍是 64K，不能共用一条。
  { pattern: /^deepseek-(v4|flash)/i, contextWindow: 1_000_000 },
  // 老款 DeepSeek API（chat / reasoner / v3）常见 64K，作为保守兜底。
  { pattern: /^deepseek/i, contextWindow: 64_000 },
  { pattern: /^claude/i, contextWindow: 200_000 },
  { pattern: /^gpt-4\.1/i, contextWindow: 1_000_000 },
  { pattern: /^gpt-4o|^gpt-4-turbo|^gpt-4/i, contextWindow: 128_000 },
  { pattern: /^o[134](?:-|$)/i, contextWindow: 200_000 },
  { pattern: /^gemini/i, contextWindow: 1_000_000 },
  { pattern: /^qwen-long/i, contextWindow: 1_000_000 },
  { pattern: /^qwen|^qwq/i, contextWindow: 128_000 },
  { pattern: /^glm/i, contextWindow: 128_000 },
  { pattern: /^kimi|^moonshot/i, contextWindow: 128_000 },
];

export function contextWindowFor(modelId: string): number {
  const id = modelId.trim();
  if (!id) return FALLBACK_CONTEXT_WINDOW;
  return (
    MODEL_CAPABILITIES.find((capability) => capability.pattern.test(id))?.contextWindow ??
    FALLBACK_CONTEXT_WINDOW
  );
}

/** 用户覆盖优先；非法值（太小或非数字）回落能力表，不因为填错就放行超长请求。 */
export function resolveContextWindow(input: { modelId: string; override?: unknown }): number {
  const override = input.override;
  if (typeof override === 'number' && Number.isFinite(override)) {
    const rounded = Math.round(override);
    if (rounded >= MIN_CONTEXT_WINDOW && rounded <= MAX_CONTEXT_WINDOW) return rounded;
  }
  return contextWindowFor(input.modelId);
}
