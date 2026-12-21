import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TaskBoard } from '@/entrypoints/sidepanel/components/TaskBoard';
import type { TaskItem } from '@/lib/ipc/protocol';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tasks: TaskItem[] = [
  { text: '杭州试采 Agent 方向前 5 个岗位并保存底稿', status: 'in_progress' },
];

const container = document.createElement('div');
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(running: boolean) {
  act(() => root.render(createElement(TaskBoard, { tasks, running })));
}

function expand() {
  act(() => {
    container.querySelector('button')?.click();
  });
}

describe('任务清单运行状态', () => {
  it('任务在跑时，进行中的项显示转圈', () => {
    render(true);
    expand();
    expect(container.querySelector('.animate-spin')).not.toBeNull();
  });

  it('停止或等待用户回答后，进行中的项不再转圈', () => {
    render(false);
    expand();
    expect(container.textContent).toContain('杭州试采 Agent 方向前 5 个岗位并保存底稿');
    expect(container.querySelector('.animate-spin')).toBeNull();
  });
});
