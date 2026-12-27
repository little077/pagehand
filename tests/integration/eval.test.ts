import 'fake-indexeddb/auto';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { artifactStore } from '@/lib/context/artifact-store';
import * as debug from '@/lib/debug/mode';
import { beginRun, beginStep, createDebugTrace, finishStep } from '@/lib/debug/trace';
import { readSession } from '@/lib/sessions/store';
import { resetTasks } from '@/lib/tools/task-board';
import * as vfs from '@/lib/vfs/store';
import { reply, setup } from './scripted-agent';

const stream = vi.hoisted(() => vi.fn());
vi.mock('@earendil-works/pi-ai/api/openai-completions.lazy', () => ({
  openAICompletionsApi: () => ({ streamSimple: stream }),
}));

beforeEach(() => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  resetTasks();
  stream.mockReset().mockImplementation(() => reply('已完成'));
});

const file = { name: 'input.txt', mimeType: 'text/plain', size: 1, data: 'YQ==' };

function pauseUpload() {
  const save = vfs.putBinaryFile;
  let resume = () => {};
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const spy = vi.spyOn(vfs, 'putBinaryFile').mockImplementation(async (input) => {
    await pending;
    return save(input);
  });
  return { resume, spy };
}

describe('运行权与取消', () => {
  it('附件保存期间不能启动第二轮', async () => {
    const { session, messages } = setup();
    const { resume } = pauseUpload();
    const a = session.send('A', [], [file]);
    const b = session.send('B');
    resume();
    await Promise.all([a, b]);
    expect(messages.filter((m) => m.type === 'user_message').map((m) => m.text)).toEqual(['A']);
    expect(stream).toHaveBeenCalledTimes(1);
  });
  it.each(['stop', 'switch'])('存附件期间 %s 不启动模型、不继续写剩余附件', async (mode) => {
    const { session } = setup();
    const { resume, spy } = pauseUpload();
    const a = session.send('旧', [], [file, { ...file, name: 'other.txt' }]);
    const stop = mode === 'stop' ? session.abort() : session.newSession();
    resume();
    await Promise.all([a, stop]);
    expect(stream).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(session.busy).toBe(false);
    if (mode === 'switch') expect(session.items).toEqual([]);
    await session.send('新');
    expect(stream).toHaveBeenCalledOnce();
  });
  it('长消息外置期间取消也不能重置停止标志', async () => {
    const { session } = setup();
    const save = vi.spyOn(artifactStore, 'put').mockRejectedValueOnce(new Error('quota'));
    const turn = session.send('长'.repeat(8100));
    session.abort();
    await turn;
    expect(save).toHaveBeenCalledOnce();
    expect(stream).not.toHaveBeenCalled();
    expect(session.busy).toBe(false);
  });
  it('附件保存失败后可重新发送', async () => {
    const { session } = setup();
    vi.spyOn(vfs, 'putBinaryFile').mockRejectedValueOnce(new Error('quota'));
    await session.send('失败', [], [file]);
    expect(stream).not.toHaveBeenCalled();
    expect(session.busy).toBe(false);
    await session.send('新');
    expect(stream).toHaveBeenCalledOnce();
  });
});

