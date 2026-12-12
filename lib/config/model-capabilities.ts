/**
 * 模型能力的本地表：上下文窗口与单次输出上限。
 *
 * 多数 OpenAI 兼容端点既不返回可靠的 context_length，也不返回 max_output，
 * 所以这里按 modelId 前缀给一套**保守下限**：宁可提前收尾，也不要等请求报
 * context_length_exceeded。数值取自依赖库自带的模型目录（@earendil-works/pi-ai
 * 的 providers/data/*.json），同一 pattern 下取其中最小的一档，避免对弱端点越界。
 * 用户在设置里显式填写的值优先于这张表。
 */

export const FALLBACK_CONTEXT_WINDOW = 128_000;

/** 未知模型的输出上限兜底：低于已知现代模型的最小档（glm-5 = 16,384）。 */
export const FALLBACK_MAX_OUTPUT = 16_384;

/** 用户手填上下文的合法区间；超出就回落能力表，不因为填错放行超长请求。 */
export const MIN_CONTEXT_WINDOW = 8_000;
export const MAX_CONTEXT_WINDOW = 2_000_000;

/** 用户手填输出上限的合法区间。下限保证至少能写完一次工具调用。 */
export const MIN_MAX_OUTPUT = 1_024;
export const MAX_MAX_OUTPUT = 1_048_576;

export interface ModelCapability {
  pattern: RegExp;
  contextWindow: number;
  maxOutput: number;
}

/** 顺序敏感：先匹配到的先生效，所以更具体的前缀要排在前面。 */
export const MODEL_CAPABILITIES: readonly ModelCapability[] = [
  // V4 一代（含 API 别名 deepseek-flash）官方标称 1M 窗口；老款 V3/R1 仍是 64K，不能共用一条。
  { pattern: /^deepseek-(v4|flash)/i, contextWindow: 1_000_000, maxOutput: 384_000 },
  // 老款 DeepSeek API（chat / reasoner / v3）常态 64K，作为保守兜底。
  { pattern: /^deepseek/i, contextWindow: 64_000, maxOutput: 65_536 },
  { pattern: /^claude/i, contextWindow: 200_000, maxOutput: 64_000 },
  { pattern: /^gpt-4\.1/i, contextWindow: 1_000_000, maxOutput: 32_768 },
  // 这一族跨度很大（gpt-4-turbo 4,096 / gpt-4 8,192 / gpt-4o 16,384），取中间值：
  // 低于 gpt-4o 的真实上限，也不会像取最小值那样把现状倒退到 4,096。
  { pattern: /^gpt-4o|^gpt-4-turbo|^gpt-4/i, contextWindow: 128_000, maxOutput: 8_192 },
  { pattern: /^o[134](?:-|$)/i, contextWindow: 200_000, maxOutput: 100_000 },
  { pattern: /^gemini/i, contextWindow: 1_000_000, maxOutput: 32_768 },
  { pattern: /^qwen-long/i, contextWindow: 1_000_000, maxOutput: 65_536 },
  { pattern: /^qwen|^qwq/i, contextWindow: 128_000, maxOutput: 65_536 },
  { pattern: /^glm/i, contextWindow: 128_000, maxOutput: 16_384 },
  { pattern: /^kimi|^moonshot/i, contextWindow: 128_000, maxOutput: 98_304 },
];

/** 按模型名找能力行；空名或未登记返回 null，由调用方按字段回落。 */
function capabilityFor(modelId: string): ModelCapability | null {
  const id = modelId.trim();
  if (!id) return null;
  return MODEL_CAPABILITIES.find((capability) => capability.pattern.test(id)) ?? null;
}

export function contextWindowFor(modelId: string): number {
  return capabilityFor(modelId)?.contextWindow ?? FALLBACK_CONTEXT_WINDOW;
}

/**
 * 单次请求允许模型输出的最大 token。思考与正文共用这一份额度，
 * 所以它同时也是「模型有没有空间把工具调用写完」的上限。
 */
export function maxOutputFor(modelId: string): number {
  return capabilityFor(modelId)?.maxOutput ?? FALLBACK_MAX_OUTPUT;
}

/** 用户覆盖优先；非法值（太小或非数字）回落能力表，不因为填错就放行超长请求。 */
export function resolveContextWindow(input: { modelId: string; override?: unknown }): number {
  return normalizeContextWindow(input.override) ?? contextWindowFor(input.modelId);
}

/** 输出上限同样以用户填写为准；填错就回落能力表，不直接放行。 */
export function resolveMaxOutputTokens(input: { modelId: string; override?: unknown }): number {
  return normalizeMaxOutputTokens(input.override) ?? maxOutputFor(input.modelId);
}

/** 把用户填的窗口值收敛到合法区间；非法返回 null，由调用方决定回落。 */
export function normalizeContextWindow(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < MIN_CONTEXT_WINDOW || rounded > MAX_CONTEXT_WINDOW) return null;
  return rounded;
}

/** 把用户填的输出上限收敛到合法区间；非法返回 null。 */
export function normalizeMaxOutputTokens(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < MIN_MAX_OUTPUT || rounded > MAX_MAX_OUTPUT) return null;
  return rounded;
}
