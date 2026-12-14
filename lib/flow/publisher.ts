import type { FlowEvent, FlowRun } from './types';

type FlowChangeListener = (run: FlowRun, event: FlowEvent | null) => void;

let listener: FlowChangeListener | null = null;

/**
 * 流程写入后的唯一发布口：AgentSession 在这里挂一个监听，把变化同步成当前流程快照、
 * 界面事件、运行 trace 与诊断备注。工具只负责写库，不直接碰会话。
 */
export function bindFlowChangeListener(next: FlowChangeListener | null): void {
  listener = next;
}

export function publishFlowChange(run: FlowRun, event: FlowEvent | null): void {
  if (!listener) return;
  try {
    listener(run, event);
  } catch (error) {
    // 订阅方（推送界面或记日志）失败不能反过来让流程写入失败。
    console.error('[pagehand] flow change listener failed', error);
  }
}
