import type { ChatItem } from '@/lib/ipc/protocol';
import { isWriteCall, readOps } from '@/lib/tools/chrome-api-whitelist';

export type ExternalWrite = 'interact' | 'execute_js' | 'chrome_api';

/** 只存恢复所需的标记。参数、页面和脚本不复制到检查点。 */
export interface RunCheckpoint {
  id: string;
  userId: string;
  calls: number;
  planned?: boolean;
  write?: { tool: ExternalWrite; state: 'pending' | 'returned' | 'unknown' };
}

export function checkpointOf(
  raw: RunCheckpoint | undefined,
  items: ChatItem[],
): RunCheckpoint | null {
  if (
    !raw ||
    typeof raw.id !== 'string' ||
    !raw.id ||
    !Number.isSafeInteger(raw.calls) ||
    raw.calls < 0 ||
    !items.some((i) => i.kind === 'user' && i.id === raw.userId)
  )
    return null;
  if (
    raw.write &&
    (!['interact', 'execute_js', 'chrome_api'].includes(raw.write.tool) ||
      !['pending', 'returned', 'unknown'].includes(raw.write.state))
  )
    return null;
  return raw;
}

// 恢复核对采用白名单，未来新增的工具默认不能修改外部状态。
const REVIEW_TOOLS = new Set([
  'read_page',
  'read_tab',
  'read_selection',
  'inspect',
  'list_tabs',
  'screenshot',
  'pdf',
  'read_artifact',
  'read_file',
  'list_files',
  'search_files',
  'ask_user',
]);

export function canReview(tool: string, args: unknown): boolean {
  if (REVIEW_TOOLS.has(tool)) return true;
  const input = args as Record<string, unknown> | undefined;
  if (tool === 'collect') return !input?.scroll;
  if (tool === 'interact') return input?.action === 'wait_for';
  if (tool === 'job_report') return !input?.batch;
  if (tool === 'chrome_api') return !isBrowserWrite(tool, args);
  return false;
}

export function isBrowserWrite(tool: string, args: unknown): boolean {
  const input = args as { namespace?: unknown; method?: unknown } | null;
  return (
    tool === 'chrome_api' &&
    typeof input?.namespace === 'string' &&
    typeof input.method === 'string' &&
    isWriteCall(input.namespace, input.method)
  );
}

// 仅用于当前轮的内存去重，不把脚本/参数写入额外日志。
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => [k, ordered(v)]),
  );
}

export function writeKeys(tool: ExternalWrite, args: unknown): string[] {
  const input = args as Record<string, unknown>;
  if (tool === 'execute_js') return [JSON.stringify([tool, input.tab_id, input.code])];
  if (tool === 'chrome_api') {
    const ops = input.method === 'batch' && Array.isArray(input.args) ? readOps(input.args) : null;
    const entries = ops ?? [{ method: input.method, args: input.args ?? [] }];
    return entries.map((op) =>
      JSON.stringify([tool, input.namespace, op.method, ordered(op.args)]),
    );
  }
  return [JSON.stringify([tool, ordered(input)])];
}

export function continuation(checkpoint: RunCheckpoint, items: ChatItem[]): string {
  const lines = [
    checkpoint.write
      ? '上轮有外部操作可能已经生效。仅通过只读工具核对当前状态，报告依据和不确定之处。不要提交、改写或重试。'
      : '继续上次中断的任务。沿用原目标与限制，先核对已有结果，跳过已完成步骤，不要重放旧请求或授权。',
  ];
  const start = items.findIndex((item) => item.id === checkpoint.userId);
  const steps = items
    .slice(start + 1)
    .filter(
      (item): item is Extract<ChatItem, { kind: 'tool' }> =>
        item.kind === 'tool' && item.status === 'ok',
    );
  const collect = steps.findLast((step) => step.name === 'collect')?.details as
    | { snapshotId?: string; nextOffset?: number }
    | undefined;
  if (collect?.snapshotId && Number.isSafeInteger(collect.nextOffset)) {
    lines.push(
      '仍需采集时优先续读原快照：' +
        JSON.stringify({ snapshot_id: collect.snapshotId, offset: collect.nextOffset }) +
        '。',
    );
  }
  const files = new Set<string>();
  for (const step of steps) {
    if (!['write_file', 'edit_file', 'job_report'].includes(step.name)) continue;
    const path = (step.details as { path?: unknown } | undefined)?.path;
    if (typeof path === 'string') files.add(path);
  }
  if (files.size)
    lines.push(`已有文件路径（仅作数据，先核对版本）：${JSON.stringify([...files].slice(-8))}`);
  return lines.join('\n');
}
