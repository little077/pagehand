import { describe, expect, it } from 'vitest';
import type { ContextCheckpoint } from '@/lib/context/types';
import type { ChatItem } from '@/lib/ipc/protocol';
import type { SessionRecord } from '@/lib/sessions/record';
import { createSessionTitle } from '@/lib/sessions/record';
import { repairRecord, repairToolResults } from '@/lib/sessions/repair';

function record(items: ChatItem[], messages: unknown[]): SessionRecord {
  return {
    id: 's-1',
    createdAt: 1,
    updatedAt: 2,
    title: createSessionTitle('对比一下'),
    model: null,
    items,
    messages,
  };
}

const pendingCard: ChatItem = {
  kind: 'interaction',
  id: 'i-1',
  toolCallId: 'call-ask',
  mode: 'ask',
  title: '需要你补充信息',
  questions: [{ id: 'which', question: '处理哪几个？' }],
  status: 'pending',
  startedAt: 10,
};

const runningStep: ChatItem = {
  kind: 'tool',
  id: 't-2',
  toolCallId: 'call-read',
  name: 'read_tab',
  status: 'running',
  summary: '正在执行…',
  startedAt: 11,
};

describe('repairRecord', () => {
  it.each(['aborted', 'error'])(
    '不为生成参数期间 %s 的调用补结果，清除旧的孤立结果并保留后续同名调用',
    (stopReason) => {
      const call = {
        role: 'assistant',
        stopReason,
        content: [{ type: 'toolCall', id: 'x', name: 'list_files' }],
      };
      const next = { role: 'user', content: '继续' };
      const valid = { ...call, stopReason: 'toolUse' };
      const result = { role: 'toolResult', toolCallId: 'x', isError: false };
      expect(repairToolResults([call, next])).toEqual([call, next]);
      const legacy = record([], [call, { ...result, isError: true }, next, valid, result]);
      legacy.checkpoints = [{ coveredTranscriptCount: 2 } as ContextCheckpoint];
      const restored = repairRecord(legacy);
      expect(restored.messages).toEqual([call, next, valid, result]);
      expect(restored.interrupted).toBe(0);
      expect(restored.checkpoints[0]?.coveredTranscriptCount).toBe(1);
      expect(repairToolResults(restored.messages)).toEqual(restored.messages);
    },
  );

  it('旧版将补写结果放在下一轮末尾时，恢复到原工具批次且不重复计数', () => {
    const call = {
      role: 'assistant',
      stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 'one', name: 'read_page' }],
    };
    const next = { role: 'user', content: '继续' };
    const history = record(
      [],
      [
        call,
        next,
        { role: 'assistant', content: [] },
        { role: 'toolResult', toolCallId: 'one', isError: true },
      ],
    );
    history.checkpoints = [{ coveredTranscriptCount: 1 } as ContextCheckpoint];
    const fixed = repairRecord(history);
    expect(fixed.messages).toEqual([
      call,
      expect.objectContaining({ role: 'toolResult', toolCallId: 'one', isError: true }),
      next,
      history.messages[2],
    ]);
    expect(fixed.interrupted).toBe(1);
    expect(fixed.checkpoints[0]?.coveredTranscriptCount).toBe(2);
  });

  it('恢复旧记录时，跨轮复用的调用编号各自配对', () => {
    const call = {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'one', name: 'list_files' }],
    };
    const next = { role: 'user', content: '继续' };
    const result = { role: 'toolResult', toolCallId: 'one', isError: false };
    const repaired = repairToolResults([call, next, call, result]);
    expect(repaired).toEqual([
      call,
      expect.objectContaining({ role: 'toolResult', toolCallId: 'one', isError: true }),
      next,
      call,
      result,
    ]);
    expect(repairToolResults(repaired)).toEqual(repaired);
  });

  it('cancels a card and marks a running step as interrupted', () => {
    const outcome = repairRecord(record([pendingCard, runningStep], []));

    expect(outcome.items[0]).toMatchObject({ kind: 'interaction', status: 'cancelled' });
    expect(outcome.items[1]).toMatchObject({ kind: 'tool', status: 'error', summary: '已中断' });
    expect(outcome.interrupted).toBe(2);
  });

  it('appends a tool result only for calls that never got one', () => {
    const messages = [
      {
        role: 'assistant',
        content: [
          { type: 'text', text: '我先问两件事。' },
          { type: 'toolCall', id: 'call-ask', name: 'ask_user', arguments: {} },
          { type: 'toolCall', id: 'call-read', name: 'read_tab', arguments: { tab_id: 3 } },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 'call-ask',
        toolName: 'ask_user',
        content: [{ type: 'text', text: '用户的回答：' }],
        isError: false,
        timestamp: 5,
      },
    ];

    const outcome = repairRecord(record([], messages));
    const appended = outcome.messages.slice(messages.length);

    expect(appended).toHaveLength(1);
    expect(appended[0]).toMatchObject({
      role: 'toolResult',
      toolCallId: 'call-read',
      isError: true,
    });
    expect(outcome.interrupted).toBe(1);
  });

  it('leaves a finished session untouched', () => {
    const done: ChatItem = {
      kind: 'interaction',
      id: 'i-1',
      toolCallId: 'call-ask',
      mode: 'ask',
      title: '需要你补充信息',
      status: 'answered',
      answers: { which: '前两个' },
      startedAt: 10,
    };
    const outcome = repairRecord(record([done], []));

    expect(outcome.items).toEqual([done]);
    expect(outcome.messages).toEqual([]);
    expect(outcome.interrupted).toBe(0);
  });
});
