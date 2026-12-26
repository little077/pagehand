import { toolActivity } from '@/lib/agent/progress';
import { formatTokenCount, type RunStopInfo, type StopReason } from '@/lib/agent/run-stop';
import type { ChatItem, ContextDividerItem, InteractionItem } from '@/lib/ipc/protocol';

export type DividerItem = ContextDividerItem;
export type FlowItem = Exclude<ChatItem, InteractionItem | UserItem>;
export type UserItem = Extract<ChatItem, { kind: 'user' }>;
export type AssistantItem = Extract<FlowItem, { kind: 'assistant' }>;
export type ToolItem = Extract<FlowItem, { kind: 'tool' }>;

export type RunStatus = 'running' | 'done' | 'error' | 'stopped';

export interface RunView {
  id: string;
  userId: string | null;
  items: FlowItem[];
  tools: ToolItem[];
  answer: AssistantItem | null;
  status: RunStatus;
  currentTool: ToolItem | null;
  stepCount: number;
  startedAt: number | null;
  endedAt: number | null;
  elapsedMs: number;
  /** 由运行时写入的终止原因；旧会话没有这个字段。 */
  stopReason: StopReason | null;
  outcome?: RunStopInfo['outcome'];
  tokens: number | null;
}

export type ConversationBlock = { kind: 'user'; item: UserItem } | { kind: 'run'; run: RunView };

export interface ToolGroup {
  kind: 'tools';
  id: string;
  firstStep: number;
  tools: ToolItem[];
}

