import 'fake-indexeddb/auto';
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type ToolCall,
} from '@earendil-works/pi-ai';
import { streamSimple } from '@earendil-works/pi-ai/api/openai-completions';
import { transformMessages } from '@earendil-works/pi-ai/api/transform-messages';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { ContextRunner } from '@/lib/agent/context-runner';
import { AgentSession } from '@/lib/agent/session';
import { TURN_NUDGE_PROMPT } from '@/lib/agent/turn-guard';
import * as debugMode from '@/lib/debug/mode';
import { traceSummaryMarkdown } from '@/lib/debug/trace';
import { DELIVERY_FLOW } from '@/lib/flow/defs';
import { createFlowRun, submitFlowStage } from '@/lib/flow/engine';
import { readFlowRun, saveFlowRun } from '@/lib/flow/store';
import type { BgToUi } from '@/lib/ipc/protocol';
import { planFork, trimMessages } from '@/lib/sessions/fork';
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

async function fillContext(session: AgentSession) {
  // 128K 窗口下，前一段可压缩，后一段落在最近 20% 的保留区。
  stream.mockReturnValueOnce(reply('资料'.repeat(14_000)));
  await session.send('整理第一批');
  const recent = assistantMessage('记录'.repeat(14_000));
  recent.usage.totalTokens = 100_000;
  const events = createAssistantMessageEventStream();
  events.push({ type: 'start', partial: recent });
  events.push({ type: 'done', reason: 'stop', message: recent });
  events.end();
  stream.mockReturnValueOnce(events);
  await session.send('整理第二批');
  stream.mockClear();
}

