import type { AgentContext, AgentMessage } from '@earendil-works/pi-agent-core';
import type { Model } from '@earendil-works/pi-ai';
import { compact } from '@/lib/context/compactor';
import {
  buildContextSnapshot,
  contextTokens,
  type ToolTokenEstimate,
} from '@/lib/context/estimate';
import { buildPlan, buildRequestMessages } from '@/lib/context/plan';
import {
  type CompactionPolicy,
  type ContextCheckpoint,
  type ContextPlan,
  type ContextSnapshot,
  type ContextTraceEvent,
  type ContextTraceEventKind,
  DEFAULT_COMPACTION_POLICY,
  type WorkingMemory,
} from '@/lib/context/types';
import { setContextRatio } from '@/lib/tools/runtime';

export interface ContextRunnerOptions {
  getMessages: () => AgentMessage[];
  getCheckpoints: () => ContextCheckpoint[];
  addCheckpoint: (checkpoint: ContextCheckpoint) => void;
  getModel: () => Model<'openai-completions'> | null;
  getApiKey: () => string | undefined;
  getWindow: () => number;
  getPendingToolCalls: () => number;
  /** 请求里工具 schema 的体积；固定成本，不随对话变化。 */
  getTools?: () => ToolTokenEstimate | null;
  getPage?: () => { url: string; title: string } | null;
  emitSnapshot: (snapshot: ContextSnapshot) => void;
  emitCheckpoint: (checkpoint: ContextCheckpoint) => void;
  recordEvent: (event: ContextTraceEvent) => void;
  /**
   * 把“这次要压掉”的原文存到可回读的位置，返回写进工作记忆的引用。
   * 不接这条就是“摘要留下、原文丢弃”；接了之后摘要里会多一行路径。
   */
  archiveCovered?: (text: string) => Promise<string[]>;
  /** 压到硬顶仍放不下时调用；由 session 真正 abort，避免发出超窗请求。 */
  onExhausted?: () => void;
  policy?: CompactionPolicy;
}

/**
 * 上下文运行时的编排器：
 * - 每次 prepareRequest 重建请求上下文（跳过已覆盖 + 插一次摘要）
 * - 到水位时单飞调用 Compactor
 * - 失败冷却、次数上限、快照广播
 *
 * 它不直接持有 Agent，也不直接写 UI；只通过 options 里的回调接线。
 */
export class ContextRunner {
  private readonly policy: CompactionPolicy;
  private readonly options: ContextRunnerOptions;
  private running: Promise<ContextCheckpoint | null> | null = null;
  private lastCompactAt: number | null = null;
  private failCount = 0;
  private autoCompactionCount = 0;
  private lastSnapshot: ContextSnapshot | null = null;
  private lastRequestMessages: AgentMessage[] = [];

  constructor(options: ContextRunnerOptions) {
    this.options = options;
    this.policy = options.policy ?? DEFAULT_COMPACTION_POLICY;
  }

  snapshot(): ContextSnapshot | null {
    return this.lastSnapshot;
  }

  /** 新用户任务只重置自动压缩的限制，会话摘要和正在执行的压缩继续保留。 */
  startRun(): void {
    this.autoCompactionCount = 0;
    this.failCount = 0;
    this.lastCompactAt = null;
  }

