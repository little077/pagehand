/**
 * 一轮任务的资源上限与判定。
 *
 * 这里只有纯数据和纯函数：给定预算快照与当前时间，返回「继续 / 收尾 / 停」。
 * 计数、定时器和 abort 在 budget-runner.ts，两边各自单测。
 */

export type BudgetPreset = 'fast' | 'standard' | 'deep';

export type StopReason = 'completed' | 'budget_exceeded' | 'stuck' | 'aborted' | 'error';

/** 预算停下的具体原因，用来区分文案和归因。 */
export type BudgetStopDetail = 'calls' | 'tokens' | 'time' | 'context';

export interface BudgetLimits {
  maxCalls: number;
  maxTokens: number;
  maxMs: number;
}

/** 任何档位都不能突破的硬上限：防止配置错误或异常会话把预算拉到无限。 */
export const HARD_LIMITS: BudgetLimits = {
  maxCalls: 120,
  maxTokens: 3_000_000,
  maxMs: 15 * 60_000,
};

/**
 * 三档产品预设。数值来自评测：01/03/04/05 都在 7 步以内，06 最好一轮是 29 步、
 * 70 万 token，所以标准档刚好放行；06 第一轮 85 步、405 万 token，任何档位都该被砍。
 */
export const BUDGET_PRESETS: Record<BudgetPreset, BudgetLimits> = {
  // 快速档任务短、上下文小，实测每次调用约 1.86 万 token；16 × 1.86 万 ≈ 29.8 万。
  fast: { maxCalls: 16, maxTokens: 300_000, maxMs: 90_000 },
  // 标准档按 06 长任务实测每次调用约 2.2 万 token 反推：32 × 2.2 万 ≈ 70 万。
  // 40 次会是 88 万，token 必然先触发，用户看到的「40 次」就成了假话。
  standard: { maxCalls: 32, maxTokens: 800_000, maxMs: 180_000 },
  // 深度档同一口径：64 × 2.2 万 ≈ 141 万，给路径抖动留余量。
  deep: { maxCalls: 64, maxTokens: 1_500_000, maxMs: 480_000 },
};

export const DEFAULT_BUDGET_PRESET: BudgetPreset = 'standard';

export const BUDGET_PRESET_OPTIONS: { value: BudgetPreset; label: string; hint: string }[] = [
  { value: 'fast', label: '快速', hint: '16 步 · 30 万 token · 90 秒' },
  { value: 'standard', label: '标准', hint: '32 步 · 80 万 token · 3 分钟' },
  { value: 'deep', label: '深度', hint: '64 步 · 150 万 token · 8 分钟' },
];

/** 用到这个比例时提示模型收尾；此时还剩 20% 额度，够它把结论说完。 */
export const SOFT_LANDING_RATIO = 0.8;

export const CONTEXT_SOFT_RATIO = 0.8;
export const CONTEXT_STOP_RATIO = 0.95;

export const MIN_CONTEXT_WINDOW = 8_000;
export const MAX_CONTEXT_WINDOW = 2_000_000;

export function isBudgetPreset(value: unknown): value is BudgetPreset {
  return value === 'fast' || value === 'standard' || value === 'deep';
}

function clampLimit(value: number, hard: number): number {
  if (!Number.isFinite(value) || value <= 0) return hard;
  return Math.min(Math.round(value), hard);
}

/** 档位解析：非法值回落标准档，逐项夹到硬上限。 */
export function resolveBudgetLimits(preset?: unknown): BudgetLimits {
  const key = isBudgetPreset(preset) ? preset : DEFAULT_BUDGET_PRESET;
  const base = BUDGET_PRESETS[key];
  return {
    maxCalls: clampLimit(base.maxCalls, HARD_LIMITS.maxCalls),
    maxTokens: clampLimit(base.maxTokens, HARD_LIMITS.maxTokens),
    maxMs: clampLimit(base.maxMs, HARD_LIMITS.maxMs),
  };
}

/** 模型一次请求的用量；字段缺失按 0 处理，不同供应商口径不一致。 */
export interface UsageLike {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  totalTokens?: number;
}