describe('主模型请求的超时与取消', () => {
  beforeEach(() => {
    vi.spyOn(browser.runtime, 'getPlatformInfo').mockImplementation(
      async () => ({ os: 'win', arch: 'x86-64' }) as const,
    );
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
  });
  afterEach(() => vi.useRealTimers());

  async function startRequest(session: AgentSession) {
    const events = createAssistantMessageEventStream();
    const partial = assistantMessage('');
    let startedAt = 0;
    stream.mockImplementationOnce((_, __, { signal }: { signal: AbortSignal }) => {
      startedAt = Date.now();
      signal.addEventListener(
        'abort',
        () => {
          events.push({
            type: 'error',
            reason: 'aborted',
            error: { ...partial, stopReason: 'aborted' },
          });
        },
        { once: true },
      );
      return events;
    });
    const done = session.send('分析');
    await vi.waitFor(() => expect(startedAt).toBeGreaterThan(0));
    const advanceTo = (ms: number) => vi.advanceTimersByTimeAsync(startedAt + ms - Date.now());
    return { events, partial, done, advanceTo };
  }

  it('任务初始化时停止，不发出模型请求', async () => {
    const { session, messages } = setup();
    const turn = session.send('立即停止');
    session.abort();
    await turn;
    expect(stream).not.toHaveBeenCalled();
    expect(messages.find((m) => m.type === 'run_end')?.info).toMatchObject({
      reason: 'aborted',
      calls: 0,
    });
  });

  it('重试后一直没有响应头，按第一次请求的时间提醒并取消，只记录一次调用', async () => {
    vi.spyOn(debugMode, 'debugModeEnabled').mockReturnValue(true);
    const { session, messages } = setup();
    stream.mockImplementationOnce(streamSimple);
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('busy', { status: 503, headers: { 'retry-after-ms': '15000' } }),
      )
      .mockImplementation(
        (_, init) =>
          new Promise((_, reject) => {
            const signal = init?.signal;
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
      );
    const done = session.send('分析');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    const startedAt = session.snapshot().debugTrace?.runs.at(-1)?.llmEvents?.[0]?.startedAt;
    assert.isDefined(startedAt);
    const advanceTo = (ms: number) => vi.advanceTimersByTimeAsync(startedAt + ms - Date.now());
    await advanceTo(45_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(session.snapshot().progress?.activity).toContain('模型响应较慢');
    await advanceTo(119_999);
    expect(session.busy).toBe(true);
    await advanceTo(120_000);
    expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(session.busy).toBe(false);
    await done;
    expect(messages.find((m) => m.type === 'run_end')?.info).toMatchObject({
      reason: 'llm_timeout',
      calls: 1,
    });
    expect(session.snapshot().debugTrace?.runs.at(-1)?.llmEvents).toMatchObject([
      { stalled: true, timedOut: true, durationMs: 120_000 },
    ]);
  });

  it('流中断后从最后一次输出计时，保留已收到的正文', async () => {
    const { session, messages } = setup();
    const { events, partial, done, advanceTo } = await startRequest(session);
    await advanceTo(12_345);
    events.push({ type: 'start', partial });
    events.push({ type: 'text_delta', partial, contentIndex: 0, delta: '第一段' });
    await advanceTo(132_344);
    expect(session.busy).toBe(true);
    await advanceTo(132_345);
    expect(session.busy).toBe(false);
    await done;
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('llm_timeout');
    expect(session.items.at(-1)).toMatchObject({ kind: 'assistant', text: '第一段' });
  });

  it('推理和工具参数能保活，十分钟上限包含等待响应头的时间', async () => {
    const { session, messages } = setup();
    const { events, partial, done, advanceTo } = await startRequest(session);
    await advanceTo(100_000);
    events.push({ type: 'start', partial });
    for (let i = 1; i <= 5; i++) {
      await advanceTo(i * 100_000);
      events.push({
        type: i % 2 ? 'thinking_delta' : 'toolcall_delta',
        partial,
        contentIndex: 0,
        delta: '片段',
      });
    }
    await advanceTo(599_999);
    expect(session.busy).toBe(true);
    await advanceTo(600_000);
    expect(session.busy).toBe(false);
    await done;
    expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe('llm_timeout');
  });

  it('重试等待中停止后能立即再发，旧请求不再重试或干扰新任务', async () => {
    const { session, messages } = setup();
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        async () => new Response('busy', { status: 503, headers: { 'retry-after-ms': '15000' } }),
      );
    stream.mockImplementationOnce(streamSimple);
    const turn = session.send('第一次');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(10_000);
    session.abort();
    await turn;
    expect(session.busy).toBe(false);
    const { events, partial, done, advanceTo } = await startRequest(session);
    await advanceTo(115_000);
    expect(session.busy).toBe(true);
    events.push({
      type: 'done',
      reason: 'stop',
      message: { ...partial, content: [{ type: 'text', text: '正常' }] },
    });
    await done;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fetch).toHaveBeenCalledOnce();
    expect(messages.filter((m) => m.type === 'run_end').map((m) => m.info.reason)).toEqual([
      'aborted',
      'completed',
    ]);
  });
});

