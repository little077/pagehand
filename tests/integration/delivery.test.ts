import * as vfs from '@/lib/vfs/store';
import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { resetTasks } from '@/lib/tools/task-board';
import { reply, setup } from './scripted-agent';

const stream = vi.hoisted(() => vi.fn());
vi.mock('@earendil-works/pi-ai/api/openai-completions.lazy', () => ({
  openAICompletionsApi: () => ({ streamSimple: stream }),
}));

beforeEach(() => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  resetTasks();
  stream.mockReset().mockImplementation(() => reply('全部完成'));
});

const goal = '采集 100 条岗位，导出 CSV';
const path = 'files/result.csv';
const save = (content: string, target = path) =>
  reply('', {
    type: 'toolCall',
    id: 'save',
    name: 'write_file',
    arguments: { path: target, content },
  });
const input = (index: number) => JSON.stringify(stream.mock.calls[index]?.[1].messages);

it('目标 100，实际 99 加一条重复，模型收尾前和用户都能看到缺口', async () => {
  const { session, messages } = setup();
  const rows = Array.from({ length: 99 }, (_, i) => String(i + 1));
  stream.mockReturnValueOnce(save(['岗位', ...rows, '99'].join('\n')));
  await session.send(goal);
  expect(input(0)).toContain('【交付计划】');
  expect(input(1)).toContain('还差 1 条');
  expect(stream).toHaveBeenCalledTimes(2);
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome).toMatchObject({
    delivery: {
      format: 'csv',
      expected: 100,
      check: { status: 'mismatch', rows: 99, duplicates: 1, path },
    },
  });
});

it('用户显式清单在首次请求前建立，不能被清空或跳过，按实际清单报告剩余', async () => {
  const { session, messages } = setup();
  const planned = '请按以下步骤执行：\n1. 核对标题\n2. 汇总结果';
  const todo = (id: string, items: { text: string; status: string }[]) =>
    reply('', { type: 'toolCall', id, name: 'todo', arguments: { items } });
  stream
    .mockReturnValueOnce(todo('clear', []))
    .mockReturnValueOnce(
      todo('skip', [
        { text: '核对标题', status: 'pending' },
        { text: '汇总结果', status: 'completed' },
      ]),
    )
    .mockReturnValueOnce(
      todo('update', [
        { text: '核对标题', status: 'completed' },
        { text: '汇总结果', status: 'in_progress' },
      ]),
    );
  await session.send(planned);
  expect(input(0)).toContain('【当前任务清单】0/2');
  expect(input(1)).toContain('请保留所有原文');
  expect(input(2)).toContain('请按指定顺序');
  expect(session.snapshot().tasks?.map((t) => t.status)).toEqual(['completed', 'in_progress']);
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.openTasks).toBe(1);
});

it('编辑补齐后撤销旧缺口，模型获得最新文件计数', async () => {
  const { session, messages } = setup('allow');
  stream.mockReturnValueOnce(save('id\n1')).mockReturnValueOnce(
    reply('', {
      type: 'toolCall',
      id: 'fix',
      name: 'edit_file',
      arguments: { path, old_text: '1', new_text: '1\n2' },
    }),
  );
  await session.send('收集 2 条，保存 CSV');
  expect(input(1)).toContain('还差 1 条');
  expect(input(2)).toContain('文件实测 2 条不同记录');
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.delivery?.check).toMatchObject({
    status: 'matched',
    rows: 2,
  });
});

it('导出文件随目录改名后仍能核验，下一轮不能复用旧文件', async () => {
  const { session, messages } = setup('allow');
  stream
    .mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        id: 'mkdir',
        name: 'create_dir',
        arguments: { path: 'files/work' },
      }),
    )
    .mockReturnValueOnce(save('id\n1', 'files/work/list.csv'))
    .mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        id: 'rename',
        name: 'move_file',
        arguments: { from: 'files/work', to: 'files/ready' },
      }),
    );
  for (let i = 0; i < 2; i++) await session.send('收集 1 条，保存 CSV');
  const checks = messages
    .filter((m) => m.type === 'run_end')
    .map((m) => m.info.outcome?.delivery?.check);
  expect(checks[0]).toMatchObject({ status: 'matched', path: 'files/ready/list.csv' });
  expect(checks[1]).toEqual({ status: 'missing', rows: null });
});

