import type { TaskItem } from '@/lib/ipc/protocol';
import { MAX_TASK_TEXT, MAX_TASKS, normalizeTasks } from '@/lib/tools/task-board';

export interface DeliveryPlan {
  format: 'csv' | 'tsv' | 'json';
  expected: number;
}

// 只接受一个明确数量和一个交付格式。不能把范围、示例、提问或排除条件变成执行目标。
export function planDelivery(input: string): DeliveryPlan | null {
  const text = input.replace(/\s+/g, ' ');
  if (
    /[?？]|不要|无需|不用|至少|最多|每[个页组城]|分[别批]导出|每\s*\d|多个文件|多份|分文件|各自|各采集|分成|分为|不必|不需要|不导出|不保存|至多|大约|约\s*\d|分别|不少于|不超过|怎么|如何|示例|例如|[0-9]\s*[-~至到–]\s*[0-9]|\b(?:how|example|not|don't|at least|at most|each|per|up to)\b/i.test(
      text,
    )
  )
    return null;
  const formats = new Set(
    [...text.matchAll(/\b(csv|tsv|json)\b/gi)].map((m) => m[0].toLowerCase()),
  );
  if (
    formats.size !== 1 ||
    !/(?:导出|保存|写入|生成|整理|输出|\b(?:export|save|write)\b)\s*(?:为|成|到|as|to)?\s*(?:一份|一个|a|an)?\s*(?:csv|tsv|json)\b/i.test(
      text,
    )
  )
    return null;
  const [format] = formats;
  if (format !== 'csv' && format !== 'tsv' && format !== 'json') return null;
  const counts = [
    ...text.matchAll(
      /(?:前|采集|抓取|导出|保存|提取|收集|整理|生成|写入|输出|\b(?:first|collect|extract|export|save|gather)\s+)\s*([1-9]\d{0,5})\s*(?:条|行|个|records?\b|rows?\b|jobs?\b|items?\b)/gi,
    ),
  ];
  if (
    counts.length !== 1 ||
    [...text.matchAll(/(?<!\d)\d+\s*(?:条|行|个|records?\b|rows?\b|jobs?\b|items?\b)/gi)].length !==
      1
  )
    return null;
  return { format, expected: Number(counts[0]?.[1]) };
}

// 仅在用户明确指定执行顺序时建清单。解析不完整就交给既有 todo 工具，避免丢掉约束。
export function planChecklist(text: string): TaskItem[] {
  const [intro, ...lines] = text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (
    !intro ||
    !/^(?:请)?(?:按(?:照)?以下步骤(?:执行|操作|完成)?|任务清单|依次执行|执行以下任务)\s*[：:]?$/.test(
      intro,
    ) ||
    lines.length < 2 ||
    lines.length > MAX_TASKS
  )
    return [];
  const items: TaskItem[] = [];
  for (const [i, line] of lines.entries()) {
    const match = /^(\d+)[.、)）]\s*(.+)$/.exec(line);
    const step = match?.[2]?.trim();
    if (!step || Number(match?.[1]) !== i + 1 || step.length > MAX_TASK_TEXT) return [];
    items.push({ text: step, status: i === 0 ? 'in_progress' : 'pending' });
  }
  const clean = normalizeTasks(items);
  return clean.length === items.length ? clean : [];
}

export function deliveryInstructions(plan: DeliveryPlan): string {
  const structure = plan.format === 'json' ? '非空记录对象组成的数组' : '首行为表头，各行列数一致';
  return [
    '【交付计划】',
    `1. 依据原任务收集并去重，目标 ${plan.expected} 条。候选数不等于已交付数。`,
    `2. 将有依据的记录保存到 files/ 下的单个 ${plan.format.toUpperCase()} 文件（${structure}）。`,
    '3. 按文件回读结果核对格式、数量和重复行。只在原授权内修正，缺数据就报告缺口，不能编造或自行重复提交。',
  ].join('\n');
}

export function checklistIssue(current: TaskItem[], next: TaskItem[]): string | undefined {
  if (current.length !== next.length || current.some((step, i) => step.text !== next[i]?.text)) {
    return '这是用户指定的顺序清单。请保留所有原文和顺序，仅更新状态。';
  }
  const firstOpen = next.findIndex((t) => t.status !== 'completed');
  if (firstOpen >= 0 && next.slice(firstOpen + 1).some((t) => t.status !== 'pending')) {
    return '请按指定顺序处理，前一步未完成时保留后续待办。';
  }
}