describe('Agent 的可见输出与实时进度', () => {
  it('等待手动压缩时停止新任务，立即退出且不取消原摘要', async () => {
    const { session } = setup();
    await fillContext(session);
    const summary = createAssistantMessageEventStream();
    stream.mockReturnValueOnce(summary);
    const manual = session.compactContext();
    const prepare = vi.spyOn(ContextRunner.prototype, 'prepare');
    try {
      await vi.waitFor(() => expect(stream).toHaveBeenCalledOnce());
      const turn = session.send('继续整理');
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
      session.abort();
      await vi.waitFor(() => expect(session.busy).toBe(false));
      await turn;
      expect(stream).toHaveBeenCalledOnce();
    } finally {
      const message = assistantMessage('{"goal":"汇总资料"}');
      summary.push({ type: 'done', reason: 'stop', message });
      summary.end();
      await manual;
    }
    expect(session.snapshot().context?.checkpoint?.degraded).toBe(false);
    expect(session.snapshot().context?.compactionCount).toBe(0);
  });

  it('压缩后自动催办不重置次数，下一条用户消息重置次数并保留摘要', async () => {
    const { session } = setup();
    await fillContext(session);
    stream
      .mockReturnValueOnce(reply('{"goal":"汇总资料"}'))
      .mockReturnValueOnce(reply('我先看看'))
      .mockReturnValueOnce(reply('汇总完成'));
    await session.send('汇总');
    expect(stream).toHaveBeenCalledTimes(3);
    const snapshot = session.snapshot();
    expect(snapshot.context?.compactionCount).toBe(1);
    const checkpoint = snapshot.context?.checkpoint;
    expect(checkpoint?.degraded).toBe(false);

    await session.send('还有什么补充？');
    expect(session.snapshot().context?.compactionCount).toBe(0);
    expect(session.snapshot().context?.checkpoint).toEqual(checkpoint);
    const record = await readSession(snapshot.sessionId ?? '');
    expect(record?.checkpoints?.[0]?.workingMemory.goal).toBe('汇总资料');
  });

  it('接口还没返回流式消息时，进度已经计入本次请求，后续不会重复计数', async () => {
    vi.spyOn(debugMode, 'debugModeEnabled').mockReturnValue(true);
    const { session, messages } = setup();
    let waiting: ReturnType<AgentSession['snapshot']>['progress'];
    stream.mockImplementationOnce(() => {
      waiting = session.snapshot().progress;
      return reply('42');
    });
    await session.send('37 加 5');
    expect(waiting).toMatchObject({ calls: 1, activity: '正在等待模型响应' });
    expect(
      messages.filter((event) => event.type === 'run_progress').map((progress) => progress.calls),
    ).toEqual([0, 1, 1]);
    expect(messages.find((event) => event.type === 'run_end')?.info.calls).toBe(1);
    expect(session.snapshot().debugTrace?.runs.at(-1)?.llmEvents).toHaveLength(1);
  });

  it('计划、工具和回答分开记录，正常收尾才标最终回答，侧栏重连能拿到进度', async () => {
    vi.spyOn(debugMode, 'debugModeEnabled').mockReturnValue(true);
    const { session, messages } = setup();
    const msg = assistantMessage('我会先读取文件列表。', {
      type: 'toolCall',
      id: 'files',
      name: 'list_files',
      arguments: {},
    });
    msg.content.unshift({
      type: 'thinking',
      thinking: '不可公开内容',
      thinkingSignature: JSON.stringify([
        { type: 'reasoning.text', text: '不显示原文' },
        { type: 'reasoning.encrypted', data: '隐藏字段' },
        { type: 'reasoning.summary', summary: '核对文件范围。' },
      ]),
    });
    const events = createAssistantMessageEventStream();
    events.push({ type: 'start', partial: msg });
    events.push({ type: 'thinking_delta', contentIndex: 0, delta: '不可公开内容', partial: msg });
    events.push({ type: 'thinking_end', contentIndex: 0, content: '不可公开内容', partial: msg });
    events.push({
      type: 'text_delta',
      contentIndex: 1,
      delta: '我会先读取文件列表。',
      partial: msg,
    });
    events.push({ type: 'done', reason: 'toolUse', message: msg });
    events.end();
    let snapshot: ReturnType<AgentSession['snapshot']>['progress'];
    stream.mockReturnValueOnce(events).mockImplementationOnce(() => {
      snapshot = session.snapshot().progress;
      return reply('文件列表已核对。');
    });
    await session.send('看文件');
    expect(snapshot).toMatchObject({ steps: 1, failed: 0, calls: 2 });
    expect(session.snapshot().progress).toBeNull();
    const run = session.snapshot().debugTrace?.runs.at(-1);
    expect(run?.assistantMessages).toMatchObject([
      {
        call: 1,
        text: '我会先读取文件列表。',
        messageType: 'progress',
        toolCallIds: ['files'],
        reasoningSummary: '核对文件范围。',
      },
      { call: 2, text: '文件列表已核对。', messageType: 'final', toolCallIds: [] },
    ]);
    expect(run?.firstTextAt).toBeTypeOf('number');
    expect(run?.lastTextAt).toBeTypeOf('number');
    expect(run?.answer).toBe('文件列表已核对。');
    expect(run?.progressEvents?.some((event) => event.toolCallId === 'files' && event.result)).toBe(
      true,
    );
    expect(messages.findIndex((event) => event.type === 'assistant_summary')).toBeGreaterThan(-1);
    expect(messages.findIndex((event) => event.type === 'assistant_summary')).toBeLessThan(
      messages.findIndex((event) => event.type === 'assistant_delta'),
    );
    expect(messages).toContainEqual(
      expect.objectContaining({ type: 'run_progress', activity: '模型正在分析', calls: 1 }),
    );
    expect(messages).toContainEqual(
      expect.objectContaining({ type: 'assistant_end', reasoningSummary: '核对文件范围。' }),
    );
    expect(JSON.stringify(messages)).not.toMatch(/不可公开内容|不显示原文|隐藏字段/);
    const trace = session.snapshot().debugTrace;
    if (!trace) throw new Error('缺少运行记录');
    const markdown = traceSummaryMarkdown(trace);
    expect(markdown).toContain('模型输出时间线');
    expect(markdown).toContain('执行进度');
    expect(markdown.split('### 最终回答')[1]).not.toContain('我会先');
    const restored = setup().session;
    await restored.restore();
    expect(restored.items).toContainEqual(
      expect.objectContaining({ kind: 'assistant', reasoningSummary: '核对文件范围。' }),
    );
  });

  it('只有流式增量包含正文时，工具开始后仍保留它，空增量不算新正文', async () => {
    vi.spyOn(debugMode, 'debugModeEnabled').mockReturnValue(true);
    const { session, messages } = setup();
    const message = assistantMessage('', {
      type: 'toolCall',
      name: 'list_files',
      id: 'files',
      arguments: {},
    });
    const events = createAssistantMessageEventStream();
    events.push({ type: 'start', partial: message });
    events.push({ type: 'text_delta', contentIndex: 0, delta: ' ', partial: message });
    events.push({ type: 'text_delta', contentIndex: 0, delta: '先核对文件。', partial: message });
    events.push({ type: 'done', reason: 'toolUse', message });
    events.end();
    stream.mockReturnValueOnce(events);
    await session.send('查文件');
    const deltaIndex = messages.findIndex((event) => event.type === 'assistant_delta');
    const visibleIndex = messages.findIndex(
      (event) => event.type === 'run_progress' && event.activity === '正在生成正文',
    );
    expect(deltaIndex).toBeGreaterThan(-1);
    expect(visibleIndex).toBeGreaterThan(deltaIndex);
    expect(session.items).toContainEqual(
      expect.objectContaining({ kind: 'assistant', text: ' 先核对文件。', status: 'done' }),
    );
    expect(session.snapshot().debugTrace?.runs.at(-1)?.assistantMessages?.[0]?.text).toBe(
      ' 先核对文件。',
    );
  });

  it('工具后中止保留过程说明，不把最后一个计划当最终回答', async () => {
    vi.spyOn(debugMode, 'debugModeEnabled').mockReturnValue(true);
    const { session } = setup();
    const partial = assistantMessage('已查看一部分');
    partial.stopReason = 'aborted';
    const events = createAssistantMessageEventStream();
    events.push({ type: 'start', partial });
    events.push({ type: 'error', reason: 'aborted', error: partial });
    events.end();
    stream
      .mockReturnValueOnce(
        reply('先看文件。', { type: 'toolCall', name: 'list_files', id: 'before', arguments: {} }),
      )
      .mockReturnValueOnce(events);
    await session.send('看文件');
    const run = session.snapshot().debugTrace?.runs.at(-1);
    expect(run?.answer).toBe('');
    expect(run).toMatchObject({ status: 'stopped', stopReason: 'aborted' });
    expect(stream).toHaveBeenCalledTimes(2);
    expect(run?.assistantMessages?.map((entry) => entry.messageType)).toEqual([
      'progress',
      'partial',
    ]);
  });
});