describe('交付验收（固定模型回复，独立检查会话文件和事件）', () => {
  const path = 'files/result.csv';
  const prompt = '采集前 3 条记录，保存成 CSV';
  it.each([
    { name: '虚报文件', content: null, rows: null },
    { name: '少一行', content: 'id,title\n1,a\n2,b', rows: 2 },
    { name: '重复整行', content: 'id,title\n1,a\n2,b\n2,b', rows: 2 },
    { name: '含引号内换行', content: 'id,title\n1,"a\nb"\n2,b\n3,c', rows: 3 },
    { name: '超出指定数量', content: 'id,title\n1,a\n2,b\n3,c\n4,d', rows: 4 },
  ])('$name', async ({ content, rows }) => {
    const { session, messages } = setup();
    if (content)
      stream.mockReturnValueOnce(
        reply('', {
          type: 'toolCall',
          id: 'save',
          name: 'write_file',
          arguments: { path, content },
        }),
      );
    await session.send(prompt);
    const id = session.snapshot().sessionId ?? '';
    expect((await vfs.readTextFile(id, path))?.text ?? null).toBe(content);
    const info = messages.find((m) => m.type === 'run_end')?.info;
    expect(info).toMatchObject({ reason: 'completed', outcome: { csv: { expected: 3, rows } } });
    const record = await readSession(id);
    expect(record?.items.find((i) => i.kind === 'user')?.run).toEqual(info);
    expect(stream).toHaveBeenCalledTimes(content ? 2 : 1);
  });
  it.each(['采集 100 条岗位，导出 CSV', '提取前 20 行保存为CSV'])(
    '无文件时报告缺少凭据：%s',
    async (text) => {
      const { session, messages } = setup();
      await session.send(text);
      expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.csv?.rows).toBeNull();
    },
  );
  it.each([
    '采集前 2 条和前 3 条，分别保存成 CSV',
    '采集前 3 条，不要导出 CSV',
    '怎么保存前 3 条为 CSV？',
  ])('目标不明确时不推测数量：%s', async (text) => {
    const { session, messages } = setup();
    await session.send(text);
    expect(messages.find((m) => m.type === 'run_end')?.info.outcome).toBeUndefined();
  });
  it('文件读回失败时只显示未核实，不自动重写', async () => {
    const { session, messages } = setup();
    const read = vi.spyOn(vfs, 'readTextFile').mockRejectedValue(new Error('io'));
    stream.mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        id: 'save',
        name: 'write_file',
        arguments: { path, content: 'id,title\n1,a' },
      }),
    );
    await session.send(prompt);
    expect(messages.find((m) => m.type === 'run_end')?.info.outcome?.csv?.rows).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    expect(session.busy).toBe(false);
    expect(stream).toHaveBeenCalledTimes(2);
  });
  it('拒绝覆盖后保留原件，停止整轮', async () => {
    const { session, messages } = setup('deny');
    for (const content of ['original', 'replacement']) {
      stream.mockReturnValueOnce(
        reply('', {
          type: 'toolCall',
          id: content,
          name: 'write_file',
          arguments: { path, content },
        }),
      );
      await session.send(prompt);
    }
    expect(messages.findLast((m) => m.type === 'run_end')?.info.reason).toBe('permission_denied');
    expect((await vfs.readTextFile(session.snapshot().sessionId ?? '', path))?.text).toBe(
      'original',
    );
    expect(stream).toHaveBeenCalledTimes(3);
  });
  it.each([true, false])('正常收轮仍显示清单缺口，debug=%s', async (enabled) => {
    vi.spyOn(debug, 'debugModeEnabled').mockReturnValue(enabled);
    const { session, messages } = setup();
    stream.mockReturnValueOnce(
      reply('', {
        type: 'toolCall',
        id: 'plan',
        name: 'todo',
        arguments: { items: [{ text: '查资料', status: 'in_progress' }] },
      }),
    );
    await session.send('整理资料');
    expect(messages.find((m) => m.type === 'run_end')?.info).toMatchObject({
      reason: 'completed',
      outcome: { openTasks: 1 },
    });
    await session.send('你好');
    expect(messages.findLast((m) => m.type === 'run_end')?.info.outcome).toBeUndefined();
  });
});

describe('动作证据', () => {
  it.each(['list_tabs', 'inspect', 'read_page', 'screenshot'])(
    '点击后 %s 不得核销未验证动作',
    (tool) => {
      const run = beginRun(createDebugTrace(), {
        id: 'r',
        prompt: '点击',
        model: {
          supportsImages: false,
          modelId: 'test',
          baseUrl: 'https://example.com',
          presetId: 'custom',
        },
        toolset: [],
      });
      for (const name of ['interact', tool]) {
        const step = beginStep(run, { tool: name, toolCallId: name, args: { action: 'click' } });
        finishStep(run, step, {
          result: { details: { changed: true } },
          summary: 'ok',
          isError: false,
        });
      }
      expect(run.flags.unverifiedActions).toBe(1);
    },
  );
});
