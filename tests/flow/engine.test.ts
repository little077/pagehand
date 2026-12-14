import { describe, expect, it } from 'vitest';
import { DELIVERY_FLOW } from '@/lib/flow/defs';
import {
  approveFlowStage,
  cancelFlowRun,
  createFlowRun,
  hydrateFlowRun,
  renderFlowForPrompt,
  renderFlowStatus,
  reopenFlowStage,
  reviseFlowStage,
  settleFlowGateWithoutDecision,
  submitFlowStage,
  summarizeFlow,
} from '@/lib/flow/engine';
import {
  FLOW_HIGHLIGHT_CHARS_MAX,
  FLOW_HIGHLIGHTS_MAX,
  FLOW_OUTPUT_MAX,
  FLOW_SUMMARY_MAX,
  FlowError,
  type FlowRun,
} from '@/lib/flow/types';

function start(): FlowRun {
  return createFlowRun(DELIVERY_FLOW, {
    id: 'run-1',
    title: '求职：杭州 前端',
    sessionId: 's-1',
    now: 100,
  }).run;
}

function expectFlowError(run: () => unknown, code: string): FlowError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(FlowError);
    expect((error as FlowError).code).toBe(code);
    return error as FlowError;
  }
  throw new Error('expected FlowError');
}

describe('流程引擎', () => {
  it('新建流程：第 1 阶段开始、其余待开始，并记一条 start 事件', () => {
    const { run, event } = createFlowRun(DELIVERY_FLOW, {
      id: 'run-1',
      title: '  求职：杭州   前端  ',
      sessionId: 's-1',
      now: 100,
    });

    expect(run.title).toBe('求职：杭州 前端');
    expect(run.status).toBe('active');
    expect(run.currentStage).toBe(0);
    expect(run.stages.map((stage) => stage.id)).toEqual([
      'clarify',
      'propose',
      'plan',
      'execute',
      'deliver',
    ]);
    expect(run.stages[0]?.status).toBe('active');
    expect(run.stages[0]?.highlights).toEqual([]);
    expect(run.stages[1]?.status).toBe('pending');
    expect(event.type).toBe('start');
    expect(event.text).toContain('澄清');
    expect(run.events).toHaveLength(1);
  });

  it('只能提交当前 active 的阶段：跳阶段、等待确认时重复提交都被拒绝', () => {
    const run = start();
    const skipped = expectFlowError(
      () =>
        submitFlowStage(run, {
          stage: 'propose',
          summary: '方案',
          highlights: ['方案要点'],
          output: '方案内容',
        }),
      'wrong_stage',
    );
    expect(skipped.message).toContain('澄清');

    const submitted = submitFlowStage(run, {
      stage: 'clarify',
      summary: '杭州前端，15K 以上',
      highlights: ['城市：杭州', '薪资底线 15K', '排除外包驻场'],
      output: '澄清单全文',
      now: 200,
    });
    expect(submitted.run.stages[0]?.status).toBe('waiting');
    expect(submitted.run.stages[0]?.submittedAt).toBe(200);
    expect(submitted.run.stages[0]?.round).toBe(1);
    expect(submitted.run.stages[0]?.highlights).toEqual([
      '城市：杭州',
      '薪资底线 15K',
      '排除外包驻场',
    ]);
    expect(submitted.event.type).toBe('submit');
    expect(submitted.event.text).toContain('杭州前端，15K 以上');

    expectFlowError(
      () =>
        submitFlowStage(submitted.run, {
          stage: 'clarify',
          summary: '再交一次',
          highlights: ['摘要'],
          output: '内容',
        }),
      'wrong_stage',
    );
  });

  it('空产出、超长摘要或缺少要点都直接报错，且不改变原记录', () => {
    const run = start();
    expectFlowError(
      () =>
        submitFlowStage(run, {
          stage: 'clarify',
          summary: '摘要',
          highlights: ['要点'],
          output: '   ',
        }),
      'invalid_input',
    );
    expectFlowError(
      () =>
        submitFlowStage(run, {
          stage: 'clarify',
          summary: '甲'.repeat(FLOW_SUMMARY_MAX + 1),
          highlights: ['要点'],
          output: '内容',
        }),
      'invalid_input',
    );
    expectFlowError(
      () =>
        submitFlowStage(run, {
          stage: 'clarify',
          summary: '摘要',
          highlights: ['要点'],
          output: '乙'.repeat(FLOW_OUTPUT_MAX + 1),
        }),
      'invalid_input',
    );
    const noHighlights = expectFlowError(
      () => submitFlowStage(run, { stage: 'clarify', summary: '摘要', output: '内容' }),
      'invalid_input',
    );
    expect(noHighlights.message).toContain('highlights');
    expectFlowError(
      () =>
        submitFlowStage(run, {
          stage: 'clarify',
          summary: '摘要',
          highlights: ['   ', ''],
          output: '内容',
        }),
      'invalid_input',
    );
    expect(run.stages[0]?.status).toBe('active');
  });

  it('要点会压空格、截断超长项、最多保留 6 条', () => {
    const submitted = submitFlowStage(start(), {
      stage: 'clarify',
      summary: '摘要',
      highlights: [
        '  第一条\n要点  ',
        ...Array.from({ length: 8 }, (_, index) => `要点 ${index + 2}`),
        '超'.repeat(FLOW_HIGHLIGHT_CHARS_MAX + 20),
      ],
      output: '内容',
    });
    const highlights = submitted.run.stages[0]?.highlights ?? [];
    expect(highlights).toHaveLength(FLOW_HIGHLIGHTS_MAX);
    expect(highlights[0]).toBe('第一条 要点');
    const longTail = submitFlowStage(start(), {
      stage: 'clarify',
      summary: '摘要',
      highlights: ['长'.repeat(FLOW_HIGHLIGHT_CHARS_MAX + 30)],
      output: '内容',
    });
    expect(longTail.run.stages[0]?.highlights[0]).toHaveLength(FLOW_HIGHLIGHT_CHARS_MAX);
  });

  it('用户通过后进入下一阶段；最后一个阶段通过后流程完成', () => {
    let run = start();
    for (const [index, stage] of DELIVERY_FLOW.stages.entries()) {
      run = submitFlowStage(run, {
        stage: stage.id,
        summary: `${stage.title}摘要`,
        highlights: [`${stage.title}要点`],
        output: `${stage.title}完整产出`,
        now: 1000 + index * 10,
      }).run;
      const approved = approveFlowStage(run, { now: 2000 + index * 10 });
      run = approved.run;
      expect(run.stages[index]?.status).toBe('approved');
      if (index < DELIVERY_FLOW.stages.length - 1) {
        expect(run.status).toBe('active');
        expect(run.currentStage).toBe(index + 1);
        expect(run.stages[index + 1]?.status).toBe('active');
        expect(approved.event.text).toContain(`进入「${DELIVERY_FLOW.stages[index + 1]?.title}」`);
      } else {
        expect(run.status).toBe('done');
        expect(approved.event.text).toContain('已完成');
      }
    }
    expectFlowError(
      () =>
        submitFlowStage(run, {
          stage: 'deliver',
          summary: '再交',
          highlights: ['要点'],
          output: '内容',
        }),
      'finished',
    );
  });

  it('通过时的备注写进阶段记录和事件文本', () => {
    const submitted = submitFlowStage(start(), {
      stage: 'clarify',
      summary: '澄清单',
      highlights: ['杭州', '15K 以上'],
      output: '内容',
    }).run;
    const approved = approveFlowStage(submitted, { feedback: '  ？城市改成西安 ', now: 500 });
    expect(approved.run.stages[0]?.feedback).toBe('？城市改成西安');
    expect(approved.event.text).toContain('备注：？城市改成西安');
  });

  it('退回修改：阶段回到 active 并带上意见，重新提交同一阶段会累加提交次数', () => {
    const submitted = submitFlowStage(start(), {
      stage: 'clarify',
      summary: '第一版',
      highlights: ['第一版要点'],
      output: '第一版内容',
    }).run;
    const revised = reviseFlowStage(submitted, { feedback: '城市写杭州，不是上海', now: 300 });
    expect(revised.run.status).toBe('active');
    expect(revised.run.currentStage).toBe(0);
    expect(revised.run.stages[0]?.status).toBe('active');
    expect(revised.run.stages[0]?.feedback).toBe('城市写杭州，不是上海');
    expect(revised.event.type).toBe('revise');

    const again = submitFlowStage(revised.run, {
      stage: 'clarify',
      summary: '第二版',
      highlights: ['第二版要点'],
      output: '第二版内容',
      now: 400,
    });
    expect(again.run.stages[0]?.status).toBe('waiting');
    expect(again.run.stages[0]?.summary).toBe('第二版');
    expect(again.run.stages[0]?.highlights).toEqual(['第二版要点']);
    expect(again.run.stages[0]?.round).toBe(2);
  });

  it('确认卡片没有给出决定：停在原阶段，不推进', () => {
    const submitted = submitFlowStage(start(), {
      stage: 'clarify',
      summary: '澄清单',
      highlights: ['要点'],
      output: '内容',
    }).run;
    const settled = settleFlowGateWithoutDecision(submitted, { outcome: 'dismissed', now: 300 });
    expect(settled.run.status).toBe('active');
    expect(settled.run.currentStage).toBe(0);
    expect(settled.run.stages[0]?.status).toBe('active');
    expect(settled.event.type).toBe('note');
    expect(settled.event.text).toContain('没有完成');

    expectFlowError(() => approveFlowStage(settled.run), 'invalid_input');
  });

  it('终止流程：状态变为 cancelled，之后不能再提交', () => {
    const submitted = submitFlowStage(start(), {
      stage: 'clarify',
      summary: '澄清单',
      highlights: ['要点'],
      output: '内容',
    }).run;
    const cancelled = cancelFlowRun(submitted, { reason: '用户不想找了', now: 300 });
    expect(cancelled.run.status).toBe('cancelled');
    expect(cancelled.run.stages[0]?.status).toBe('active');
    expect(cancelled.event.type).toBe('cancel');
    expect(cancelled.event.text).toContain('用户不想找了');
    expectFlowError(
      () =>
        submitFlowStage(cancelled.run, {
          stage: 'clarify',
          summary: '摘要',
          highlights: ['要点'],
          output: '内容',
        }),
      'finished',
    );
  });

  it('reopen 回到前面的阶段：之后的阶段作废为待开始，需要重新确认', () => {
    let run = start();
    run = submitFlowStage(run, {
      stage: 'clarify',
      summary: '澄清',
      highlights: ['一'],
      output: '一',
    }).run;
    run = approveFlowStage(run).run;
    run = submitFlowStage(run, {
      stage: 'propose',
      summary: '方案',
      highlights: ['二'],
      output: '二',
    }).run;
    run = approveFlowStage(run).run;
    expect(run.currentStage).toBe(2);

    // 不能跳到还没走到的阶段
    expectFlowError(() => reopenFlowStage(run, { stage: 'execute' }), 'wrong_stage');
    expectFlowError(() => reopenFlowStage(run, { stage: 'nope' }), 'invalid_stage');

    const reopened = reopenFlowStage(run, { stage: 'propose', now: 900 });
    expect(reopened.run.currentStage).toBe(1);
    expect(reopened.run.stages[0]?.status).toBe('approved');
    expect(reopened.run.stages[1]?.status).toBe('active');
    expect(reopened.run.stages[1]?.output).toBe('');
    expect(reopened.run.stages[1]?.highlights).toEqual([]);
    expect(reopened.run.stages[2]?.status).toBe('pending');
    expect(reopened.event.type).toBe('reopen');
  });

  it('状态渲染与提示注入：进行中才注入，已完成不占上下文', () => {
    const run = start();
    const submitted = submitFlowStage(run, {
      stage: 'clarify',
      summary: '杭州前端，15K 以上',
      highlights: ['杭州', '15K 以上'],
      output: '澄清单全文',
    }).run;
    expect(renderFlowStatus(run)).toContain('当前阶段「澄清」要做的事');
    expect(renderFlowStatus(submitted)).toContain('等待用户确认');
    expect(renderFlowStatus(submitted)).toContain('杭州前端，15K 以上');

    const prompt = renderFlowForPrompt(submitted);
    expect(prompt).toContain('【进行中的流程】');
    expect(prompt).toContain('当前第 1/5 步「澄清」');
    expect(prompt).toContain('flow action="submit"');

    const revised = reviseFlowStage(submitted, { feedback: '薪资写 15K 以上' }).run;
    expect(renderFlowForPrompt(revised)).toContain('上一轮用户意见：薪资写 15K 以上');

    const cancelled = cancelFlowRun(revised).run;
    expect(renderFlowForPrompt(cancelled)).toBe('');
  });

  it('摘要字段完整，供列表与排序使用', () => {
    const run = start();
    const summary = summarizeFlow(run);
    expect(summary).toMatchObject({
      id: 'run-1',
      flowId: 'delivery',
      flowTitle: DELIVERY_FLOW.title,
      title: '求职：杭州 前端',
      sessionId: 's-1',
      status: 'active',
      currentStage: 0,
      stageCount: 5,
      currentStageTitle: '澄清',
    });
  });

  it('旧记录没有 highlights 字段：hydrateFlowRun 补成空数组', () => {
    const legacy = structuredClone(start());
    for (const stage of legacy.stages) {
      delete (stage as Partial<typeof stage>).highlights;
    }
    const hydrated = hydrateFlowRun(legacy);
    expect(hydrated.stages.every((stage) => Array.isArray(stage.highlights))).toBe(true);
    expect(hydrated.stages[0]?.highlights).toEqual([]);
  });
});