  /** 每次 provider 请求前调用；永远不抛错，失败就退回上一次可用的上下文。 */
  async prepare(context: AgentContext, signal?: AbortSignal): Promise<AgentContext> {
    // 用户可能在手动压缩尚未完成时发送下一条消息。等检查点写入后再计算本轮上下文。
    if (this.running) {
      const pending = this.running;
      signal?.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        // 停止新任务只取消等待，不中断用户已经发起的手动压缩。
        const onAbort = () => reject(signal?.reason);
        signal?.addEventListener('abort', onAbort, { once: true });
        pending
          .then(() => resolve(), reject)
          .finally(() => signal?.removeEventListener('abort', onAbort));
      });
      signal?.throwIfAborted();
    }
    const messages = this.options.getMessages();
    if (messages.length === 0) return context;

    const checkpoints = this.options.getCheckpoints();
    const latest = checkpoints[checkpoints.length - 1];
    let requestMessages = buildRequestMessages(messages, latest);
    const plan = this.plan(messages, requestMessages);

    if (
      plan.action.kind === 'compact' &&
      this.autoCompactionCount < this.policy.maxCompactionsPerRun &&
      this.canCompact()
    ) {
      const startedAt = Date.now();
      this.record('compact_start', plan, plan.beforeTokens);
      this.emitSnapshot(requestMessages, 'compacting');

      try {
        this.running = this.runCompaction(plan, messages, signal);
        const checkpoint = await this.running;
        if (checkpoint) {
          this.options.addCheckpoint(checkpoint);
          requestMessages = buildRequestMessages(messages, checkpoint);
          this.autoCompactionCount += 1;
          this.lastCompactAt = Date.now();
          this.failCount = 0;
          this.options.emitCheckpoint(checkpoint);
          this.record('compact_ok', plan, checkpoint.afterTokens, {
            durationMs: Date.now() - startedAt,
            ...(checkpoint.degraded ? { degradeLevel: 'L1' as const } : {}),
          });
          if (checkpoint.degraded)
            this.record('degrade', plan, checkpoint.afterTokens, {
              degradeLevel: 'L1',
            });
        } else {
          this.failCount += 1;
          this.record('compact_fail', plan, plan.beforeTokens, { errorCode: 'empty' });
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        this.failCount += 1;
        this.record('compact_fail', plan, plan.beforeTokens, {
          errorCode: error instanceof Error ? error.message.slice(0, 120) : 'unknown',
        });
      } finally {
        this.running = null;
      }
    }

    // 压完仍然贴着硬顶：记录事件，并让 session 真正 abort，避免发出超窗请求。
    const afterTokens = contextTokens(requestMessages, this.latestCheckpoint(), plan.toolTokens);
    if (afterTokens / Math.max(1, this.options.getWindow()) >= this.policy.stopRatio) {
      this.record('exhausted', plan, afterTokens);
      this.options.onExhausted?.();
    }

    this.lastRequestMessages = requestMessages;
    this.emitSnapshot(requestMessages);
    return { ...context, messages: requestMessages };
  }

  /** 事件发生后刷新 UI；不触发压缩。 */
  refresh(): void {
    const messages = this.options.getMessages();
    if (messages.length === 0) return;
    const latest = this.latestCheckpoint();
    this.lastRequestMessages = buildRequestMessages(messages, latest);
    this.emitSnapshot(this.lastRequestMessages);
  }

  /** 手动压缩：只压当前可压的范围，不强行覆盖最近保留块。 */
  async compactNow(signal?: AbortSignal): Promise<ContextCheckpoint | null> {
    if (this.running) return this.running;
    if (!this.canCompact()) return null;
    this.running = this.compactManually(signal).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async compactManually(signal?: AbortSignal): Promise<ContextCheckpoint | null> {
    const messages = this.options.getMessages();
    const latest = this.latestCheckpoint();
    const requestMessages = buildRequestMessages(messages, latest);
    const plan = this.plan(messages, requestMessages);
    if (plan.coveredCount <= (latest?.coveredTranscriptCount ?? 0)) return null;
    if (plan.savingsTokens <= 0) return null;

    const startedAt = Date.now();
    const forcePlan: ContextPlan = {
      ...plan,
      action: { kind: 'compact' },
    };
    this.record('manual', forcePlan, forcePlan.beforeTokens);
    this.record('compact_start', forcePlan, forcePlan.beforeTokens);
    this.emitSnapshot(requestMessages, 'compacting');
    try {
      const checkpoint = await this.runCompaction(forcePlan, messages, signal);
      if (!checkpoint) {
        this.record('compact_fail', forcePlan, forcePlan.beforeTokens, { errorCode: 'empty' });
        return null;
      }
      this.options.addCheckpoint(checkpoint);
      this.options.emitCheckpoint(checkpoint);
      this.record('compact_ok', forcePlan, checkpoint.afterTokens, {
        durationMs: Date.now() - startedAt,
        ...(checkpoint.degraded ? { degradeLevel: 'L1' as const } : {}),
      });
      return checkpoint;
    } catch (error) {
      if (signal?.aborted) throw error;
      this.record('compact_fail', forcePlan, forcePlan.beforeTokens, {
        errorCode: error instanceof Error ? error.message.slice(0, 120) : 'unknown',
      });
      return null;
    } finally {
      this.refresh();
    }
  }

  private plan(messages: AgentMessage[], contextMessages: AgentMessage[]): ContextPlan {
    return buildPlan({
      messages,
      contextMessages,
      checkpoints: this.options.getCheckpoints(),
      window: this.options.getWindow(),
      toolTokens: this.options.getTools?.()?.tokens ?? 0,
      lastCompactAt: this.lastCompactAt,
      failCount: this.failCount,
      policy: this.policy,
    });
  }

  private canCompact(): boolean {
    return (
      !this.running && this.options.getPendingToolCalls() === 0 && this.options.getModel() !== null
    );
  }

  private async runCompaction(
    plan: ContextPlan,
    messages: AgentMessage[],
    signal?: AbortSignal,
  ): Promise<ContextCheckpoint | null> {
    const model = this.options.getModel();
    // 没有 API Key 也能走 L1 规则摘要；只有模型对象是硬前提。
    const apiKey = this.options.getApiKey() ?? '';
    if (!model) return null;

    const result = await compact({
      messages,
      plan,
      previous: this.previousMemory(),
      page: this.options.getPage?.() ?? null,
      model,
      apiKey,
      policy: this.policy,
      skipLlm: this.failCount >= 2,
      ...(this.options.archiveCovered ? { archive: this.options.archiveCovered } : {}),
      ...(signal ? { signal } : {}),
    });
    return result.checkpoint;
  }

  private previousMemory(): WorkingMemory | null {
    const checkpoints = this.options.getCheckpoints();
    return checkpoints[checkpoints.length - 1]?.workingMemory ?? null;
  }

  private latestCheckpoint(): ContextCheckpoint | undefined {
    const checkpoints = this.options.getCheckpoints();
    return checkpoints[checkpoints.length - 1];
  }

  private emitSnapshot(messages: AgentMessage[], state?: ContextSnapshot['state']): void {
    const latest = this.latestCheckpoint();
    const snapshot = buildContextSnapshot({
      messages,
      window: this.options.getWindow(),
      tools: this.options.getTools?.() ?? null,
      thresholds: { compact: this.policy.compactRatio, stop: this.policy.stopRatio },
      ...(latest ? { checkpoint: latest } : {}),
      compactionCount: this.autoCompactionCount,
      ...(state ? { state } : {}),
    });
    this.lastSnapshot = snapshot;
    setContextRatio(snapshot.ratio);
    this.options.emitSnapshot(snapshot);
  }

  private record(
    kind: ContextTraceEventKind,
    plan: ContextPlan,
    afterTokens: number,
    extra?: Partial<ContextTraceEvent>,
  ): void {
    this.options.recordEvent({
      at: Date.now(),
      kind,
      beforeTokens: plan.beforeTokens,
      afterTokens,
      window: this.options.getWindow(),
      ratio: plan.beforeTokens / Math.max(1, this.options.getWindow()),
      blocks: plan.blocks.length,
      ...extra,
    });
  }
}
