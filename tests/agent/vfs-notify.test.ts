import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { AgentSession } from '@/lib/agent/session';
import type { BgToUi } from '@/lib/ipc/protocol';

interface Internals {
  sessionId: string | null;
  notifyVfsIfChanged(toolName: string): void;
}

function internalsOf(session: AgentSession): Internals {
  return session as unknown as Internals;
}

beforeEach(() => {
  fakeBrowser.reset();
});

describe('会话文件变更通知', () => {
  it('写文件类工具执行后推送 vfs_changed，只读工具不推', () => {
    const messages: BgToUi[] = [];
    const session = new AgentSession((message) => messages.push(message));
    const internals = internalsOf(session);
    internals.sessionId = 's-vfs';

    internals.notifyVfsIfChanged('write_file');
    internals.notifyVfsIfChanged('delete_file');
    internals.notifyVfsIfChanged('fetch_url');
    internals.notifyVfsIfChanged('read_file');
    internals.notifyVfsIfChanged('read_page');

    expect(messages).toEqual([
      { type: 'vfs_changed', sessionId: 's-vfs' },
      { type: 'vfs_changed', sessionId: 's-vfs' },
      { type: 'vfs_changed', sessionId: 's-vfs' },
    ]);
  });
});
