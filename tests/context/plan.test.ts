import type { AgentMessage } from '@earendil-works/pi-agent-core';
import { describe, expect, it } from 'vitest';
import { contextTokens } from '@/lib/context/estimate';
import { buildPlan, buildRequestMessages, splitMessages } from '@/lib/context/plan';
import {
  type ContextCheckpoint,
  DEFAULT_COMPACTION_POLICY,
  type WorkingMemory,
} from '@/lib/context/types';

function user(text: string): AgentMessage {
  return { role: 'user', content: text, timestamp: 1 };
}

function assistant(text: string, toolCallId?: string): AgentMessage {
  const content = toolCallId
    ? [
        { type: 'text' as const, text },
        { type: 'toolCall' as const, id: toolCallId, name: 'read_page', arguments: {} },
      ]
    : [{ type: 'text' as const, text }];
  return {
    role: 'assistant',
    content,
    timestamp: 2,
  } as AgentMessage;
}

function toolResult(toolCallId: string, text: string): AgentMessage {
  return {
    role: 'toolResult',
    toolCallId,
    toolName: 'read_page',
    content: [{ type: 'text', text }],
    isError: false,
    timestamp: 3,
  } as AgentMessage;
}

function memory(): WorkingMemory {
  return {
    version: 1,
    goal: '把评论看完',
    constraints: ['只统计含退款的评论'],
    facts: [],
    completed: [],
    pending: ['继续滚动'],
    errors: [],
    sideEffects: [],
    nextStep: '继续滚动到底',
    doNotRepeat: [],
    openQuestions: [],
    episode: '',
    refs: [],
  };
}

/** 把保留区预算压到 1 token，等价于“只保留最后一个块”。 */
const TINY_KEEP = { keepRecentRatio: 0, keepRecentMinTokens: 1, keepRecentMaxTokens: 1 };

function checkpoint(covered: number): ContextCheckpoint {
  return {
    id: 'cp-1',
    createdAt: 10,
    coveredTranscriptCount: covered,
    beforeTokens: 10_000,
    afterTokens: 2_000,
    workingMemory: memory(),
    degraded: false,
    promptVersion: 1,
  };
}

describe('上下文分块', () => {
  it('assistant 和紧跟的 toolResult 分到同一块', () => {
    const split = splitMessages([
      user('开始'),
      assistant('读一下', 'call-1'),
      toolResult('call-1', '正文'),
      assistant('读完了'),
    ]);
    expect(split.blocks.map((block) => block.role)).toEqual(['user', 'assistant', 'assistant']);
    expect(split.blocks[1]?.messages).toHaveLength(2);
    expect(split.blocks[1]?.end).toBe(3);
  });

  it('重建时保留用户消息，只插一次摘要', () => {
    const messages = [user('第一问'), assistant('回答一'), user('第二问'), assistant('回答二')];
    const rebuilt = buildRequestMessages(messages, checkpoint(2));
    expect(rebuilt.some((message) => message.role === 'user')).toBe(true);
    expect(rebuilt.filter((message) => message.role === 'system')).toHaveLength(1);
    expect(rebuilt.filter((message) => message.role === 'user')).toHaveLength(2);
  });

  it('没有 checkpoint 时原样返回', () => {
    const messages = [user('a'), assistant('b')];
    expect(buildRequestMessages(messages)).toEqual(messages);
  });
});

