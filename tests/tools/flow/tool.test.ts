import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InteractionBridge, type InteractionRequest } from '@/lib/agent/interactions';
import { clearFlowRuns, latestFlowRunForSession, readFlowRun } from '@/lib/flow/store';
import { bindInteractionBridge } from '@/lib/tools/bridge';
import { flowTool } from '@/lib/tools/flow';
import { setReadScope } from '@/lib/tools/runtime';

let requests: InteractionRequest[] = [];

function stubBridge(): InteractionBridge {
  requests = [];
  const bridge = new InteractionBridge({
    open: (request) => {
      requests.push(request);
      return `i-${requests.length}`;
    },
    settle: () => {},
  });
  bindInteractionBridge(bridge);
  return bridge;
}

function textOf(result: { content: unknown[] }): string {
  return (result.content[0] as { text: string }).text;
}

async function waitForGate(count: number): Promise<void> {
  for (let index = 0; index < 300 && requests.length < count; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 4));
  }
  expect(requests.length).toBeGreaterThanOrEqual(count);
}

function gateOf(index: number): Extract<InteractionRequest, { kind: 'gate' }> {
  const request = requests[index];
  if (request?.kind !== 'gate') throw new Error(`missing gate #${index}`);
  return request;
}

beforeEach(async () => {
  await clearFlowRuns();
  setReadScope('sess-flow-1');
});

afterEach(() => {
  bindInteractionBridge(null);
  setReadScope(null);
});

