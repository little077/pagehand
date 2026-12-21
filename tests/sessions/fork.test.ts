import { describe, expect, it } from 'vitest';
import { TRUNCATION_NUDGE_PROMPT, TURN_NUDGE_PROMPT } from '@/lib/agent/turn-guard';
import type { ChatItem } from '@/lib/ipc/protocol';
import { forkTitleOf, planFork, trimMessages } from '@/lib/sessions/fork';
import type { SessionRecord } from '@/lib/sessions/record';

function user(id: string, text: string): ChatItem {
  return { kind: 'user', id, text };
}

function answer(id: string, status: 'streaming' | 'done' = 'done'): ChatItem {
  return { kind: 'assistant', id, text: '好的', status };
}

function tool(id: string, status: 'running' | 'ok' = 'ok'): ChatItem {
  return {
    kind: 'tool',
    id,
    toolCallId: `c-${id}`,
    name: 'read_page',
    status,
    summary: '已读取',
    startedAt: 0,
  };
}

function recordOf(items: ChatItem[], messages: unknown[] = []): SessionRecord {
  return {
    id: 's-1',
    createdAt: 0,
    updatedAt: 0,
    title: { custom: null, ai: null, fromPrompt: '第一轮' },
    model: null,
    items,
    messages,
  };
}

const items: ChatItem[] = [
  user('u-1', '第一轮'),
  answer('a-1'),
  user('u-2', '第二轮'),
  tool('t-1'),
  answer('a-2'),
];

describe('Fork 切点', () => {
  it('在回答上分叉时保留这一条回答', () => {
    const plan = planFork(recordOf(items), 'a-1', true);
    expect(plan?.items.map((item) => item.id)).toEqual(['u-1', 'a-1']);
    expect(plan?.keptUserCount).toBe(1);
  });

  it('在用户消息上分叉时从这条之前重来', () => {
    const plan = planFork(recordOf(items), 'u-2', false);
    expect(plan?.items.map((item) => item.id)).toEqual(['u-1', 'a-1']);
    expect(plan?.keptUserCount).toBe(1);
  });

  it('末尾半截的 running 工具和 streaming 回答不带过去', () => {
    const itemsWithTail: ChatItem[] = [
      user('u-1', '第一轮'),
      answer('a-1'),
      user('u-2', '第二轮'),
      tool('t-1', 'running'),
      answer('a-2', 'streaming'),
    ];
    const plan = planFork(recordOf(itemsWithTail), 'a-2', true);
    expect(plan?.items.map((item) => item.id)).toEqual(['u-1', 'a-1']);
  });

  it('找不到条目或前面没有内容时返回 null / 空清单', () => {
    expect(planFork(recordOf(items), 'missing', true)).toBeNull();
    expect(planFork(recordOf(items), 'u-1', false)?.items).toEqual([]);
  });
});

describe('Fork 的模型上下文', () => {
  const messages = [
    { role: 'user', content: '第一轮' },
    { role: 'assistant', content: '回答一' },
    { role: 'user', content: '第二轮' },
    { role: 'assistant', content: '回答二' },
  ];

  it('按下一条用户消息切开，保证 toolCall 与结果成对', () => {
    expect(trimMessages(messages, 1)).toEqual(messages.slice(0, 2));
    expect(trimMessages(messages, 0)).toEqual([]);
  });

  it('保留全部用户消息时返回完整上下文', () => {
    expect(trimMessages(messages, 2)).toEqual(messages);
  });

  it.each([TURN_NUDGE_PROMPT, TRUNCATION_NUDGE_PROMPT])('兼容带内部催办的旧会话 %s', (text) => {
    const history = [
      ...messages.slice(0, 2),
      { role: 'user', content: [{ type: 'text', text }] },
      { role: 'assistant', content: '完整回答' },
      ...messages.slice(2),
    ];
    const plan = planFork(recordOf(items, history), 'u-2', false);
    expect(plan?.keptUserCount).toBe(2);
    expect(trimMessages(history, plan?.keptUserCount ?? 0)).toEqual(history.slice(0, 4));
  });

  it('旧会话中用户自己输入催办原文也能分开', () => {
    const history = [
      ...messages.slice(0, 2),
      { role: 'user', content: TURN_NUDGE_PROMPT },
      messages[3],
    ];
    const record = recordOf(
      [...items.slice(0, 2), user('u-2', TURN_NUDGE_PROMPT), answer('a-2')],
      history,
    );
    expect(planFork(record, 'u-2', false)?.keptUserCount).toBe(1);
  });
});

describe('Fork 标题', () => {
  it('原标题加后缀，写进 custom 以免被 AI 标题覆盖', () => {
    expect(forkTitleOf({ custom: '职位整理', ai: null, fromPrompt: 'x' })).toEqual({
      custom: '职位整理 · 分叉',
      ai: null,
      fromPrompt: 'x',
    });
  });

  it('空标题回退到占位名', () => {
    expect(forkTitleOf({ custom: null, ai: null, fromPrompt: '' }).custom).toBe('新会话 · 分叉');
  });
});