describe('压缩判定', () => {
  const big = 'x'.repeat(12_000);

  it('低于软阈值不压缩', () => {
    const plan = buildPlan({
      messages: [user('任务'), assistant(big)],
      checkpoints: [],
      window: 1_000_000,
      budgetLeft: 1_000_000,
      policy: { ...DEFAULT_COMPACTION_POLICY, ...TINY_KEEP },
    });
    expect(plan.action.kind).toBe('ok');
  });

  it('超过软阈值且有可压范围时压缩', () => {
    const messages = [
      user('任务'),
      assistant(big, 'call-1'),
      toolResult('call-1', big),
      assistant(big, 'call-2'),
      toolResult('call-2', big),
      assistant(big, 'call-3'),
      toolResult('call-3', big),
    ];
    const plan = buildPlan({
      messages,
      checkpoints: [],
      window: 24_000,
      budgetLeft: 24_000,
      policy: {
        ...DEFAULT_COMPACTION_POLICY,
        ...TINY_KEEP,
        minSavingsRatio: 0,
        cooldownMs: 0,
      },
    });
    expect(plan.action.kind).toBe('compact');
    expect(plan.coveredCount).toBeGreaterThan(0);
    expect(plan.savingsTokens).toBeGreaterThan(0);
  });

  it('压缩后按请求视图算占比，不会因为 transcript 仍是全量而误判', () => {
    const big = 'x'.repeat(12_000);
    const messages = [
      user('任务'),
      assistant(big, 'call-1'),
      toolResult('call-1', big),
      assistant(big, 'call-2'),
      toolResult('call-2', big),
    ];
    const cp = checkpoint(3);
    const view = buildRequestMessages(messages, cp);
    const plan = buildPlan({
      messages,
      contextMessages: view,
      checkpoints: [cp],
      window: 100_000,
      budgetLeft: 100_000,
    });
    expect(plan.action.kind).not.toBe('stop');
    expect(plan.beforeTokens).toBeLessThan(contextTokens(messages));
  });

  it('冷却期内不重复压缩', () => {
    const messages = [
      user('任务'),
      assistant(big, 'call-1'),
      toolResult('call-1', big),
      assistant(big, 'call-2'),
      toolResult('call-2', big),
      assistant(big, 'call-3'),
      toolResult('call-3', big),
    ];
    const plan = buildPlan({
      messages,
      checkpoints: [],
      window: 24_000,
      budgetLeft: 24_000,
      lastCompactAt: Date.now(),
      policy: { ...DEFAULT_COMPACTION_POLICY, ...TINY_KEEP, minSavingsRatio: 0 },
    });
    expect(plan.action.kind).toBe('ok');
  });
});

describe('保留区', () => {
  const big = 'x'.repeat(12_000);

  function longConversation(): AgentMessage[] {
    return [
      user('任务'),
      assistant(big, 'call-1'),
      toolResult('call-1', big),
      assistant(big, 'call-2'),
      toolResult('call-2', big),
      assistant(big, 'call-3'),
      toolResult('call-3', big),
    ];
  }

  it('窗口越大保留越多，不再按固定块数保留', () => {
    const small = buildPlan({
      messages: longConversation(),
      checkpoints: [],
      window: 24_000,
      budgetLeft: 24_000,
    });
    const large = buildPlan({
      messages: longConversation(),
      checkpoints: [],
      window: 200_000,
      budgetLeft: 200_000,
    });
    expect(small.action.kind).toBe('compact');
    expect(small.coveredCount).toBeGreaterThan(large.coveredCount);
  });

  it('保留区不会只剩中断留下的空壳消息', () => {
    const messages: AgentMessage[] = [
      user('任务'),
      assistant(big, 'call-1'),
      toolResult('call-1', big),
      assistant(big, 'call-2'),
      toolResult('call-2', big),
      {
        role: 'assistant',
        content: [{ type: 'text', text: '' }],
        stopReason: 'aborted',
        timestamp: 9,
      } as AgentMessage,
    ];
    const plan = buildPlan({
      messages,
      checkpoints: [],
      window: 24_000,
      budgetLeft: 24_000,
      policy: { ...DEFAULT_COMPACTION_POLICY, ...TINY_KEEP },
    });
    // 空壳块必须跟着上一对调用一起留下，切点落在 call-2 那一块的开头。
    expect(plan.coveredCount).toBe(3);
  });
  it('工具定义计入水位：同样消息，带工具更容易压', () => {
    const messages = [
      user('看看这个榜单'),
      assistant('我先读一下', 'c1'),
      toolResult('c1', '正文'.repeat(200)),
    ];
    const base = buildPlan({
      messages,
      checkpoints: [],
      window: 4_000,
      budgetLeft: 1_000_000,
    });
    const withTools = buildPlan({
      messages,
      checkpoints: [],
      window: 4_000,
      budgetLeft: 1_000_000,
      toolTokens: 2_000,
    });

    // 工具 schema 每次请求都要带，占窗口但不可压缩；漏算会让压缩触发得偏晚。
    expect(withTools.beforeTokens - base.beforeTokens).toBe(2_000);
    expect(withTools.beforeTokens / 4_000).toBeGreaterThan(base.beforeTokens / 4_000);
  });
});
