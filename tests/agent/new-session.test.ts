import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { AgentSession } from '@/lib/agent/session';
import type { BgToUi, ChatItem, TraceEntry } from '@/lib/ipc/protocol';

interface SessionInternals {
  sessionId: string | null;
  items: ChatItem[];
  trace: TraceEntry[];
  running: Promise<void> | null;
}

function internalsOf(session: AgentSession): SessionInternals {
  return session as unknown as SessionInternals;
}

beforeEach(() => {
  fakeBrowser.reset();
});

describe('AgentSession.newSession', () => {
  it('等上一轮收尾后才清空，避免旧轮的补发事件漏进新会话', async () => {
    const messages: BgToUi[] = [];
    const session = new AgentSession((message) => messages.push(message));
    const internals = internalsOf(session);
    internals.sessionId = 's-1';
    internals.items = [{ kind: 'user', id: 'u-1', text: '查一下' }];
    internals.trace = [{ id: 'tr-1', at: 1, kind: 'run', title: '收到任务' }];

    let finishRun = () => {};
    internals.running = new Promise<void>((resolve) => {
      finishRun = resolve;
    });

    const switching = session.newSession();

    // 旧轮还在收尾：不能提前清空，也不能发 session_switched。
    expect(internals.sessionId).toBe('s-1');
    expect(internals.items).toHaveLength(1);
    expect(messages.some((message) => message.type === 'session_switched')).toBe(false);

    finishRun();
    await switching;

    expect(internals.sessionId).toBeNull();
    expect(internals.items).toEqual([]);
    expect(internals.trace).toEqual([]);
    expect(messages.find((message) => message.type === 'session_switched')).toMatchObject({
      sessionId: null,
      items: [],
      trace: [],
    });
  });
});
