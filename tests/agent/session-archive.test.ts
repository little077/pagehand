import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { AgentSession } from '@/lib/agent/session';
import { readTextFile } from '@/lib/vfs/store';

it('后台重启后同一会话的新旧归档都能按原路径读回', async () => {
  const sessionId = crypto.randomUUID();
  async function archive(text: string) {
    const session = new AgentSession(() => {}) as unknown as {
      sessionId: string;
      archiveCovered(text: string): Promise<string[]>;
    };
    session.sessionId = sessionId;
    const [ref] = await session.archiveCovered(text);
    return ref?.split('（')[0] ?? '';
  }

  const first = await archive('原始资料');
  const second = await archive('追加资料');
  expect(second).not.toBe(first);
  expect((await readTextFile(sessionId, first))?.text).toBe('原始资料');
  expect((await readTextFile(sessionId, second))?.text).toBe('追加资料');
});
