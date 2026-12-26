import 'fake-indexeddb/auto';

import type { ToolCall } from '@earendil-works/pi-ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { resetTasks } from '@/lib/tools/task-board';
import { readTextFile } from '@/lib/vfs/store';
import { reply, setup } from './scripted-agent';

const stream = vi.hoisted(() => vi.fn());
vi.mock('@earendil-works/pi-ai/api/openai-completions.lazy', () => ({
  openAICompletionsApi: () => ({ streamSimple: stream }),
}));

let seq = 0;
beforeEach(() => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  resetTasks();
  seq = 0;
  stream.mockReset().mockImplementation(() => reply('结束'));
});

function call(name: string, args: ToolCall['arguments'] = {}): ToolCall {
  return { type: 'toolCall', id: `op-${++seq}`, name, arguments: args };
}

function step(...calls: ToolCall[]) {
  stream.mockReturnValueOnce(reply('', ...calls));
}

function files(path: string) {
  return call('list_files', { path: `files/${path}` });
}

function modelInput(request: number) {
  return JSON.stringify(stream.mock.calls[request - 1]?.[1].messages);
}

describe('离线评测 · 无进展与恢复', () => {
  it('交替读取 A/B 先给一次建议，再停在第六步，同批写入不执行', async () => {
    const { session, messages } = setup();
    const path = 'files/unexpected.txt';
    for (const dir of 'ababa') step(files(dir));
    step(files('b'), call('write_file', { path, content: 'unexpected' }));
    await session.send('核对两个目录');
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('stuck');
    expect(stream).toHaveBeenCalledTimes(6);
    expect(modelInput(4)).not.toContain('【恢复建议】');
    expect(modelInput(6).match(/【恢复建议】/g)).toHaveLength(1);
    expect(await readTextFile(session.snapshot().sessionId ?? '', path)).toBeFalsy();
  });

  it('只改 limit 仍为空，第五次收轮。新一轮不继承旧结果', async () => {
    const { session, messages } = setup();
    for (let limit = 1; limit <= 5; limit++) step(call('list_files', { limit }));
    await session.send('查找文件');
    expect(modelInput(4)).toContain('search_files');
    expect(modelInput(4)).toContain('【恢复建议】');
    step(call('list_files', { limit: 6 }));
    await session.send('重新查看');
    expect(messages.filter((m) => m.type === 'run_end').map((m) => m.info.reason)).toEqual([
      'stuck',
      'completed',
    ]);
    expect(stream).toHaveBeenCalledTimes(7);
  });

  it('同批往返不会提前用光换方法的机会，下一次取得新信息可以继续', async () => {
    const { session, messages } = setup();
    step(...[...'ababab'].map(files));
    step(files('c'));
    step(files('b'));
    await session.send('检查目录');
    expect(modelInput(2)).toContain('【恢复建议】');
    expect(messages.some((m) => m.type === 'trace' && m.entry.title === '已获得新信息')).toBe(true);
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('completed');
    expect(stream).toHaveBeenCalledTimes(4);
  });

  it('不同工具轮流返回原结果也会停止', async () => {
    const { session, messages } = setup();
    for (let i = 0; i < 3; i++) {
      step(call('list_tabs'));
      step(files('a'));
    }
    await session.send('检查可用资料');
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('stuck');
    expect(stream).toHaveBeenCalledTimes(6);
    expect(modelInput(5)).toContain('【恢复建议】');
  });

  it('模型预算收尾优先，不再建议发起新的搜索', async () => {
    const { session, messages } = setup();
    session.setRunLimits({ enabled: true, maxIterations: 5 });
    for (const dir of 'ababa') step(files(dir));
    await session.send('检查文件');
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('iteration_limit');
    expect(modelInput(5)).not.toContain('【恢复建议】');
  });
});