describe('flow 工具', () => {
  it('没有会话上下文时给出明确错误', async () => {
    setReadScope(null);
    const result = await flowTool.execute('c0', { action: 'start', title: '测试' }, undefined);
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('no_session');
  });

  it('start 创建流程；已有进行中的流程时不重复创建', async () => {
    const created = await flowTool.execute(
      'c1',
      { action: 'start', title: '求职：杭州 前端' },
      undefined,
    );
    expect(created.isError).toBeUndefined();
    expect(textOf(created)).toContain('已开始流程「求职：杭州 前端」');
    expect(textOf(created)).toContain('澄清');
    expect(textOf(created)).toContain('flow action="submit"');
    expect(created.details.status).toBe('active');
    expect(created.details.stage).toBe('clarify');

    const runId = created.details.runId as string;
    const again = await flowTool.execute('c2', { action: 'start', title: '再来一个' }, undefined);
    expect(again.isError).toBeUndefined();
    expect(again.details.existing).toBe(true);
    expect(again.details.runId).toBe(runId);
    expect(textOf(again)).toContain('没有新建');

    const restart = await flowTool.execute(
      'c3',
      { action: 'start', title: '重新开始', restart: true },
      undefined,
    );
    expect(restart.details.runId).not.toBe(runId);
    expect(restart.details.restart).toBe(true);
    const old = await readFlowRun(runId);
    expect(old?.status).toBe('cancelled');
  });

  it('不存在的流程 id 直接报错', async () => {
    const result = await flowTool.execute(
      'c1',
      { action: 'start', flow: 'nope', title: '测试' },
      undefined,
    );
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('invalid_flow');
    expect(textOf(result)).toContain('delivery');
  });

  it('submit 弹出 gate 卡片；用户通过后进入下一阶段并落库', async () => {
    const bridge = stubBridge();
    await flowTool.execute('c1', { action: 'start', title: '求职：杭州 前端' }, undefined);

    const running = flowTool.execute(
      'call-approve',
      {
        action: 'submit',
        stage: 'clarify',
        summary: '杭州前端，15K 以上',
        highlights: ['城市：杭州', '薪资底线 15K', '排除外包驻场'],
        output: '## 澄清单\n- 城市：杭州',
      },
      undefined,
    );
    await waitForGate(1);
    const gate = gateOf(0);
    expect(gate.title).toContain('「澄清」');
    expect(gate.stageTitle).toBe('澄清');
    expect(gate.stepLabel).toBe('1 / 5');
    expect(gate.isLast).toBe(false);
    expect(gate.summary).toBe('杭州前端，15K 以上');
    expect(gate.highlights).toEqual(['城市：杭州', '薪资底线 15K', '排除外包驻场']);
    expect(gate.output).toContain('城市：杭州');

    // 等待确认期间已经落库为 waiting
    const waiting = await latestFlowRunForSession('sess-flow-1');
    expect(waiting?.stages[0]?.status).toBe('waiting');

    bridge.respond('call-approve', {
      status: 'answered',
      values: { decision: 'approve', feedback: '没问题，继续' },
    });
    const result = await running;
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('进入第 2/5 步「方案」');
    expect(textOf(result)).toContain('用户备注：没问题，继续');
    expect(result.details).toMatchObject({ status: 'active', stage: 'propose', currentStage: 1 });

    const persisted = await latestFlowRunForSession('sess-flow-1');
    expect(persisted?.stages[0]?.status).toBe('approved');
    expect(persisted?.stages[0]?.feedback).toBe('没问题，继续');
    expect(persisted?.stages[1]?.status).toBe('active');
    expect(persisted?.events.map((event) => event.type)).toEqual(['start', 'submit', 'approve']);
  });

  it('用户退回修改：停在原阶段并带上意见，重新提交同一阶段可以再通过', async () => {
    const bridge = stubBridge();
    await flowTool.execute('c1', { action: 'start', title: '求职：杭州 前端' }, undefined);

    const first = flowTool.execute(
      'call-revise',
      {
        action: 'submit',
        stage: 'clarify',
        summary: '第一版',
        highlights: ['第一版要点'],
        output: '内容',
      },
      undefined,
    );
    await waitForGate(1);
    bridge.respond('call-revise', {
      status: 'answered',
      values: { decision: 'revise', feedback: '城市写错了，是西安' },
    });
    const revised = await first;
    expect(revised.isError).toBeUndefined();
    expect(textOf(revised)).toContain('退回');
    expect(textOf(revised)).toContain('城市写错了，是西安');
    expect(textOf(revised)).toContain('重新提交同一阶段');
    expect(revised.details).toMatchObject({ status: 'active', stage: 'clarify', currentStage: 0 });

    const afterRevise = await latestFlowRunForSession('sess-flow-1');
    expect(afterRevise?.stages[0]?.status).toBe('active');
    expect(afterRevise?.stages[0]?.feedback).toBe('城市写错了，是西安');

    const second = flowTool.execute(
      'call-again',
      {
        action: 'submit',
        stage: 'clarify',
        summary: '第二版',
        highlights: ['第二版要点'],
        output: '内容',
      },
      undefined,
    );
    await waitForGate(2);
    bridge.respond('call-again', { status: 'answered', values: { decision: 'approve' } });
    const approved = await second;
    expect(approved.details).toMatchObject({ stage: 'propose', currentStage: 1 });
    const finalRun = await latestFlowRunForSession('sess-flow-1');
    expect(finalRun?.stages[0]?.round).toBe(2);
  });

  it('用户终止：流程变为 cancelled，之后的提交报 finished', async () => {
    const bridge = stubBridge();
    await flowTool.execute('c1', { action: 'start', title: '求职' }, undefined);
    const running = flowTool.execute(
      'call-cancel',
      { action: 'submit', stage: 'clarify', summary: '摘要', highlights: ['要点'], output: '内容' },
      undefined,
    );
    await waitForGate(1);
    bridge.respond('call-cancel', {
      status: 'answered',
      values: { decision: 'cancel', feedback: '不想做了' },
    });
    const result = await running;
    expect(textOf(result)).toContain('终止了流程');
    expect(result.details.status).toBe('cancelled');

    const later = await flowTool.execute(
      'c2',
      { action: 'submit', stage: 'clarify', summary: '摘要', highlights: ['要点'], output: '内容' },
      undefined,
    );
    expect(later.isError).toBe(true);
    expect(later.details.code).toBe('finished');
  });

  it('确认卡片被跳过（未回应 / 停止）：不推进阶段，返回错误提示', async () => {
    const bridge = stubBridge();
    await flowTool.execute('c1', { action: 'start', title: '求职' }, undefined);
    const running = flowTool.execute(
      'call-dismiss',
      { action: 'submit', stage: 'clarify', summary: '摘要', highlights: ['要点'], output: '内容' },
      undefined,
    );
    await waitForGate(1);
    bridge.respond('call-dismiss', { status: 'denied' });
    const result = await running;
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('unknown_decision');
    expect(textOf(result)).toContain('确认没有完成');

    const run = await latestFlowRunForSession('sess-flow-1');
    expect(run?.status).toBe('active');
    expect(run?.currentStage).toBe(0);
    expect(run?.stages[0]?.status).toBe('active');
  });

  it('跳阶段提交返回 wrong_stage，不会弹卡片', async () => {
    stubBridge();
    await flowTool.execute('c1', { action: 'start', title: '求职' }, undefined);
    const result = await flowTool.execute(
      'c2',
      { action: 'submit', stage: 'propose', summary: '方案', highlights: ['要点'], output: '内容' },
      undefined,
    );
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('wrong_stage');
    expect(requests).toHaveLength(0);
  });

  it('submit 缺 highlights 时给出可行动错误，不弹卡片也不落库', async () => {
    stubBridge();
    await flowTool.execute('c1', { action: 'start', title: '求职' }, undefined);
    const missing = await flowTool.execute(
      'c2',
      { action: 'submit', stage: 'clarify', summary: '摘要', output: '内容' },
      undefined,
    );
    expect(missing.isError).toBe(true);
    expect(missing.details.code).toBe('missing_argument');
    expect(textOf(missing)).toContain('highlights');
    expect(requests).toHaveLength(0);

    const blank = await flowTool.execute(
      'c3',
      { action: 'submit', stage: 'clarify', summary: '摘要', highlights: ['  '], output: '内容' },
      undefined,
    );
    expect(blank.isError).toBe(true);
    expect(blank.details.code).toBe('missing_argument');
    const run = await latestFlowRunForSession('sess-flow-1');
    expect(run?.stages[0]?.status).toBe('active');
  });

  it('五个阶段依次通过后流程完成，重新开始/回看状态都可用', async () => {
    const bridge = stubBridge();
    const started = await flowTool.execute(
      'c0',
      { action: 'start', title: '求职：杭州 前端' },
      undefined,
    );
    const runId = started.details.runId as string;

    const stages = ['clarify', 'propose', 'plan', 'execute', 'deliver'];
    let last: Awaited<ReturnType<typeof flowTool.execute>> | null = null;
    for (const [index, stage] of stages.entries()) {
      const callId = `call-${stage}`;
      const running = flowTool.execute(
        callId,
        {
          action: 'submit',
          stage,
          summary: `${stage} 摘要`,
          highlights: [`${stage} 要点一`, `${stage} 要点二`],
          output: `${stage} 产出`,
        },
        undefined,
      );
      await waitForGate(index + 1);
      const gate = gateOf(index);
      expect(gate.stepLabel).toBe(`${index + 1} / 5`);
      expect(gate.isLast).toBe(index === stages.length - 1);
      expect(gate.highlights).toEqual([`${stage} 要点一`, `${stage} 要点二`]);
      bridge.respond(callId, { status: 'answered', values: { decision: 'approve' } });
      last = await running;
      if (index === stages.length - 1) {
        expect(textOf(last)).toContain('已完成');
        expect(last.details.status).toBe('done');
      } else {
        expect(last.details.currentStage).toBe(index + 1);
      }
    }

    const run = await readFlowRun(runId);
    expect(run?.status).toBe('done');
    expect(run?.stages.every((stage) => stage.status === 'approved')).toBe(true);
    expect(run?.events.filter((event) => event.type === 'approve')).toHaveLength(5);

    const status = await flowTool.execute('c-status', { action: 'status' }, undefined);
    expect(textOf(status)).toContain('已完成');
    expect(status.details.status).toBe('done');

    const reopen = await flowTool.execute(
      'c-reopen',
      { action: 'reopen', stage: 'propose' },
      undefined,
    );
    expect(reopen.isError).toBe(true);
    expect(reopen.details.code).toBe('finished');
  });

  it('reopen 回到前面阶段：后续阶段重置为待开始，当前步骤重新等待提交', async () => {
    const bridge = stubBridge();
    await flowTool.execute('c0', { action: 'start', title: '求职' }, undefined);

    const run1 = flowTool.execute(
      'c1',
      { action: 'submit', stage: 'clarify', summary: '澄清', highlights: ['要点'], output: '一' },
      undefined,
    );
    await waitForGate(1);
    bridge.respond('c1', { status: 'answered', values: { decision: 'approve' } });
    await run1;

    const run2 = flowTool.execute(
      'c2',
      { action: 'submit', stage: 'propose', summary: '方案', highlights: ['要点'], output: '二' },
      undefined,
    );
    await waitForGate(2);
    bridge.respond('c2', { status: 'answered', values: { decision: 'approve' } });
    await run2;

    const reopened = await flowTool.execute(
      'c3',
      { action: 'reopen', stage: 'clarify' },
      undefined,
    );
    expect(reopened.isError).toBeUndefined();
    expect(textOf(reopened)).toContain('已回到第 1 步「澄清」');
    expect(reopened.details).toMatchObject({ currentStage: 0, stage: 'clarify', status: 'active' });
    const run = await latestFlowRunForSession('sess-flow-1');
    expect(run?.stages[1]?.status).toBe('pending');
    expect(run?.stages[2]?.status).toBe('pending');
  });

  it('status 在没有流程时给出引导；cancel 会终止进行中的流程', async () => {
    const empty = await flowTool.execute('c1', { action: 'status' }, undefined);
    expect(textOf(empty)).toContain('还没有流程记录');

    await flowTool.execute('c2', { action: 'start', title: '求职' }, undefined);
    const cancelled = await flowTool.execute(
      'c3',
      { action: 'cancel', summary: '用户不做了' },
      undefined,
    );
    expect(textOf(cancelled)).toContain('已终止流程');
    expect(cancelled.details.status).toBe('cancelled');

    const again = await flowTool.execute('c4', { action: 'cancel' }, undefined);
    expect(again.isError).toBe(true);
    expect(again.details.code).toBe('finished');
  });
});
