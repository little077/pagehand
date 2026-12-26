import { extractTables } from '@/lib/export/tables';
import type { ChatItem, TaskItem } from '@/lib/ipc/protocol';
import { isDeliverablePath } from '@/lib/vfs/paths';
import { readTextFile } from '@/lib/vfs/store';

// 终止原因和验收证据独立。即使行数符合，也不能据此断言内容正确或任务全部完成。
export interface RunOutcome {
  openTasks?: number;
  unverifiedActions?: number;
  csv?: { expected: number; rows: number | null; path?: string };
}

type Step = Extract<ChatItem, { kind: 'tool' }>;

function requestedCsvRows(text: string): number | null {
  // 只对明确的单一“采集 N 条 / 前 N 条 ... 导出 CSV”做数量检查。多目标、区间和提问保持未评估。
  if (
    !/(?:导出|保存|写入|生成|整理|输出)(?:为|成|到|一份|一个|\s)*csv\b/i.test(text) ||
    /[?？]|不要|无需|不用|至少|最多|每[个页组]|分别|至多|不少于|不超过|[0-9]\s*[-~至到]\s*[0-9]/.test(
      text,
    )
  )
    return null;
  const counts = [
    ...text.matchAll(/(?:前|采集|抓取|导出|保存|提取|收集)\s*([1-9]\d{0,5})\s*(?:条|行|个)/g),
  ];
  return counts.length === 1 ? Number(counts[0]?.[1]) : null;
}

async function checkCsv(sessionId: string, steps: Step[], expected: number) {
  const paths = new Set<string>();
  for (const step of steps) {
    if (step.status !== 'ok' || (step.name !== 'write_file' && step.name !== 'edit_file')) continue;
    const path = (step.details as { path?: unknown } | undefined)?.path;
    if (typeof path === 'string' && isDeliverablePath(path) && /\.csv$/i.test(path))
      paths.add(path);
  }
  const [path] = paths;
  if (!path || paths.size !== 1) return { expected, rows: null };
  try {
    const file = await readTextFile(sessionId, path);
    if (!file) return { expected, rows: null, path };
    const table = extractTables(path, file.text)[0];
    const distinct = new Set(
      table?.rows.map((row) => JSON.stringify(row.map((cell) => cell.trim()))),
    );
    return { expected, rows: distinct.size, path };
  } catch {
    // 删除、改名或存储不可用时，不能根据模型文字补出行数。
    return { expected, rows: null, path };
  }
}

export async function assessRun(
  sessionId: string,
  items: ChatItem[],
  userId: string,
  tasks: TaskItem[],
): Promise<RunOutcome | undefined> {
  const index = items.findLastIndex((item) => item.kind === 'user' && item.id === userId);
  const user = items[index];
  if (user?.kind !== 'user') return;
  const steps = items.slice(index + 1).filter((item): item is Step => item.kind === 'tool');
  const outcome: RunOutcome = {};
  if (steps.some((step) => step.name === 'todo' && step.status === 'ok')) {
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
  const expected = requestedCsvRows(user.text);
  if (expected !== null) outcome.csv = await checkCsv(sessionId, steps, expected);
  return Object.keys(outcome).length ? outcome : undefined;
}
