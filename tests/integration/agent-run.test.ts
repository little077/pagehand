import 'fake-indexeddb/auto';
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type ToolCall,
} from '@earendil-works/pi-ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { AgentSession } from '@/lib/agent/session';
import type { BgToUi } from '@/lib/ipc/protocol';
import { readSession } from '@/lib/sessions/store';
import { getTasks, resetTasks } from '@/lib/tools/task-board';

const stream = vi.hoisted(() => vi.fn());
vi.mock('@earendil-works/pi-ai/api/openai-completions.lazy', () => ({
  openAICompletionsApi: () => ({ streamSimple: stream }),
}));

function assistantMessage(text: string, ...calls: ToolCall[]): AssistantMessage {
  const message: AssistantMessage = {
    role: 'assistant',
    api: 'openai-completions',
    provider: 'test',
    model: 'test',
    timestamp: Date.now(),
    stopReason: calls.length ? 'toolUse' : 'stop',
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    content: [{ type: 'text', text }, ...calls],
  };
  return message;
}

function reply(text: string, ...calls: ToolCall[]) {
  const message = assistantMessage(text, ...calls);
  const events = createAssistantMessageEventStream();
  events.push({ type: 'start', partial: message });
  events.push({ type: 'done', reason: calls.length ? 'toolUse' : 'stop', message });
  events.end();
  return events;
}

function setup(onPermission: 'deny' | 'stop' | 'allow' = 'deny') {
  const messages: BgToUi[] = [];
  const session = new AgentSession((message) => {
    messages.push(message);
    if (message.type === 'interaction_open') {
      queueMicrotask(() => {
        if (onPermission === 'stop') session.abort();
        else
          session.respondInteraction({
            toolCallId: message.item.toolCallId,
            status: onPermission === 'allow' ? 'answered' : 'denied',
          });
      });
    }
  });
  session.applyConfig({
    presetId: 'custom',
    baseUrl: 'https://example.com',
    apiKey: 'test',
    modelId: 'test',
  });
  return { session, messages };
}

beforeEach(() => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
  resetTasks();
  stream.mockReset().mockImplementation(() => reply('已完成'));
});

describe('Agent 运行与工具授权', () => {
  it('混合批次拒绝后不执行后续任务，不再请求模型，保留配对记录且新任务可运行', async () => {
    const { session, messages } = setup();
    stream.mockReturnValueOnce(
      reply('', { type: 'toolCall', id: 'todo', name: 'list_files', arguments: {} }),
    );
    await session.send('先查看文件');
    stream.mockClear();
    vi.spyOn(browser.tabs, 'get').mockResolvedValue({
      id: 2,
      active: false,
      url: 'https://example.com',
    } as never);
    stream.mockReturnValueOnce(
      reply(
        '我先看看',
        { type: 'toolCall', id: 'before', name: 'list_files', arguments: {} },
        { type: 'toolCall', id: 'read', name: 'read_tab', arguments: { tab_id: 2 } },
        {
          type: 'toolCall',
          id: 'todo',
          name: 'todo',
          arguments: { items: [{ text: '不应写入', status: 'pending' }] },
        },
      ),
    );
    await session.send('读取另一个标签页');
    expect(
      session.items.find((item) => item.kind === 'tool' && item.toolCallId === 'todo'),
    ).toMatchObject({
      name: 'list_files',
      status: 'ok',
    });
    expect(getTasks()).toEqual([]);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(messages).toContainEqual(
      expect.objectContaining({
        type: 'run_end',
        info: expect.objectContaining({ reason: 'permission_denied' }),
      }),
    );
    const record = await readSession(session.snapshot().sessionId ?? '');
    expect(record?.messages).toContainEqual(
      expect.objectContaining({ role: 'toolResult', toolCallId: 'before', isError: false }),
    );
    for (const toolCallId of ['read', 'todo']) {
      expect(record?.messages).toContainEqual(
        expect.objectContaining({ role: 'toolResult', toolCallId, isError: true }),
      );
    }
    await session.send('新任务');
    expect(stream).toHaveBeenCalledTimes(2);
    expect(session.items.at(-1)).toMatchObject({ kind: 'assistant', text: '已完成' });
  });
});