describe('Agent 运行与工具授权', () => {
  it('打开标签页后模型请求遇到 503，只重试请求，不重放工具或重复记录回复', async () => {
    const { session, messages } = setup();
    const create = vi.spyOn(browser.tabs, 'create');
    const url = 'https://example.org/';
    stream
      .mockReturnValueOnce(
        reply('', {
          type: 'toolCall',
          id: 'open',
          name: 'tab',
          arguments: { action: 'open', url, wait: false },
        }),
      )
      .mockImplementationOnce(streamSimple);
    const chunk = { choices: [{ index: 0, delta: { content: '已打开' }, finish_reason: 'stop' }] };
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('不应再发起请求'))
      .mockResolvedValueOnce(
        new Response('busy', { status: 503, headers: { 'retry-after-ms': '1' } }),
      )
      .mockResolvedValueOnce(
        new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      );

    await session.send(`打开 ${url}`);
    expect(create).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(stream).toHaveBeenCalledTimes(2);
    expect(messages.find((event) => event.type === 'run_end')?.info).toMatchObject({
      reason: 'completed',
      calls: 2,
    });
    expect(session.items.filter((item) => item.kind === 'tool')).toMatchObject([
      { name: 'tab', status: 'ok' },
    ]);
    expect(
      session.items.filter((item) => item.kind === 'assistant' && item.text === '已打开'),
    ).toHaveLength(1);
  });

  it.each(['aborted', 'error'] as const)(
    '模型生成工具参数时 %s，恢复会话并续聊不会发送孤立的结果',
    async (reason) => {
      const { session, messages } = setup();
      const partial = assistantMessage('', {
        type: 'toolCall',
        name: 'read_file',
        id: 'partial',
        arguments: {},
      });
      partial.stopReason = reason;
      const events = createAssistantMessageEventStream();
      events.push({ type: 'start', partial });
      events.push({ type: 'error', reason, error: partial });
      events.end();
      stream.mockReturnValueOnce(events);
      await session.send('读文件');
      expect(messages.find((m) => m.type === 'run_end')?.info.reason).toBe(reason);
      const first = await readSession(session.snapshot().sessionId ?? '');
      expect(first?.messages).toContainEqual(
        expect.objectContaining({ role: 'assistant', stopReason: reason }),
      );
      const restarted = setup().session;
      await restarted.restore();
      await restarted.send('继续');
      const [model, context] = stream.mock.calls[1] ?? [];
      const outgoing = transformMessages(context.messages, model);
      expect(outgoing.filter((message) => message.role === 'toolResult')).toEqual([]);
      expect(outgoing.filter((message) => message.role === 'user')).toHaveLength(2);
      expect(stream).toHaveBeenCalledTimes(2);
    },
  );

  it.each(['stuck', 'aborted'] as const)(
    '同批执行时 %s 后保留已完成步骤，补齐未执行结果后才能续聊',
    async (reason) => {
      const { session, messages } = setup('stop');
      const read: ToolCall = { type: 'toolCall', id: 'read', name: 'list_files', arguments: {} };
      const write: ToolCall = {
        type: 'toolCall',
        id: 'write',
        name: 'write_file',
        arguments: { path: 'files/unexpected.txt', content: '不应执行' },
      };
      if (reason === 'stuck') {
        for (let i = 0; i < 4; i++)
          stream.mockReturnValueOnce(reply('', { ...read, id: `read-${i}` }));
        stream.mockReturnValueOnce(reply('', read, write));
      } else {
        vi.spyOn(browser.tabs, 'get').mockResolvedValue({
          id: 2,
          active: false,
          url: 'https://example.com',
        } as never);
        stream.mockReturnValueOnce(
          reply(
            '',
            { type: 'toolCall', id: 'read', name: 'read_tab', arguments: { tab_id: 2 } },
            write,
          ),
        );
      }
      await session.send('先查看再写文件');
      expect(messages).toContainEqual(
        expect.objectContaining({ type: 'run_end', info: expect.objectContaining({ reason }) }),
      );
      expect(
        session.items.some(
          (item) =>
            item.kind === 'tool' && (item.toolCallId === 'write' || item.status === 'running'),
        ),
      ).toBe(false);
      const id = session.snapshot().sessionId ?? '';
      const before = await readSession(id);
      expect(before?.messages.at(-1)).toMatchObject({
        role: 'toolResult',
        toolCallId: 'write',
        isError: true,
      });
      expect(before?.messages.at(-2)).toMatchObject({ role: 'toolResult', toolCallId: 'read' });
      await session.send('继续');
      const after = await readSession(id);
      expect(after?.messages.slice(0, -2)).toEqual(before?.messages);
    },
  );

  it('从催办后的最终回答分叉，保留完整第一轮，排除下一轮即使它和催办同文', async () => {
    const { session } = setup();
    stream.mockReturnValueOnce(reply('我先看看')).mockReturnValueOnce(reply('第一轮最终回答'));
    await session.send('第一轮问题');
    const first = session.snapshot();
    const answer = first.items.find(
      (item) => item.kind === 'assistant' && item.text === '第一轮最终回答',
    );
    if (!answer) throw new Error('缺少最终回答');
    const original = await readSession(first.sessionId ?? '');
    expect(original?.messages).toHaveLength(4);
    await session.send(TURN_NUDGE_PROMPT);
    const legacy = await readSession(first.sessionId ?? '');
    if (!legacy) throw new Error('缺少会话');
    for (const item of legacy.items) {
      if (item.kind === 'user') item.promptIndex = undefined;
    }
    const plan = planFork(legacy, answer.id, true);
    expect(trimMessages(legacy.messages, plan?.keptUserCount ?? 0)).toEqual(original?.messages);
    await session.forkSession(answer.id, true);
    expect(session.snapshot().sessionId).not.toBe(first.sessionId);
    const fork = await readSession(session.snapshot().sessionId ?? '');
    expect(fork?.messages).toEqual(original?.messages);
  });

  it('后台重启时找回未确认的阶段，可重新提交；侧栏重连不干扰活着的确认卡', async () => {
    const { session } = setup();
    await session.send('开始交付');
    const sessionId = session.snapshot().sessionId ?? '';
    const created = createFlowRun(DELIVERY_FLOW, {
      sessionId,
      id: crypto.randomUUID(),
      title: '交付',
    });
    const draft = { stage: 'clarify', summary: '摘要', highlights: ['要点'], output: '保留的草稿' };
    // 崩溃也可能发生在流程落盘之后、卡片出现之前。
    const waiting = submitFlowStage(created.run, draft);
    await saveFlowRun(waiting.run, waiting.event);
    expect((await readFlowRun(created.run.id))?.stages[0]?.status).toBe('waiting');
    const restarted = setup().session;
    await restarted.restore();
    expect(restarted.snapshot().flow?.stages[0]).toMatchObject({
      status: 'active',
      output: draft.output,
      summary: draft.summary,
      highlights: draft.highlights,
    });
    const restored = await readFlowRun(created.run.id);
    if (!restored) throw new Error('流程丢失');
    expect(restored.events.at(-1)?.text).toContain('后台中断');
    await restarted.openSession(sessionId);
    expect(restarted.snapshot().flow?.events).toHaveLength(waiting.run.events.length + 1);
    const submitted = submitFlowStage(restored, draft);
    await saveFlowRun(submitted.run, submitted.event);
    await restarted.restore();
    expect(restarted.snapshot().flow?.stages[0]?.status).toBe('waiting');
  });

  it('最后一次回复即使是进度说明也不能额外发请求，真正的答案仍正常完成', async () => {
    const { session, messages } = setup();
    session.setRunLimits({ enabled: true, maxIterations: 1 });
    stream.mockReturnValueOnce(reply('我先看看'));
    await session.send('查一个问题');
    expect(stream).toHaveBeenCalledTimes(1);
    await session.send('再问一个问题');
    expect(
      messages.filter((event) => event.type === 'run_end').map((event) => event.info.reason),
    ).toEqual(['iteration_limit', 'completed']);
  });

  it('达到上限后混合批次不执行、工具结果仍全部配对，没有下一次请求', async () => {
    const { session, messages } = setup();
    session.setRunLimits({ enabled: true, maxIterations: 1 });
    stream.mockReturnValueOnce(
      reply(
        '我先看看',
        { type: 'toolCall', id: 'one', name: 'list_files', arguments: {} },
        {
          type: 'toolCall',
          id: 'two',
          name: 'todo',
          arguments: { items: [{ text: '意外', status: 'pending' }] },
        },
      ),
    );
    await session.send('查看文件');
    expect(stream).toHaveBeenCalledTimes(1);
    expect(getTasks()).toEqual([]);
    expect(messages.some((message) => message.type === 'tool_start')).toBe(false);
    const record = await readSession(session.snapshot().sessionId ?? '');
    for (const toolCallId of ['one', 'two']) {
      expect(record?.messages).toContainEqual(
        expect.objectContaining({ role: 'toolResult', toolCallId, isError: true }),
      );
    }
  });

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

  it.each([false, true])(
    '同一工具写档案后停止催办，下一轮只读仍可续答（debug=%s）',
    async (debug) => {
      vi.spyOn(debugMode, 'debugModeEnabled').mockReturnValue(debug);
      const { session, messages } = setup('allow');
      const name = debug ? 'test-debug' : 'test-normal';
      const call = {
        type: 'toolCall' as const,
        name: 'profile',
        id: 'write',
        arguments: { action: 'write', name, content: '测试档案' },
      };
      stream.mockReturnValueOnce(reply('', call)).mockReturnValueOnce(reply('我先看看'));
      await session.send('保存测试档案');
      expect(messages.filter((message) => message.type === 'interaction_open')).toHaveLength(1);
      expect(session.items).toContainEqual(
        expect.objectContaining({ kind: 'tool', toolCallId: 'write', status: 'ok' }),
      );
      expect(stream).toHaveBeenCalledTimes(2);
      stream
        .mockReturnValueOnce(
          reply('', { ...call, id: 'read', arguments: { action: 'read', name } }),
        )
        .mockReturnValueOnce(reply('我先看看'));
      await session.send('读刚才的档案');
      expect(stream).toHaveBeenCalledTimes(5);
      expect(session.items.at(-1)).toMatchObject({ text: '已完成' });
    },
  );

  it.each([false, true])('副作用后的收尾与新轮催促不依赖调试开关（debug=%s）', async (debug) => {
    vi.spyOn(debugMode, 'debugModeEnabled').mockReturnValue(debug);
    const { session } = setup();
    stream
      .mockReturnValueOnce(
        reply('', {
          type: 'toolCall',
          id: 'write',
          name: 'write_file',
          arguments: { path: 'files/demo.txt', content: 'ok' },
        }),
      )
      .mockReturnValueOnce(reply('我先看看'));
    await session.send('保存文件');
    expect(session.items).toContainEqual(
      expect.objectContaining({ kind: 'tool', name: 'write_file', status: 'ok' }),
    );
    expect(stream).toHaveBeenCalledTimes(2);
    stream.mockReturnValueOnce(reply('我先看看'));
    await session.send('检查新问题');
    expect(stream).toHaveBeenCalledTimes(4);
    expect(session.items.at(-1)).toMatchObject({ text: '已完成' });
  });
});
