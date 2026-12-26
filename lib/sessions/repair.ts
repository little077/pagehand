import type { ContextCheckpoint } from '@/lib/context/types';
import type { ChatItem } from '@/lib/ipc/protocol';
import type { SessionRecord } from './record';

export interface RepairOutcome {
  items: ChatItem[];
  messages: unknown[];
  checkpoints: ContextCheckpoint[];
  /** 被判定为中断的卡片 / 步骤数量，用于提示用户。 */
  interrupted: number;
}

interface LooseToolCall {
  type?: unknown;
  id?: unknown;
  name?: unknown;
}

interface LooseMessage {
  role?: unknown;
  content?: unknown;
  stopReason?: unknown;
  toolCallId?: unknown;
}

const INTERRUPTED_RESULT_TEXT =
  '会话中断，未收到完整结果。外部操作可能已经生效，请先只读核对，禁止直接重试。';

/**
 * 恢复历史时把「跑到一半」的状态收尾：卡片作废、执行中的步骤标成中断，
 * 并给上下文里悬空的 toolCall 补一条 toolResult——否则下一轮请求会因为
 * 「有调用没有结果」被模型端拒绝。
 */
export function repairRecord(record: SessionRecord): RepairOutcome {
  let interrupted = 0;

  const items = record.items.map((item): ChatItem => {
    if (item.kind === 'interaction' && item.status === 'pending') {
      interrupted += 1;
      return { ...item, status: 'cancelled' };
    }
    if (item.kind === 'tool' && item.status === 'running') {
      interrupted += 1;
      return { ...item, status: 'error', summary: '已中断' };
    }
    return item;
  });

  const { messages, added, checkpoints } = pairToolResults(
    record.messages,
    Array.isArray(record.checkpoints) ? record.checkpoints : [],
  );
  return { items, messages, checkpoints, interrupted: interrupted + added };
}

/** 本轮中止时修复内存里的工具结果，保证可以直接续聊。 */
export function repairToolResults(history: readonly unknown[]): unknown[] {
  return pairToolResults(history, []).messages;
}

/** 结果要紧跟所属回复，跨轮复用相同调用编号也不能串到一起。 */
function pairToolResults(history: readonly unknown[], checkpoints: ContextCheckpoint[]) {
  const messages: unknown[] = [];
  const pending = new Map<string, string>();
  // 旧会话修复时可能增删历史消息，已压缩部分的边界也要随之移动。
  const boundaries = new Map(checkpoints.map(({ coveredTranscriptCount: n }) => [n, n]));
  let added = 0;
  const finishBatch = () => {
    added += pending.size;
    for (const [toolCallId, toolName] of pending) {
      messages.push({
        role: 'toolResult',
        toolCallId,
        toolName,
        content: [{ type: 'text', text: INTERRUPTED_RESULT_TEXT }],
        isError: true,
        timestamp: Date.now(),
      });
    }
    pending.clear();
  };
  for (const [index, raw] of history.entries()) {
    const message = raw as LooseMessage | null;
    if (message?.role === 'user' || message?.role === 'assistant') finishBatch();
    if (boundaries.has(index)) boundaries.set(index, messages.length);
    if (message?.role === 'toolResult') {
      // 旧版本可能在别的轮次末尾补过一次结果，不能让这些孤立记录进入下一次请求。
      if (typeof message.toolCallId !== 'string' || !pending.delete(message.toolCallId)) continue;
    }
    messages.push(raw);
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue;
    // 模型适配器会略过中断或失败的回复，其中的工具参数可能只生成了一半。
    if (message.stopReason === 'aborted' || message.stopReason === 'error') continue;
    for (const block of message.content as LooseToolCall[]) {
      if (
        block?.type === 'toolCall' &&
        typeof block.id === 'string' &&
        typeof block.name === 'string'
      ) {
        pending.set(block.id, block.name);
      }
    }
  }
  finishBatch();
  boundaries.set(history.length, messages.length);
  return {
    messages,
    added,
    checkpoints: checkpoints.map((checkpoint) => ({
      ...checkpoint,
      coveredTranscriptCount:
        boundaries.get(checkpoint.coveredTranscriptCount) ?? checkpoint.coveredTranscriptCount,
    })),
  };
}
