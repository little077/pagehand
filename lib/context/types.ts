import type { AgentMessage } from '@earendil-works/pi-agent-core';

export type ContextSegmentKind =
  | 'system'
  | 'user'
  | 'assistant'
  | 'tool'
  | 'tools'
  | 'thinking'
  | 'summary'
  | 'image';

export interface ContextSegment {
  kind: ContextSegmentKind;
  label: string;
  tokens: number;
  ratio: number;
  /** 这个分段里有多少条消息 / 多少次工具调用。 */
  items?: number;
  note?: string;
}

export type ContextSnapshotState =
  | 'ok'
  | 'near'
  | 'compacting'
  | 'compacted'
  | 'degraded'
  | 'exhausted';

export interface ContextSnapshot {
  /** 判定压缩用的窗口：模型声明值，用户可在设置里覆盖。 */
  window: number;
  used: number;
  ratio: number;
  source: 'actual' | 'estimate';
  segments: ContextSegment[];
  /** 判定阈值，与 policy 同源，UI 的刻度线据此绘制。 */
  thresholds: { compact: number; stop: number };
  checkpoint?: {
    id: string;
    count: number;
    before: number;
    after: number;
    at: number;
    degraded: boolean;
  };
  state: ContextSnapshotState;
  /** 当前用户任务内成功的自动压缩次数，不含手动压缩。 */
  compactionCount: number;
}

export interface WorkingMemory {
  version: 1;
  goal: string;
  constraints: string[];
  page?: { url: string; title: string };
  facts: Array<{ text: string; evidence: string }>;
  completed: Array<{ action: string; result: string; verified: boolean }>;
  pending: string[];
  errors: Array<{ what: string; avoid: string }>;
  sideEffects: Array<{ action: string; target: string; verified: boolean }>;
  nextStep: string;
  doNotRepeat: string[];
  openQuestions: string[];
  episode: string;
  refs: string[];
}

export interface ContextCheckpoint {
  id: string;
  createdAt: number;
  /** 完整 transcript（去掉开头 system）里被覆盖到的消息条数。 */
  coveredTranscriptCount: number;
  beforeTokens: number;
  afterTokens: number;
  workingMemory: WorkingMemory;
  /** true 表示走了规则摘要，不是模型摘要。 */
  degraded: boolean;
  modelId?: string;
  promptVersion: 1;
}

export type ContextAction =
  | { kind: 'ok' }
  | { kind: 'offload' }
  | { kind: 'compact' }
  | { kind: 'stop'; reason: 'context' };

export interface ContextBlock {
  id: string;
  role: 'system' | 'user' | 'assistant' | 'tool';
  /** 在 body（去掉开头 system 后的消息）里的起点，含。 */
  start: number;
  /** 终点，不含。 */
  end: number;
  messages: AgentMessage[];
  tokens: number;
}

export interface ContextPlan {
  toolTokens: number;
  action: ContextAction;
  blocks: ContextBlock[];
  /** 上一次 checkpoint 已经覆盖到的 body 消息条数。 */
  previousCoveredCount: number;
  /** 要覆盖到的 body 消息条数；0 表示不覆盖。 */
  coveredCount: number;
  beforeTokens: number;
  savingsTokens: number;
}

export type ContextTraceEventKind =
  | 'estimate'
  | 'compact_start'
  | 'compact_ok'
  | 'compact_fail'
  | 'offload'
  | 'degrade'
  | 'exhausted'
  | 'manual';

export interface ContextTraceEvent {
  at: number;
  kind: ContextTraceEventKind;
  beforeTokens: number;
  afterTokens: number;
  window: number;
  ratio: number;
  blocks: number;
  durationMs?: number;
  degradeLevel?: 'L1' | 'L2' | 'L3';
  errorCode?: string;
  artifactId?: string;
}

export interface CompactionPolicy {
  /** 软阈值：超过就开始考虑压缩。 */
  compactRatio: number;
  /** 硬停：超过就停止本轮。 */
  stopRatio: number;
  /** 压缩后保留区的目标预算，按窗口比例算，再钳到下面两个绝对值之间。 */
  keepRecentRatio: number;
  /** 保留区下限：太小时一条大工具结果就能把整块保留区挤爆。 */
  keepRecentMinTokens: number;
  /** 保留区上限：大窗口下不能每轮都拖着几十万 token 反复重发。 */
  keepRecentMaxTokens: number;
  /** 保留区不得超过触发线的这个比例，否则压缩等于白压一次。 */
  keepRecentCapRatio: number;
  /** 预计释放不到窗口的这个比例，就不值得调用模型。 */
  minSavingsRatio: number;
  /** 同一轮任务内两次自动压缩之间的冷却时间。 */
  cooldownMs: number;
  /** 每轮用户任务最多成功自动压缩几次，自动续写不重置。 */
  maxCompactionsPerRun: number;
  /** 单次摘要输入上限。 */
  maxSummaryInputTokens: number;
}

export const DEFAULT_COMPACTION_POLICY: CompactionPolicy = {
  compactRatio: 0.7,
  stopRatio: 0.95,
  keepRecentRatio: 0.2,
  keepRecentMinTokens: 8_000,
  keepRecentMaxTokens: 64_000,
  keepRecentCapRatio: 0.5,
  minSavingsRatio: 0.15,
  cooldownMs: 60_000,
  maxCompactionsPerRun: 3,
  maxSummaryInputTokens: 120_000,
};
