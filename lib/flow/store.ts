import { idbDone, idbRequest, openSessionDb } from '@/lib/sessions/store';
import { hydrateFlowRun, isFlowRun, settleFlowGateWithoutDecision, summarizeFlow } from './engine';
import { publishFlowChange } from './publisher';
import type { FlowEvent, FlowRun, FlowSummary } from './types';

const FLOW_STORE = 'flows';
const LIST_LIMIT_MAX = 100;

async function readAllRuns(): Promise<FlowRun[]> {
  const db = await openSessionDb();
  const tx = db.transaction(FLOW_STORE, 'readonly');
  const rows = await idbRequest<unknown[]>(tx.objectStore(FLOW_STORE).getAll());
  return rows.filter(isFlowRun).map(hydrateFlowRun);
}

function byUpdatedDesc(left: FlowRun, right: FlowRun): number {
  return right.updatedAt - left.updatedAt || right.createdAt - left.createdAt;
}

/**
 * 写入一条流程记录并发布变化。`event` 是这次写入新产生的事件；
 * 发布口把它交给 AgentSession 同步快照、trace 与 FlowSheet 的实时刷新。
 */
export async function saveFlowRun(run: FlowRun, event?: FlowEvent | null): Promise<void> {
  const db = await openSessionDb();
  const tx = db.transaction(FLOW_STORE, 'readwrite');
  tx.objectStore(FLOW_STORE).put(run);
  await idbDone(tx);
  publishFlowChange(run, event ?? run.events.at(-1) ?? null);
}

export async function readFlowRun(id: string): Promise<FlowRun | null> {
  const db = await openSessionDb();
  const tx = db.transaction(FLOW_STORE, 'readonly');
  const row = await idbRequest<unknown>(tx.objectStore(FLOW_STORE).get(id));
  return isFlowRun(row) ? hydrateFlowRun(row) : null;
}

/** 全部流程记录摘要，按更新时间倒序——「可回访」的列表。 */
export async function listFlowRuns(limit = 50): Promise<FlowSummary[]> {
  const count = Math.min(LIST_LIMIT_MAX, Math.max(1, Math.floor(limit)));
  return (await readAllRuns()).sort(byUpdatedDesc).slice(0, count).map(summarizeFlow);
}

export async function activeFlowRunForSession(sessionId: string): Promise<FlowRun | null> {
  const runs = (await readAllRuns())
    .filter((run) => run.sessionId === sessionId && run.status === 'active')
    .sort(byUpdatedDesc);
  return runs[0] ?? null;
}

/** 当前会话最近的一条流程：优先进行中的，其次最近更新的——状态栏与回访入口用它。 */
export async function latestFlowRunForSession(sessionId: string): Promise<FlowRun | null> {
  const runs = (await readAllRuns())
    .filter((run) => run.sessionId === sessionId)
    .sort(byUpdatedDesc);
  return runs.find((run) => run.status === 'active') ?? runs[0] ?? null;
}

/** 仅在从磁盘接管会话时调用。此时旧的确认卡片已没有等待答复的工具调用。 */
export async function restoreFlowForSession(sessionId: string): Promise<FlowRun | null> {
  const run = await latestFlowRunForSession(sessionId);
  if (run?.status !== 'active' || run.stages[run.currentStage]?.status !== 'waiting') return run;
  const settled = settleFlowGateWithoutDecision(run, { outcome: 'interrupted' });
  await saveFlowRun(settled.run, settled.event);
  return settled.run;
}

export async function deleteFlowRun(id: string): Promise<boolean> {
  const existing = await readFlowRun(id);
  if (!existing) return false;
  const db = await openSessionDb();
  const tx = db.transaction(FLOW_STORE, 'readwrite');
  tx.objectStore(FLOW_STORE).delete(id);
  await idbDone(tx);
  return true;
}

/** 删除会话时一并清掉它名下的流程记录（会话没了，记录也不该留在「流程记录」里）。 */
export async function deleteFlowsForSession(sessionId: string): Promise<number> {
  const runs = (await readAllRuns()).filter((run) => run.sessionId === sessionId);
  if (runs.length === 0) return 0;
  const db = await openSessionDb();
  const tx = db.transaction(FLOW_STORE, 'readwrite');
  const store = tx.objectStore(FLOW_STORE);
  for (const run of runs) store.delete(run.id);
  await idbDone(tx);
  return runs.length;
}

export async function clearFlowRuns(): Promise<void> {
  const db = await openSessionDb();
  const tx = db.transaction(FLOW_STORE, 'readwrite');
  tx.objectStore(FLOW_STORE).clear();
  await idbDone(tx);
}