export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

export function usageTotals(usage: UsageLike): UsageTotals {
  const input = Math.max(0, Math.round(usage.input ?? 0));
  const output = Math.max(0, Math.round(usage.output ?? 0));
  const cacheRead = Math.max(0, Math.round(usage.cacheRead ?? 0));
  const cacheWrite = Math.max(0, Math.round(usage.cacheWrite ?? 0));
  const total =
    usage.totalTokens && usage.totalTokens > 0
      ? Math.round(usage.totalTokens)
      : input + output + cacheRead + cacheWrite;
  return { input, output, cacheRead, cacheWrite, total };
}

export interface RunBudget extends BudgetLimits {
  preset: BudgetPreset;
  /** 已放行的工具调用次数。 */
  calls: number;
  /** 累计 totalTokens（含缓存命中），代表上下文被回放了多少。 */
  tokens: number;
  cacheRead: number;
  startedAt: number;
  /** 已经提示过收尾，软着陆只发一次。 */
  softWarned: boolean;
  contextWindow: number;
  /** 上一次请求的完整 prompt 规模，用来估算下一次会不会撑爆窗口。 */
  lastInputTokens: number;
  /** 等用户回答问题/授权时暂停计时，这段不算进预算。 */
  pausedAt: number | null;
  pausedMs: number;
}

export function createRunBudget(input: {
  preset?: unknown;
  contextWindow: number;
  at?: number;
}): RunBudget {
  const limits = resolveBudgetLimits(input.preset);
  const key = isBudgetPreset(input.preset) ? input.preset : DEFAULT_BUDGET_PRESET;
  return {
    ...limits,
    preset: key,
    calls: 0,
    tokens: 0,
    cacheRead: 0,
    startedAt: input.at ?? Date.now(),
    softWarned: false,
    contextWindow: normalizeContextWindow(input.contextWindow) ?? 128_000,
    lastInputTokens: 0,
    pausedAt: null,
    pausedMs: 0,
  };
}

export function normalizeContextWindow(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  if (rounded < MIN_CONTEXT_WINDOW || rounded > MAX_CONTEXT_WINDOW) return null;
  return rounded;
}

/** 有效耗时：总时长减去等用户回答的时间。 */
export function activeElapsed(budget: RunBudget, now: number): number {
  const paused = budget.pausedAt === null ? 0 : Math.max(0, now - budget.pausedAt);
  return Math.max(0, now - budget.startedAt - budget.pausedMs - paused);
}

export function pauseBudget(budget: RunBudget, now: number): void {
  if (budget.pausedAt !== null) return;
  budget.pausedAt = now;
}

export function resumeBudget(budget: RunBudget, now: number): void {
  if (budget.pausedAt === null) return;
  budget.pausedMs += Math.max(0, now - budget.pausedAt);
  budget.pausedAt = null;
}

/** 三个维度里用得最满的那个，用于进度条。 */
export function budgetUsageRatio(budget: RunBudget, now: number): number {
  return Math.max(
    budget.calls / budget.maxCalls,
    budget.tokens / budget.maxTokens,
    activeElapsed(budget, now) / budget.maxMs,
  );
}

export type BudgetVerdict =
  | { kind: 'ok' }
  | { kind: 'soft' }
  | { kind: 'stop'; reason: 'budget_exceeded'; detail: BudgetStopDetail };

/** 绝对预算：与模型无关，换哪个模型都花这么多钱、这么久。 */
export function judgeBudget(budget: RunBudget, now: number): BudgetVerdict {
  if (budget.calls >= budget.maxCalls) {
    return { kind: 'stop', reason: 'budget_exceeded', detail: 'calls' };
  }
  if (budget.tokens >= budget.maxTokens) {
    return { kind: 'stop', reason: 'budget_exceeded', detail: 'tokens' };
  }
  if (activeElapsed(budget, now) >= budget.maxMs) {
    return { kind: 'stop', reason: 'budget_exceeded', detail: 'time' };
  }
  if (budgetUsageRatio(budget, now) >= SOFT_LANDING_RATIO && !budget.softWarned) {
    return { kind: 'soft' };
  }
  return { kind: 'ok' };
}

