import type { ChatItem } from '@/lib/ipc/protocol';
import { type DeliveryCheck, ResultVerifier } from './result-verifier';
import { type DeliveryPlan, deliveryInstructions, planDelivery } from './task-plan';

export interface DeliveryProgress extends DeliveryPlan {
  candidates: number;
  check?: DeliveryCheck;
}

function describe(progress: DeliveryProgress): string {
  const { expected, candidates, check } = progress;
  const current = `【交付进度】目标 ${expected} 条，collect 跨批去重候选 ${candidates} 条。`;
  if (!check && candidates > 0)
    return (
      current +
      (candidates < expected
        ? `候选还差 ${expected - candidates} 条。`
        : '候选已达目标，仍需核实文件。')
    );
  if (!check || check.status === 'missing') return `${current}还没有可核对的目标文件。`;
  if (check.status === 'ambiguous')
    return `${current}有多个目标文件，无法确定交付版本，请说明情况。`;
  if (check.status === 'invalid') return `${current}文件结构有误，无法核对记录数。`;
  if (check.rows === null) return `${current}文件无法读回，不能确认交付。`;
  const delta = expected - check.rows;
  const gap = delta > 0 ? `还差 ${delta} 条。` : delta < 0 ? `多出 ${-delta} 条。` : '';
  return (
    current +
    `文件实测 ${check.rows} 条不同记录。${gap}` +
    (check.duplicates ? `另有 ${check.duplicates} 条重复记录。` : '') +
    (check.status === 'matched' ? '数量和格式符合，仍需核对内容。' : '请报告差异，不能声称已完成。')
  );
}

// 从检查点已有的成功回执重建，恢复时不需要重放任何工具。
export class TaskProgress {
  private readonly seen = new Set<string>();
  private readonly verifier = new ResultVerifier();
  private check?: DeliveryCheck;

  private constructor(
    private readonly sessionId: string,
    private readonly plan: DeliveryPlan,
  ) {}

  static async start(
    sessionId: string,
    items: ChatItem[],
    userId: string,
  ): Promise<TaskProgress | null> {
    const start = items.findLastIndex((item) => item.kind === 'user' && item.id === userId);
    const user = items[start];
    if (user?.kind !== 'user') return null;
    const plan = planDelivery(user.text);
    if (!plan) return null;
    const tracker = new TaskProgress(sessionId, plan);
    let written = false;
    for (const step of items.slice(start + 1)) {
      if (step.kind !== 'tool' || step.status !== 'ok') continue;
      tracker.collect(step.name, step.details);
      if (tracker.verifier.record(step.name, step.details)) written = true;
    }
    if (written) await tracker.verify();
    return tracker;
  }

  private collect(tool: string, details: unknown) {
    if (tool !== 'collect') return;
    const keys = (details as { rowKeys?: unknown })?.rowKeys;
    if (Array.isArray(keys))
      for (const key of keys) if (typeof key === 'string') this.seen.add(key);
  }

  snapshot(): DeliveryProgress {
    return { ...this.plan, candidates: this.seen.size, check: this.check };
  }

  prompt(reviewOnly: boolean) {
    const instructions = reviewOnly
      ? '【只读核对】禁止补写文件或重试提交。'
      : deliveryInstructions(this.plan);
    return `${instructions}\n${describe(this.snapshot())}`;
  }

  async update(tool: string, details: unknown): Promise<string | undefined> {
    this.collect(tool, details);
    if (this.verifier.record(tool, details)) await this.verify();
    else if (tool !== 'collect' && tool !== 'todo') return;
    return describe(this.snapshot());
  }

  async verify(): Promise<DeliveryProgress> {
    this.check = await this.verifier.check(this.sessionId, this.plan);
    return this.snapshot();
  }
}
