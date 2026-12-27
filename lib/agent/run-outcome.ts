import type { ChatItem, TaskItem } from '@/lib/ipc/protocol';
import type { DeliveryProgress } from './task-progress';

// 终止原因和验收证据独立。即使行数符合，也不能据此断言内容正确或任务全部完成。
export interface RunOutcome {
  delivery?: DeliveryProgress;
  openTasks?: number;
  unverifiedActions?: number;
  csv?: { expected: number; rows: number | null; path?: string };
}

type Step = Extract<ChatItem, { kind: 'tool' }>;

export function assessRun(
  items: ChatItem[],
  userId: string,
  tasks: TaskItem[],
  planned: boolean,
  delivery?: DeliveryProgress,
): RunOutcome | undefined {
  const index = items.findLastIndex((item) => item.kind === 'user' && item.id === userId);
  const user = items[index];
  if (user?.kind !== 'user') return;
  const steps = items.slice(index + 1).filter((item): item is Step => item.kind === 'tool');
  const outcome: RunOutcome = {};
  if (planned || steps.some((step) => step.name === 'todo' && step.status === 'ok')) {
    const open = tasks.filter((task) => task.status !== 'completed').length;
    if (open) outcome.openTasks = open;
  }
  const unverified = steps.filter((step) => {
    if (step.name !== 'interact') return false;
    const action = (step.args as { action?: string } | undefined)?.action;
    return (
      action !== 'scroll' &&
      action !== 'wait_for' &&
      (step.status !== 'ok' ||
        (step.details as { verified?: boolean } | undefined)?.verified !== true)
    );
  }).length;
  if (unverified) outcome.unverifiedActions = unverified;
  if (delivery) {
    outcome.delivery = delivery;
    // 兼容只认识 csv 的旧记录读者。
    if (delivery.format === 'csv')
      outcome.csv = {
        expected: delivery.expected,
        rows: delivery.check?.rows ?? null,
        path: delivery.check?.path,
      };
  }
  return Object.keys(outcome).length ? outcome : undefined;
}
