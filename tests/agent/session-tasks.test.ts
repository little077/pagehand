import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { AgentSession } from '@/lib/agent/session';
import type { BgToUi, TaskItem } from '@/lib/ipc/protocol';
import { createSessionTitle } from '@/lib/sessions/record';
import { getTasks, resetTasks, setTasks } from '@/lib/tools/task-board';

interface Internals {
  sessionId: string | null;
  sessionCreatedAt: number;
  tasks: TaskItem[];
  syncTasksIfChanged(toolName: string): void;
  toRecord(): { tasks?: TaskItem[] };
  applyRecord(record: unknown): void;
}

function internalsOf(session: AgentSession): Internals {
  return session as unknown as Internals;
}

const TASKS: TaskItem[] = [
  { text: '查三篇攻略', status: 'completed' },
  { text: '整理成表', status: 'in_progress' },
];

beforeEach(() => {
  fakeBrowser.reset();
  resetTasks();
});

describe('任务清单跟着会话走', () => {
  it('todo 执行后同步给 UI，并写进会话记录', () => {
    const messages: BgToUi[] = [];
    const session = new AgentSession((message) => messages.push(message));
    const internals = internalsOf(session);
    internals.sessionId = 's-tasks';
    internals.sessionCreatedAt = Date.now();

    setTasks(TASKS);
    internals.syncTasksIfChanged('todo');

    expect(messages).toContainEqual({ type: 'tasks', tasks: TASKS });
    expect(internals.tasks).toHaveLength(2);
    expect(internals.toRecord().tasks).toEqual(TASKS);
  });

  it('其他工具不会触发清单同步', () => {
    const messages: BgToUi[] = [];
    const internals = internalsOf(new AgentSession((message) => messages.push(message)));
    internals.sessionId = 's-tasks-2';

    internals.syncTasksIfChanged('read_page');

    expect(messages).toHaveLength(0);
  });

  it('切回历史会话时把清单重新绑到当前会话', () => {
    const internals = internalsOf(new AgentSession(() => {}));
    internals.applyRecord({
      id: 's-restored',
      createdAt: 1,
      updatedAt: 1,
      title: createSessionTitle('恢复'),
      model: null,
      items: [],
      messages: [],
      tasks: TASKS,
    });

    expect(internals.tasks).toEqual(TASKS);
    expect(getTasks()).toEqual(TASKS);
  });
});