/** 上下文压力：按比例判，32k 和 1M 窗口差 30 倍，不能用绝对数。 */
export function judgeContext(budget: RunBudget, projectedInput?: number): BudgetVerdict {
  if (budget.contextWindow <= 0) return { kind: 'ok' };
  const projected = projectedInput ?? budget.lastInputTokens;
  const ratio = projected / budget.contextWindow;
  if (ratio >= CONTEXT_STOP_RATIO) {
    return { kind: 'stop', reason: 'budget_exceeded', detail: 'context' };
  }
  if (ratio >= CONTEXT_SOFT_RATIO && !budget.softWarned) {
    return { kind: 'soft' };
  }
  return { kind: 'ok' };
}

export function judge(budget: RunBudget, now: number): BudgetVerdict {
  const absolute = judgeBudget(budget, now);
  if (absolute.kind !== 'ok') return absolute;
  return judgeContext(budget);
}

/** 累计一次模型响应的用量。 */
export function recordUsage(budget: RunBudget, usage: UsageLike): void {
  const totals = usageTotals(usage);
  budget.tokens += totals.total;
  budget.cacheRead += totals.cacheRead;
  budget.lastInputTokens = totals.input + totals.cacheRead + totals.cacheWrite;
}

export interface BudgetSnapshot {
  preset: BudgetPreset;
  maxCalls: number;
  maxTokens: number;
  maxMs: number;
  calls: number;
  tokens: number;
  /** 累计 token 里有多少是前缀缓存命中；成本远低于新输入。 */
  cacheRead: number;
  /** 上一次请求的输入占模型窗口的比例，用来提前显示上下文压力。 */
  contextRatio: number;
  elapsedMs: number;
  soft: boolean;
}

export function snapshotBudget(budget: RunBudget, now: number): BudgetSnapshot {
  return {
    preset: budget.preset,
    maxCalls: budget.maxCalls,
    maxTokens: budget.maxTokens,
    maxMs: budget.maxMs,
    calls: budget.calls,
    tokens: budget.tokens,
    cacheRead: budget.cacheRead,
    contextRatio:
      budget.contextWindow > 0 ? Math.min(1, budget.lastInputTokens / budget.contextWindow) : 0,
    elapsedMs: activeElapsed(budget, now),
    soft: budget.softWarned,
  };
}

export interface RunStopInfo {
  reason: StopReason;
  detail?: BudgetStopDetail;
  calls: number;
  tokens: number;
  cacheRead: number;
  elapsedMs: number;
}

export function formatTokenCount(value: number): string {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  return `${Math.round(value)}`;
}

export function softLandingNote(budget: RunBudget): string {
  const contextRatio = budget.contextWindow > 0 ? budget.lastInputTokens / budget.contextWindow : 0;
  const contextPart =
    contextRatio >= CONTEXT_SOFT_RATIO
      ? `，上下文已占窗口的 ${Math.round(contextRatio * 100)}%`
      : '';
  return `[预算] 本轮已用 ${budget.calls}/${budget.maxCalls} 步、${formatTokenCount(
    budget.tokens,
  )} token${contextPart}。请开始收尾：先说明已经完成了什么、还差什么，再决定是否继续；不要开新方向。`;
}

export function budgetStopMessage(detail: BudgetStopDetail, budget: RunBudget): string {
  const reason =
    detail === 'calls'
      ? `本轮工具调用已达上限（${budget.maxCalls} 步）`
      : detail === 'tokens'
        ? `本轮 token 预算已用尽（${formatTokenCount(budget.maxTokens)}）`
        : detail === 'time'
          ? `本轮已运行超过 ${Math.round(budget.maxMs / 1000)} 秒`
          : `上下文已接近模型窗口上限（${formatTokenCount(budget.contextWindow)}）`;
  return `${reason}，不再执行新工具。请直接给出最终结论，说明完成了什么、没完成什么。`;
}
