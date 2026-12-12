import type { TaskItem, TaskStatus } from '@/lib/ipc/protocol';

/** 清单上限：超过这个数就不是“任务”，而是一份没人看的计划书。 */
export const MAX_TASKS = 8;
export const MAX_TASK_TEXT = 120;

const STATUSES: TaskStatus[] = ['pending', 'in_progress', 'completed'];

function cleanText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_TASK_TEXT);
}

/**
 * 归一化模型给的清单：
 * - 空文本、重复文本直接丢掉；
 * - 只保留一个 in_progress，后面的降回 pending——同时“在做”好几件等于没在跟踪；
 * - 超过上限截断，不做嵌套。
 */
export function normalizeTasks(input: unknown): TaskItem[] {
  if (!Array.isArray(input)) return [];
  const items: TaskItem[] = [];
  const seen = new Set<string>();
  let inProgress = 0;

  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { text?: unknown; status?: unknown };
    const text = cleanText(item.text);
    if (!text || seen.has(text)) continue;
    seen.add(text);

    let status: TaskStatus = STATUSES.includes(item.status as TaskStatus)
      ? (item.status as TaskStatus)
      : 'pending';
    if (status === 'in_progress') {
      inProgress += 1;
      if (inProgress > 1) status = 'pending';
    }

    items.push({ text, status });
    if (items.length >= MAX_TASKS) break;
  }
  return items;
}

export function taskCounts(items: readonly TaskItem[]): {
  total: number;
  done: number;
  current: TaskItem | null;
} {
  return {
    total: items.length,
    done: items.filter((item) => item.status === 'completed').length,
    current: items.find((item) => item.status === 'in_progress') ?? null,
  };
}

/** 还有没勾掉的条目时才需要提醒模型；全部完成就不要再占上下文。 */
export function hasOpenTasks(items: readonly TaskItem[]): boolean {
  return items.some((item) => item.status !== 'completed');
}

const MARKERS: Record<TaskStatus, string> = {
  pending: '[ ]',
  in_progress: '[>]',
  completed: '[x]',
};

/** 工具返回给模型的清单：带进度、带标记，下一轮可直接照抄整份。 */
export function renderTasks(items: readonly TaskItem[]): string {
  if (items.length === 0) return '任务清单已清空。';
  const { total, done, current } = taskCounts(items);
  const lines = [
    `任务清单（${done}/${total} 完成${current ? `，正在做：${current.text}` : ''}）：`,
  ];
  for (const item of items) lines.push(`${MARKERS[item.status]} ${item.text}`);
  return lines.join('\n');
}

/**
 * 注入到下一轮用户消息里的清单。
 * 只放在用户消息里，不动 system prompt——system 是缓存前缀，改一次整段缓存就失效。
 */
export function renderTasksForPrompt(items: readonly TaskItem[]): string {
  if (!hasOpenTasks(items)) return '';
  const { total, done, current } = taskCounts(items);
  const lines = [
    `【当前任务清单】${done}/${total} 完成${current ? `；正在做：${current.text}` : ''}`,
  ];
  for (const item of items) lines.push(`${MARKERS[item.status]} ${item.text}`);
  lines.push('完成一项就更新；清单之外的事先不要做。');
  return lines.join('\n');
}

/**
 * 当前会话的清单。工具在后台跑，拿不到 session 实例，所以和 read scope 一样
 * 用模块级状态；会话切换时由 AgentSession 重新绑定。
 */
let currentTasks: TaskItem[] = [];

export function getTasks(): TaskItem[] {
  return currentTasks;
}

export function setTasks(items: readonly TaskItem[]): void {
  currentTasks = items.map((item) => ({ ...item }));
}

export function resetTasks(): void {
  currentTasks = [];
}