/** 先按原始顺序分段。工具前的正文始终保留同一个气泡和 id。 */
export function runParts(items: FlowItem[]): (AssistantItem | ToolGroup | DividerItem)[] {
  const parts: (AssistantItem | ToolGroup | DividerItem)[] = [];
  let step = 0;
  for (const item of items) {
    if (item.kind === 'context_divider') {
      parts.push(item);
      continue;
    }
    if (item.kind === 'assistant') {
      if (item.text.trim() || item.reasoningSummary || item.status === 'error') parts.push(item);
      continue;
    }
    step++;
    const last = parts.at(-1);
    if (last?.kind === 'tools') last.tools.push(item);
    else parts.push({ kind: 'tools', id: item.id, firstStep: step, tools: [item] });
  }
  return parts;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatElapsed(ms: number): string {
  if (ms < 1000) return '不足 1 秒';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} 分 ${seconds % 60} 秒`;
}

function isVisible(item: FlowItem): boolean {
  return (
    item.kind !== 'assistant' ||
    item.status !== 'done' ||
    item.text.trim().length > 0 ||
    !!item.reasoningSummary
  );
}

function lastAssistant(items: FlowItem[], from: number): AssistantItem | null {
  for (let index = items.length - 1; index >= from; index -= 1) {
    const item = items[index];
    if (item?.kind === 'assistant') return item;
  }
  return null;
}

function lastToolIndex(items: FlowItem[]): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (items[index]?.kind === 'tool') return index;
  }
  return -1;
}

function buildRun(
  id: string,
  userId: string | null,
  items: FlowItem[],
  options: { busy: boolean; isLast: boolean; now: number; stop?: RunStopInfo },
): RunView {
  const tools = items.filter((item): item is ToolItem => item.kind === 'tool');
  const toolIndex = lastToolIndex(items);
  const answer = toolIndex >= 0 ? lastAssistant(items, toolIndex + 1) : lastAssistant(items, 0);

  const runningTool = tools.findLast((tool) => tool.status === 'running') ?? null;
  const hasToolError = tools.some((tool) => tool.status === 'error');
  const hasAnswerError = items.some((item) => item.kind === 'assistant' && item.status === 'error');
  const hasAnswer = answer?.status === 'done' && answer.text.trim().length > 0;

  let status: RunStatus;
  if (runningTool) {
    status = options.isLast && options.busy ? 'running' : 'stopped';
  } else if (hasAnswerError) {
    status = 'error';
  } else if (answer?.status === 'streaming' || (options.isLast && options.busy)) {
    status = 'running';
  } else if (hasToolError && !hasAnswer) {
    status = 'error';
  } else {
    status = 'done';
  }

  // 运行时的终止原因优先于从消息形态反推的状态：中途卡住和模型超时都不算完成。
  if (options.stop) {
    if (options.stop.reason === 'completed') {
      status = hasAnswerError || (hasToolError && !hasAnswer) ? 'error' : 'done';
    } else if (options.stop.reason === 'error') {
      status = 'error';
    } else {
      status = 'stopped';
    }
  }

  const finishedTools = tools.filter((tool) => tool.status !== 'running');
  const lastFinished = finishedTools[finishedTools.length - 1];
  const startedAt = tools.length > 0 ? Math.min(...tools.map((tool) => tool.startedAt)) : null;
  const endedAt =
    status === 'running'
      ? options.now
      : lastFinished
        ? lastFinished.startedAt + (lastFinished.durationMs ?? 0)
        : options.now;
  const toolElapsed = startedAt !== null ? Math.max(0, endedAt - startedAt) : 0;
  // 运行时记的是整轮耗时（含模型思考），比工具时间戳更准，优先用它。
  const elapsedMs = options.stop?.elapsedMs ?? toolElapsed;

  return {
    id,
    userId,
    items,
    tools,
    answer,
    status,
    currentTool: runningTool,
    stepCount: tools.length,
    startedAt,
    endedAt: status === 'running' ? null : endedAt,
    elapsedMs,
    stopReason: options.stop?.reason ?? null,
    outcome: options.stop?.outcome,
    tokens: options.stop?.tokens ?? null,
  };
}

export function groupConversation(
  items: ChatItem[],
  options: { busy: boolean; now?: number },
): ConversationBlock[] {
  const now = options.now ?? Date.now();
  const blocks: ConversationBlock[] = [];
  let user: UserItem | null = null;
  let flow: FlowItem[] = [];

  function finish(isLast: boolean) {
    // 即使还没收到首字，也要保留正在等待或提前停止的状态。
    const stop = user?.run;
    const pending = user && isLast && options.busy;
    const stopped = stop && stop.reason !== 'completed';
    if (!flow.length && !pending && !stopped && !stop?.outcome) return;
    const userId = user?.id ?? null;
    blocks.push({
      kind: 'run',
      run: buildRun(`run-${userId ?? flow[0]?.id}`, userId, flow, {
        busy: options.busy,
        isLast,
        now,
        stop,
      }),
    });
  }

  for (const item of items) {
    if (item.kind === 'interaction') continue;
    if (item.kind === 'user') {
      finish(false);
      user = item;
      flow = [];
      blocks.push({ kind: 'user', item });
    } else if (isVisible(item)) {
      // 压缩分隔线只打断连续的工具组，仍在同一轮里累计步数和耗时。
      flow.push(item);
    }
  }
  finish(true);
  return blocks;
}

export function firstFailedStep(run: RunView): number | null {
  const index = run.tools.findIndex((tool) => tool.status === 'error');
  return index >= 0 ? index + 1 : null;
}

export function describeRun(run: RunView, elapsedMs = run.elapsedMs): string {
  if (run.status === 'running') {
    if (run.currentTool) {
      const position = run.tools.findIndex((tool) => tool.id === run.currentTool?.id) + 1;
      const index = position > 0 ? position : run.stepCount;
      return `第 ${index} 步 · 正在${toolActivity(run.currentTool.name, run.currentTool.args)}`;
    }
    if (run.stepCount > 0) {
      if (run.answer?.status === 'streaming' && run.answer.text.trim()) {
        return `已执行 ${run.stepCount} 个工具 · 正在整理回答…`;
      }
      return `已执行 ${run.stepCount} 个工具 · 等待下一步…`;
    }
    return '思考中…';
  }
  if (run.stopReason === 'permission_denied') return '你已拒绝授权，本轮已停止';
  if (run.stopReason === 'aborted') {
    const finished = run.tools.filter((tool) => tool.status !== 'running').length;
    return finished > 0 ? `本轮已停止 · 已执行 ${finished} 步` : '本轮已停止';
  }
  if (run.stopReason === 'stuck') {
    return run.stepCount > 0
      ? `连续没有进展，已停在第 ${run.stepCount} 步`
      : '连续没有进展，已停下';
  }
  if (run.stopReason === 'llm_timeout') {
    return run.stepCount > 0
      ? `模型响应超时，已停在第 ${run.stepCount} 步`
      : '模型响应超时，已停止等待';
  }
  if (run.stopReason === 'iteration_limit') {
    return run.stepCount > 0
      ? `达到本轮迭代上限，已停在第 ${run.stepCount} 步`
      : '达到本轮迭代上限，已停止';
  }
  if (run.status === 'stopped') {
    return run.stepCount > 0 ? `工具执行已停止 · ${run.stepCount} 个` : '已停止';
  }
  if (run.status === 'error') {
    const failed = firstFailedStep(run);
    if (failed !== null) return `工具执行失败 · 第 ${failed} 步`;
    if (run.answer?.status === 'error') return '工具执行完成 · 回答生成失败';
    return '执行失败';
  }
  const failedCount = run.tools.filter((tool) => tool.status === 'error').length;
  if (run.stepCount === 0) {
    const parts = ['已完成'];
    if (run.tokens !== null && run.tokens > 0) parts.push(`${formatTokenCount(run.tokens)} token`);
    if (elapsedMs >= 1000) parts.push(formatElapsed(elapsedMs));
    return parts.join(' · ');
  }
  const parts = [`已执行 ${run.stepCount} 个工具`];
  if (failedCount > 0) parts.push(`${failedCount} 步失败但已继续`);
  if (run.tokens !== null && run.tokens > 0) parts.push(`${formatTokenCount(run.tokens)} token`);
  if (elapsedMs >= 1000) parts.push(formatElapsed(elapsedMs));
  return parts.join(' · ');
}
