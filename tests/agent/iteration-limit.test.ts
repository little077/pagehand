import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { AgentSession } from '@/lib/agent/session';
import type { BgToUi } from '@/lib/ipc/protocol';

interface Internals {
  streamingId: string | null;
  items: Array<Record<string, unknown>>;
  runUserId: string | null;
  runUsage: { calls: number; tokens: number; cacheRead: number };
  runStopReason: string | null;
  iterationLimitEnabled: boolean;
  maxIterations: number;
  agent: { abort(): void } | null;
  handleEvent(event: unknown): void;
}

function setup(calls: number) {
  const messages: BgToUi[] = [];
  const session = new AgentSession((message) => messages.push(message));
  const internals = session as unknown as Internals;
  internals.streamingId = 'a-1';
  internals.items.push({ kind: 'assistant', id: 'a-1', text: '', status: 'streaming' });
  internals.runUserId = 'u-1';
  internals.runUsage.calls = calls;
  internals.runStopReason = null;
  internals.iterationLimitEnabled = true;
  internals.maxIterations = 150;
  internals.agent = { abort: vi.fn() };
  return { internals, messages };
}

function assistantMessage(blocks: unknown[]) {
  return {
    type: 'message_end',
    message: {
      role: 'assistant',
      content: blocks,
      stopReason: 'toolUse',
      usage: { totalTokens: 10, input: 5, output: 5, cacheRead: 0, cacheWrite: 0 },
    },
  };
}

const TOOL_CALL = { type: 'toolCall', id: 'tc-1', name: 'read_page', arguments: {} };

describe('单轮迭代上限', () => {
  it('第 150 次模型回复还带工具调用时中止本轮并记为 iteration_limit', () => {
    const { internals, messages } = setup(149);

    internals.handleEvent(assistantMessage([TOOL_CALL]));

    expect(internals.runUsage.calls).toBe(150);
    expect(internals.runStopReason).toBe('iteration_limit');
    // 不能在 pi 为整批调用补齐 toolResult 前中断它。
    expect(internals.agent?.abort).not.toHaveBeenCalled();
    expect(messages).toContainEqual(
      expect.objectContaining({ type: 'run_progress', calls: 150, limit: 150 }),
    );
  });

  it('第 150 次是纯文本最终回答时正常结束，不中止', () => {
    const { internals } = setup(149);

    internals.handleEvent(assistantMessage([{ type: 'text', text: '做完了' }]));

    expect(internals.runUsage.calls).toBe(150);
    expect(internals.runStopReason).toBeNull();
    expect(internals.agent?.abort).not.toHaveBeenCalled();
  });

  it('关闭开关后不带上限，继续执行不中止', () => {
    const { internals, messages } = setup(149);
    internals.iterationLimitEnabled = false;

    internals.handleEvent(assistantMessage([TOOL_CALL]));

    expect(internals.runStopReason).toBeNull();
    expect(internals.agent?.abort).not.toHaveBeenCalled();
    expect(messages).toContainEqual(
      expect.objectContaining({ type: 'run_progress', calls: 150, limit: null }),
    );
  });
});
