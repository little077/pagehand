import 'fake-indexeddb/auto';
import {
  type AssistantMessage,
  createAssistantMessageEventStream,
  type ToolCall,
} from '@earendil-works/pi-ai';
import { transformMessages } from '@earendil-works/pi-ai/api/transform-messages';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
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

describe('Agent 的可见输出与实时进度', () => {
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
  it.each(['aborted', 'error'] as const)(
    '模型生成工具参数时 %s，恢复会话并续聊不会发送孤立的结果',
    async (reason) => {
      const { session } = setup();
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
