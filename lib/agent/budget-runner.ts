import {
  activeElapsed,
  type BudgetSnapshot,
  type BudgetStopDetail,
  type BudgetVerdict,
  budgetStopMessage,
  createRunBudget,
  judge,
  judgeBudget,
  pauseBudget,
  type RunBudget,
  type RunStopInfo,
  recordUsage,
  resumeBudget,
  type StopReason,
  snapshotBudget,
  softLandingNote,
  type UsageLike,
} from './budget';

export interface RunBudgetRunnerOptions {
  preset?: unknown;
  contextWindow: number;
  now?: () => number;
  onUpdate?: (snapshot: BudgetSnapshot) => void;
  onTimeout?: () => void;
}

/**
 * 把纯判定接到运行时：负责计数、计时、暂停和给模型的提示文案。
 * 真正的 abort 由调用方在 onTimeout 里做，这里不持有 Agent。
 */
export class RunBudgetRunner {
  private readonly budget: RunBudget;
  private readonly now: () => number;
  private readonly onUpdate?: (snapshot: BudgetSnapshot) => void;
  private readonly onTimeout?: () => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stop: { reason: StopReason; detail?: BudgetStopDetail } | null = null;
  private aborted = false;
  private failed = false;
  private blockedCalls = 0;

  constructor(options: RunBudgetRunnerOptions) {
    this.now = options.now ?? Date.now;
    this.onUpdate = options.onUpdate;
    this.onTimeout = options.onTimeout;
    this.budget = createRunBudget({
      preset: options.preset,
      contextWindow: options.contextWindow,
      at: this.now(),
    });
  }

  get current(): RunBudget {
    return this.budget;
  }

  begin(): void {
    this.emit();
    this.timer = setInterval(() => this.checkTime(), 1_000);
  }

  end(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  snapshot(): BudgetSnapshot {
    return snapshotBudget(this.budget, this.now());
  }

  /** 等用户回答或授权时暂停计时，否则「想 3 分钟」会被算成超时。 */
  pause(): void {
    pauseBudget(this.budget, this.now());
  }

  resume(): void {
    resumeBudget(this.budget, this.now());
  }

  recordUsage(usage: UsageLike): void {
    recordUsage(this.budget, usage);
    this.emit();
  }

  /**
   * 压缩/摘要这类“辅助调用”也消耗真实 token，应该计入绝对预算；
   * 但它不是本轮上下文，不能覆盖 lastInputTokens，否则下次占比会被带偏。
   */
  recordAuxUsage(tokens: number): void {
    if (!Number.isFinite(tokens) || tokens <= 0) return;
    this.budget.tokens += Math.round(tokens);
    this.emit();
  }

  /**
   * 压缩完成后，下一次请求的输入规模已经变小；同步给预算判定，
   * 否则 guardCall 会拿压缩前的旧值继续判「上下文接近窗口」。
   */
  setContextInputTokens(tokens: number): void {
    if (!Number.isFinite(tokens) || tokens < 0) return;
    this.budget.lastInputTokens = Math.round(tokens);
    this.emit();
  }

  /**
   * 每次工具调用前。返回 null 表示放行；否则是要给模型的拦截理由。
   * 调用数/token 被拦时给模型一次读到理由、直接收尾的机会；
   * 上下文接近窗口时必须立即终止——再发一次请求本身就会撑爆窗口。
   */
  guardCall(): { text: string; terminate: boolean; detail: BudgetStopDetail } | null {
    const verdict = this.judgeNow();
    if (verdict.kind !== 'stop') {
      this.budget.calls += 1;
      this.emit();
      return null;
    }
    this.markStop(verdict.detail);
    this.blockedCalls += 1;
    return {
      text: budgetStopMessage(verdict.detail, this.budget),
      terminate: verdict.detail === 'context' || this.blockedCalls >= 2,
      detail: verdict.detail,
    };
  }

  /** 工具执行完，若刚到 80% 就把收尾提示追加到结果末尾，只发一次。 */
  takeSoftNote(): string | null {
    if (this.stop || this.budget.softWarned) return null;
    const verdict = this.judgeNow();
    if (verdict.kind !== 'soft') return null;
    this.budget.softWarned = true;
    this.emit();
    return softLandingNote(this.budget);
  }

  /** 每轮结束前的兜底：只拦时间，调用数和 token 由 guardCall 负责。 */
  shouldEndTurn(): boolean {
    const verdict = judgeBudget(this.budget, this.now());
    if (verdict.kind === 'stop' && verdict.detail === 'time') {
      this.markStop('time');
      return true;
    }
    return false;
  }

  markAborted(): void {
    if (!this.stop) this.aborted = true;
  }

  /**
   * 连续没有新进展时由重复调用护栏触发。它不是预算维度（不是 calls/tokens/time），
   * 所以只记 reason、不带 detail；判定依据见 repeat-guard 的 STUCK_STOP_AT。
   */
  markStuck(): void {
    if (!this.stop) this.stop = { reason: 'stuck' };
  }

  markFailed(): void {
    if (!this.stop) this.failed = true;
  }

  result(): RunStopInfo {
    let reason: StopReason;
    if (this.stop) reason = this.stop.reason;
    else if (this.aborted) reason = 'aborted';
    else if (this.failed) reason = 'error';
    else reason = 'completed';
    return {
      reason,
      ...(this.stop ? { detail: this.stop.detail } : {}),
      calls: this.budget.calls,
      tokens: this.budget.tokens,
      cacheRead: this.budget.cacheRead,
      elapsedMs: activeElapsed(this.budget, this.now()),
    };
  }

  private judgeNow(): BudgetVerdict {
    return judge(this.budget, this.now());
  }

  private markStop(detail: BudgetStopDetail): void {
    if (this.stop) return;
    this.stop = { reason: 'budget_exceeded', detail };
  }

  private checkTime(): void {
    const verdict = judgeBudget(this.budget, this.now());
    if (verdict.kind !== 'stop' || verdict.detail !== 'time') return;
    this.markStop('time');
    this.end();
    this.onTimeout?.();
  }

  private emit(): void {
    this.onUpdate?.(this.snapshot());
  }
}