it('两份候选文件不能任选一份过关，删除多余版本后恢复核验', async () => {
  const { session, messages } = setup('allow');
  const second = 'files/alt.csv';
  stream
    .mockReturnValueOnce(save('id\n1'))
    .mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        id: 'second',
        name: 'write_file',
        arguments: { path: second, content: 'id\n2' },
      }),
    )
    .mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        id: 'remove',
        name: 'delete_file',
        arguments: { path: second },
      }),
    );
  await session.send('收集 1 条，保存 CSV');
  expect(input(2)).toContain('多个目标文件');
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.delivery?.check).toMatchObject({
    status: 'matched',
    path,
  });
});

it('暂时读不到时先提示，最终回读成功后按文件判分，不自动重写', async () => {
  const { session, messages } = setup();
  vi.spyOn(vfs, 'readTextFile').mockRejectedValueOnce(new Error('io'));
  const writer = vi.spyOn(vfs, 'putTextFile');
  stream.mockReturnValueOnce(save('id\n1'));
  await session.send('收集 1 条，保存 CSV');
  expect(input(1)).toContain('文件无法读回');
  expect(writer).toHaveBeenCalledTimes(1);
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.delivery?.check?.status).toBe(
    'matched',
  );
});

it('最终回读捕获写入后文件被移除，不能沿用较早的成功结果', async () => {
  const { session, messages } = setup();
  stream.mockReturnValueOnce(save('id\n1')).mockImplementationOnce(async () => {
    await vfs.removeFile(session.snapshot().sessionId ?? '', path);
    return reply('已交付');
  });
  await session.send('收集 1 条，保存 CSV');
  expect(input(1)).toContain('数量和格式符合');
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.delivery?.check?.status).toBe(
    'unreadable',
  );
});

it.each([
  ['TSV', 'id\ttitle\n1\tA\n2\tB', 'matched'],
  ['JSON', '[{"id":1},{"id":1}]', 'mismatch'],
  ['CSV', 'id,title\n1,a\n2', 'invalid'],
])('以实际 %s 文件判分，不采信模型自报完成', async (format, content, status) => {
  const { session, messages } = setup();
  stream.mockReturnValueOnce(save(content, `files/data.${format.toLowerCase()}`));
  await session.send(`采集 2 条，导出 ${format}`);
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.delivery?.check?.status).toBe(
    status,
  );
});

it('编号任务里模型抢先将交付打勾时，清单保留，文件核验独立', async () => {
  const { session, messages } = setup();
  const steps = ['采集 2 条', '导出 CSV'];
  stream.mockReturnValueOnce(
    reply('', {
      type: 'toolCall',
      id: 'done',
      name: 'todo',
      arguments: { items: steps.map((text) => ({ text, status: 'completed' })) },
    }),
  );
  await session.send('请按以下步骤执行：\n1. 采集 2 条\n2. 导出 CSV');
  expect(input(1)).toContain('目标文件尚未通过核验');
  expect(messages.find((m) => m.type === 'run_end')?.info.outcome).toMatchObject({
    openTasks: 2,
    delivery: { check: { status: 'missing' } },
  });
});

it('反复尝试清空用户清单会触发循环保护，清单保持完整', async () => {
  const { session, messages } = setup();
  for (let i = 0; i < 4; i++)
    stream.mockReturnValueOnce(
      reply('', { type: 'toolCall', id: String(i), name: 'todo', arguments: { items: [] } }),
    );
  await session.send('任务清单\n1. 查找\n2. 汇总');
  expect(stream).toHaveBeenCalledTimes(4);
  expect(input(2)).toContain('【恢复建议】');
  expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('stuck');
  expect(session.snapshot().tasks?.map((task) => task.text)).toEqual(['查找', '汇总']);
});
