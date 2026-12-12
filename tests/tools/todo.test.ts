import { beforeEach, describe, expect, it } from 'vitest';
import {
  getTasks,
  MAX_TASKS,
  normalizeTasks,
  renderTasks,
  renderTasksForPrompt,
  resetTasks,
} from '@/lib/tools/task-board';
import { todoTool } from '@/lib/tools/todo';

beforeEach(() => {
  resetTasks();
});

describe('任务清单归一化', () => {
  it('去重、去空、只保留一条进行中', () => {
    const items = normalizeTasks([
      { text: '  查三篇攻略  ', status: 'completed' },
      { text: '查三篇攻略', status: 'pending' },
      { text: '', status: 'pending' },
      { text: '整理成表', status: 'in_progress' },
      { text: '写行程', status: 'in_progress' },
    ]);

    expect(items).toEqual([
      { text: '查三篇攻略', status: 'completed' },
      { text: '整理成表', status: 'in_progress' },
      { text: '写行程', status: 'pending' },
    ]);
  });

  it('未知状态按待办处理，超过上限截断', () => {
    const raw = Array.from({ length: MAX_TASKS + 3 }, (_, index) => ({
      text: `任务 ${index}`,
      status: 'weird',
    }));
    const items = normalizeTasks(raw);

    expect(items).toHaveLength(MAX_TASKS);
    expect(items.every((item) => item.status === 'pending')).toBe(true);
  });

  it('非数组输入得到空清单', () => {
    expect(normalizeTasks(undefined)).toEqual([]);
    expect(normalizeTasks('清单')).toEqual([]);
  });
});

describe('任务清单渲染', () => {
  const items = normalizeTasks([
    { text: '查攻略', status: 'completed' },
    { text: '整理成表', status: 'in_progress' },
    { text: '写行程', status: 'pending' },
  ]);

  it('给模型的清单带进度和当前项', () => {
    const text = renderTasks(items);
    expect(text).toContain('1/3 完成');
    expect(text).toContain('正在做：整理成表');
    expect(text).toContain('[x] 查攻略');
    expect(text).toContain('[>] 整理成表');
  });

  it('注入提示只在不全完成时出现', () => {
    expect(renderTasksForPrompt(items)).toContain('【当前任务清单】');

    const done = normalizeTasks([{ text: '查攻略', status: 'completed' }]);
    expect(renderTasksForPrompt(done)).toBe('');
  });
});

describe('todo 工具', () => {
  it('执行后把完整清单写进状态，并返回带进度的文本', async () => {
    const result = await todoTool.execute(
      'call-1',
      {
        items: [
          { text: '查攻略', status: 'completed' },
          { text: '整理成表', status: 'in_progress' },
        ],
      },
      undefined,
    );

    expect(result.isError).not.toBe(true);
    const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
    expect(text).toContain('1/2 完成');
    expect(getTasks()).toHaveLength(2);
    expect(result.details).toMatchObject({ total: 2, done: 1, hasCurrent: true });
  });

  it('传空数组等于清空清单', async () => {
    await todoTool.execute('call-2', { items: [{ text: '查攻略', status: 'pending' }] }, undefined);
    const result = await todoTool.execute('call-3', { items: [] }, undefined);

    expect(result.isError).not.toBe(true);
    expect(getTasks()).toEqual([]);
  });

  it('全是空文本时报错，且不动已有清单', async () => {
    await todoTool.execute('call-4', { items: [{ text: '查攻略', status: 'pending' }] }, undefined);
    const result = await todoTool.execute(
      'call-5',
      { items: [{ text: '   ', status: 'pending' }] },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'empty_text' });
    expect(getTasks()).toHaveLength(1);
  });
});
