import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { Model } from '@earendil-works/pi-ai';
import { describe, expect, it, vi } from 'vitest';
import { ContextRunner } from '@/lib/agent/context-runner';
import { contextTokens } from '@/lib/context/estimate';
import { buildPlan } from '@/lib/context/plan';
import {
  type ContextCheckpoint,
  type ContextSnapshot,
  DEFAULT_COMPACTION_POLICY,
} from '@/lib/context/types';

function user(text: string): AgentMessage {
  return { role: 'user', content: text, timestamp: 1 };
}

function assistant(text: string, toolCallId: string): AgentMessage {
  return {
    role: 'assistant',
    content: [
      { type: 'text' as const, text },
      { type: 'toolCall' as const, id: toolCallId, name: 'read_page', arguments: {} },
    ],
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

/** 把保留区预算压到 1 token，等价于“只保留最后一个块”。 */
const TINY_KEEP = { keepRecentRatio: 0, keepRecentMinTokens: 1, keepRecentMaxTokens: 1 };

function multiTurnRunner(cooldownMs = 0) {
  const messages = [user('汇总资料')];
  const checkpoints: ContextCheckpoint[] = [];
  const addCheckpoint = vi.fn((checkpoint: ContextCheckpoint) => {
    checkpoints.push(checkpoint);
  });
  const runner = new ContextRunner({
    getMessages: () => messages,
    getCheckpoints: () => checkpoints,
    addCheckpoint,
    getModel: () => ({ id: 'fake' }) as Model<'openai-completions'>,
    getApiKey: () => '',
    getWindow: () => 10_000,
    getPendingToolCalls: () => 0,
    emitSnapshot: vi.fn(),
    emitCheckpoint: vi.fn(),
    recordEvent: vi.fn(),
    policy: { ...DEFAULT_COMPACTION_POLICY, ...TINY_KEEP, cooldownMs },
  });
  function appendBatch() {
    const id = String(messages.length);
    messages.push(assistant('读取', id), toolResult(id, '资料'.repeat(3_600)), user('继续'));
  }
  return {
    runner,
    checkpoints,
    addCheckpoint,
    appendBatch,
    prepare: () => runner.prepare({ messages }),
  };
}

describe('ContextRunner', () => {
  it('同一轮第四次自动压缩被拦截，新一轮可继续并沿用已有工作记忆', async () => {
    const { runner, checkpoints, appendBatch, prepare } = multiTurnRunner();
    for (let batch = 0; batch < 4; batch += 1) {
      appendBatch();
      await prepare();
    }
    expect(checkpoints).toHaveLength(3);
    expect(runner.snapshot()?.compactionCount).toBe(3);
    runner.startRun();
    await prepare();
    expect(checkpoints).toHaveLength(4);
    expect(checkpoints.at(-1)?.workingMemory.goal).toBe('汇总资料');
    expect(runner.snapshot()?.compactionCount).toBe(1);
  });

  it('自动额度耗尽后仍可手动压缩，手动压缩不计入自动次数', async () => {
    const { runner, checkpoints, appendBatch, prepare } = multiTurnRunner();
    appendBatch();
    await runner.compactNow();
    expect(runner.snapshot()?.compactionCount).toBe(0);
    for (let batch = 0; batch < 3; batch += 1) {
      appendBatch();
      await prepare();
    }
    expect(runner.snapshot()?.compactionCount).toBe(3);
    appendBatch();
    expect(await runner.compactNow()).not.toBeNull();
    expect(checkpoints).toHaveLength(5);
    expect(runner.snapshot()?.compactionCount).toBe(3);
  });

  it('手动压缩期间开始新任务，复用同一个检查点且不消耗新任务额度', async () => {
    const { runner, appendBatch, addCheckpoint, prepare } = multiTurnRunner();
    appendBatch();
    const manual = runner.compactNow();
    const repeated = runner.compactNow();
    runner.startRun();
    const [first, second, context] = await Promise.all([manual, repeated, prepare()]);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(addCheckpoint).toHaveBeenCalledOnce();
    expect(context.messages.some((message) => message.role === 'system')).toBe(true);
    expect(runner.snapshot()?.compactionCount).toBe(0);
  });

  it('新一轮不继承上轮冷却时间', async () => {
    const { runner, checkpoints, appendBatch, prepare } = multiTurnRunner(60_000);
    appendBatch();
    await prepare();
    appendBatch();
    await prepare();
    expect(checkpoints).toHaveLength(1);
    runner.startRun();
    await prepare();
    expect(checkpoints).toHaveLength(2);
  });

  it('连续两次失败后本轮暂停自动压缩，下一轮可以再试', async () => {
    const { runner, addCheckpoint, appendBatch, prepare } = multiTurnRunner();
    appendBatch();
    const fail = () => {
      throw new Error('保存失败');
    };
    addCheckpoint.mockImplementationOnce(fail).mockImplementationOnce(fail);
    await prepare();
    await prepare();
    await prepare();
    expect(addCheckpoint).toHaveBeenCalledTimes(2);
    runner.startRun();
    await prepare();
    expect(runner.snapshot()?.compactionCount).toBe(1);
  });

  it('计划和界面都不重复累加真实用量里已有的工具，单块只算自身内容', () => {
    const messages = [
      { ...assistant('收到', 'c'), usage: { totalTokens: 90_000 } } as AgentMessage,
    ];
    const plan = buildPlan({ messages, checkpoints: [], window: 100_000, toolTokens: 8_000 });
    expect(plan.beforeTokens).toBe(90_000);
    expect(plan.action.kind).not.toBe('stop');
    expect(plan.blocks[0]?.tokens).toBeLessThan(100);
  });

  it('没有真实用量时，工具本身占满窗口也会停止', async () => {
    const messages = [user('看看')];
    const onExhausted = vi.fn();
    const runner = new ContextRunner({
      getMessages: () => messages,
      getCheckpoints: () => [],
      addCheckpoint: vi.fn(),
      getModel: () => null,
      getApiKey: () => '',
      getWindow: () => 10_000,
      getTools: () => ({ items: 10, tokens: 9_500 }),
      getPendingToolCalls: () => 0,
      emitSnapshot: vi.fn(),
      emitCheckpoint: vi.fn(),
      recordEvent: vi.fn(),
      onExhausted,
    });
    await runner.prepare({ messages });
    expect(runner.snapshot()?.state).toBe('exhausted');
    expect(onExhausted).toHaveBeenCalledOnce();
  });

  it('手动压缩会落 checkpoint、发分隔线、刷新快照', async () => {
    const big = '评论内容'.repeat(8_000);
    const messages = [
      user('把评论看完，只统计含退款的'),
      assistant(big, 'c1'),
      toolResult('c1', big),
      assistant(big, 'c2'),
      toolResult('c2', big),
      assistant(big, 'c3'),
      toolResult('c3', big),
    ];
    let window = Math.max(1, Math.round(contextTokens(messages) / 0.8));
    const checkpoints: ContextCheckpoint[] = [];
    const snapshots: ContextSnapshot[] = [];
    const dividers: ContextCheckpoint[] = [];
    const runner = new ContextRunner({
      getMessages: () => messages,
      getCheckpoints: () => checkpoints,
      addCheckpoint: (checkpoint) => checkpoints.push(checkpoint),
      getModel: () => ({ id: 'fake' }) as Model<'openai-completions'>,
      getApiKey: () => '',
      getWindow: () => window,
      getTools: () => ({ tokens: 8_000, items: 10 }),
      getPendingToolCalls: () => 0,
      emitSnapshot: (snapshot) => snapshots.push(snapshot),
      emitCheckpoint: (checkpoint) => dividers.push(checkpoint),
      recordEvent: () => undefined,
      policy: { ...DEFAULT_COMPACTION_POLICY, ...TINY_KEEP, minSavingsRatio: 0 },
    });

    const checkpoint = await runner.compactNow();
    expect(checkpoint).not.toBeNull();
    expect(checkpoints).toHaveLength(1);
    expect(dividers).toHaveLength(1);
    expect(snapshots.length).toBeGreaterThan(0);
    expect(checkpoint?.workingMemory.goal).toContain('评论');
    expect(checkpoint?.afterTokens).toBe(snapshots.at(-1)?.used);
    expect(checkpoint?.degraded).toBe(true);
    expect(runner.snapshot()?.state).toBe('degraded');
    // 切到小窗口后，光工具定义就已超限，规则摘要提示不能遮住硬停状态。
    window = 8_000;
    await runner.prepare({ messages });
    expect(runner.snapshot()?.state).toBe('exhausted');
  });

  it('prepareRequest 到水位时自动压缩，并返回重建后的请求上下文', async () => {
    const big = '评论内容'.repeat(8_000);
    const messages = [
      user('把评论看完，只统计含退款的'),
      assistant(big, 'c1'),
      toolResult('c1', big),
      assistant(big, 'c2'),
      toolResult('c2', big),
      assistant(big, 'c3'),
      toolResult('c3', big),
    ];
    const window = Math.max(1, Math.round(contextTokens(messages) / 0.8));
    const checkpoints: ContextCheckpoint[] = [];
    const snapshots: ContextSnapshot[] = [];
    const runner = new ContextRunner({
      getMessages: () => messages,
      getCheckpoints: () => checkpoints,
      addCheckpoint: (checkpoint) => checkpoints.push(checkpoint),
      getModel: () => ({ id: 'fake' }) as Model<'openai-completions'>,
      getApiKey: () => '',
      getWindow: () => window,
      getPendingToolCalls: () => 0,
      emitSnapshot: (snapshot) => snapshots.push(snapshot),
      emitCheckpoint: () => undefined,
      recordEvent: () => undefined,
      policy: { ...DEFAULT_COMPACTION_POLICY, ...TINY_KEEP, minSavingsRatio: 0 },
    });

    const prepared = await runner.prepare({ messages: [...messages] });
    expect(prepared.messages.length).toBeLessThan(messages.length);
    expect(prepared.messages.some((message) => message.role === 'system')).toBe(true);
    expect(checkpoints).toHaveLength(1);
    expect(snapshots.at(-1)?.checkpoint?.id).toBe(checkpoints[0]?.id);
  });
});
