import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { DEFAULT_FLOW_ID, getFlowDef, listFlowDefs } from '@/lib/flow/defs';
import {
  approveFlowStage,
  cancelFlowRun,
  createFlowRun,
  renderFlowStatus,
  reopenFlowStage,
  reviseFlowStage,
  settleFlowGateWithoutDecision,
  submitFlowStage,
} from '@/lib/flow/engine';
import { activeFlowRunForSession, latestFlowRunForSession, saveFlowRun } from '@/lib/flow/store';
import {
  FLOW_OUTPUT_MAX,
  FLOW_SUMMARY_MAX,
  FLOW_TITLE_MAX,
  FlowError,
  type FlowErrorCode,
  type FlowRun,
  type FlowRunStatus,
} from '@/lib/flow/types';
import { requireInteractionBridge } from './bridge';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  action: Type.Union(
    [
      Type.Literal('start'),
      Type.Literal('submit'),
      Type.Literal('status'),
      Type.Literal('reopen'),
      Type.Literal('cancel'),
    ],
    {
      description:
        'start 开始一次流程；submit 提交当前阶段产出并请用户确认；status 查看当前进度与退回意见；reopen 回到前面某个阶段修改；cancel 终止流程。',
    },
  ),
  flow: Type.Optional(
    Type.String({
      description: `start 时的流程 id，省略按 "${DEFAULT_FLOW_ID}"（按流程交付：澄清→方案→规划→执行→交付）。`,
      maxLength: 40,
    }),
  ),
  title: Type.Optional(
    Type.String({
      description: `start 时这次流程的标题（例如「求职：杭州 前端」），最多 ${FLOW_TITLE_MAX} 字。`,
      maxLength: FLOW_TITLE_MAX,
    }),
  ),
  restart: Type.Optional(
    Type.Boolean({
      description:
        'start 时当前会话已有进行中的流程：只有用户明确要放弃旧的重新开始，才传 true；否则返回旧流程状态。',
    }),
  ),
  stage: Type.Optional(
    Type.String({
      description:
        'submit 时当前阶段 id（只能用 status 里标出的 stage，例如 clarify / propose）；reopen 时目标阶段 id。',
      maxLength: 40,
    }),
  ),
  summary: Type.Optional(
    Type.String({
      description: `submit 时这一步产出的一句话摘要，显示在确认卡片最上面，最多 ${FLOW_SUMMARY_MAX} 字。`,
      maxLength: FLOW_SUMMARY_MAX * 2,
    }),
  ),
  highlights: Type.Optional(
    Type.Array(
      Type.String({
        description: '一条要点：短句，60 字以内，写结论、关键数字或需要用户拍板的事。',
        maxLength: 300,
      }),
      {
        description:
          'submit 时给确认卡片看的要点（建议 2–5 条，最多 6 条）：用户在卡片上主要扫这些要点来通过或退回，所以只写必须知道或要拍板的事；不要把表格/长清单整张贴进来，那些放完整产出（output）或文件里。',
      },
    ),
  ),
  output: Type.Optional(
    Type.String({
      description: `submit 时这一步的完整产出（Markdown），存入流程记录；确认卡片里默认折叠，展开后按 Markdown 渲染，最多 ${FLOW_OUTPUT_MAX} 字。表格、长清单、逐岗明细放这里或会话文件里，不要指望用户直接在卡片上读它。`,
      maxLength: FLOW_OUTPUT_MAX + 100,
    }),
  ),
});

type FlowAction = 'start' | 'submit' | 'status' | 'reopen' | 'cancel';

interface FlowDetails {
  action: FlowAction;
  runId?: string;
  flowId?: string;
  status?: FlowRunStatus;
  stage?: string;
  stageTitle?: string;
  currentStage?: number;
  stageCount?: number;
  existing?: boolean;
  restart?: boolean;
  summary?: string;
  code?: FlowErrorCode | 'missing_argument' | 'no_session' | 'invalid_flow' | 'unknown_decision';
  error?: string;
}

function trimmed(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function errorResult(message: string, details: FlowDetails): AgentToolResult<FlowDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

function runDetails(run: FlowRun, action: FlowAction, summary?: string): FlowDetails {
  const stage = run.stages[run.currentStage];
  return {
    action,
    runId: run.id,
    flowId: run.flowId,
    status: run.status,
    stage: stage?.id,
    stageTitle: stage?.title,
    currentStage: run.currentStage,
    stageCount: run.stages.length,
    ...(summary ? { summary } : {}),
  };
}

function flowList(): string {
  return listFlowDefs()
    .map((def) => `${def.id}（${def.title}）`)
    .join('、');
}

function stageLine(run: FlowRun, index: number): string {
  const stage = run.stages[index];
  if (!stage) return '';
  const current = index === run.currentStage && run.status === 'active';
  return `${current ? '▶' : '·'} 第 ${index + 1} 步「${stage.title}」（stage="${stage.id}"）`;
}

function normalizeError(error: unknown): { message: string; code: FlowErrorCode } | null {
  if (!(error instanceof FlowError)) return null;
  return { message: error.message, code: error.code };
}

const SUBMIT_HINT =
  '提交方式：summary 一句话；highlights 写 2–5 条要点（每条 ≤60 字，写结论、关键数字或要用户拍板的事）；output 放完整产出（卡片里折叠显示，表格和长清单放这里或写进文件）。';

export const flowTool: AgentTool<typeof parameters, FlowDetails> = {
  name: 'flow',
  label: '流程',
  description:
    '按「强制流程」推进需要用户逐节点确认的多阶段任务：每一步的产出先提交给用户，用户在确认卡片上通过、退回修改或终止，通过后才进入下一阶段。' +
    '系统提示的 <skills> 里标着［流程技能］的技能必须用它来跑：先 skill read 读正文，再 flow start；每个阶段做完用 submit 提交，用户通过前不做下一阶段的事。' +
    'start：开始一次流程（flow 省略为 delivery：澄清→方案→规划→执行→交付；title 写清这次任务）；当前会话已有进行中的流程时不会重复创建，只有用户明确放弃旧的才传 restart:true。' +
    'submit：提交当前阶段的产出（stage、summary、highlights、output）。会弹出确认卡片等用户决定：通过→返回里会给出下一阶段；退回→按意见改完重新 submit 同一阶段；终止→停止。summary 一句话；highlights 2–5 条要点（每条 ≤60 字，用户主要看它来拍板；写结论/关键数字/要他选什么）；output 完整产出（卡片里折叠、按 Markdown 渲染，表格和长清单放这里或文件里）。只能提交当前 active 的阶段，不能跳阶段、不能重复提交正在等待确认的阶段，也不能替用户点通过。' +
    'status：看当前流程走到哪一步、上一轮退回意见是什么；换轮、被压缩或客户改主意后先调它。' +
    'reopen：用户要回到前面某个阶段修改时用（stage），后面的阶段会作废并需要重新确认。' +
    'cancel：用户明确要终止流程时用。' +
    '反例：一次性的单步问答、没有真人确认需求的小任务不要套流程。',
  parameters,
  replay: 'never',

  async execute(toolCallId, params, signal): Promise<AgentToolResult<FlowDetails>> {
    const action = params.action;
    const scope = currentReadScope();
    if (!scope || scope === 'global') {
      return errorResult('当前没有会话上下文，流程只能在会话里使用。', {
        action,
        code: 'no_session',
      });
    }
    const sessionId = scope;

    if (action === 'start') {
      const flowId = trimmed(params.flow) || DEFAULT_FLOW_ID;
      const def = getFlowDef(flowId);
      if (!def) {
        return errorResult(`没有流程「${flowId}」。可用流程：${flowList()}。`, {
          action,
          code: 'invalid_flow',
        });
      }

      const existing = await activeFlowRunForSession(sessionId);
      if (existing && params.restart !== true) {
        return {
          content: [
            {
              type: 'text',
              text: [
                `当前会话已有进行中的流程「${existing.title}」，没有新建。继续它，不要重新开始；只有用户明确要放弃旧的，才带 restart: true 重新调用 start。`,
                '',
                renderFlowStatus(existing),
              ].join('\n'),
            },
          ],
          details: { ...runDetails(existing, action, '已有进行中的流程'), existing: true },
        };
      }

      if (existing) {
        const cancelled = cancelFlowRun(existing, {
          reason: '用户要求重新开始流程',
        });
        await saveFlowRun(cancelled.run, cancelled.event);
      }

      const now = Date.now();
      const created = createFlowRun(def, {
        id: crypto.randomUUID(),
        title: trimmed(params.title) || def.title,
        sessionId,
        now,
      });
      await saveFlowRun(created.run, created.event);
      const run = created.run;
      const first = run.stages[0];
      const lines = [
        `已开始流程「${run.title}」（${def.title}，flow="${def.id}"），共 ${run.stages.length} 步：`,
        ...run.stages.map((_stage, index) => stageLine(run, index)),
        '',
        `当前第 1 步「${first?.title ?? ''}」（stage="${first?.id ?? ''}"）：${first?.goal ?? ''}`,
        `本步提交时要包含：${first?.deliverable ?? ''}`,
        SUBMIT_HINT,
        '做完这一步后用 flow action="submit" 提交；用户在确认卡片上通过后才会进入下一步，不能跳阶段。',
      ];
      return {
        content: [{ type: 'text', text: lines.join('\n') }],
        details: {
          ...runDetails(run, action, `开始「${run.title}」`),
          restart: existing ? true : undefined,
        },
      };
    }

    if (action === 'status') {
      const run = await latestFlowRunForSession(sessionId);
      if (!run) {
        return {
          content: [
            {
              type: 'text',
              text: '当前会话还没有流程记录。需要按流程交付时用 flow action="start" 开始。',
            },
          ],
          details: { action },
        };
      }
      return {
        content: [
          {
            type: 'text',
            text: `${renderFlowStatus(run)}\n\n（完整历史在界面「流程记录」里可回访。）`,
          },
        ],
        details: runDetails(run, action, '查看流程状态'),
      };
    }

    const active = await activeFlowRunForSession(sessionId);

    if (action === 'reopen') {
      const stage = trimmed(params.stage);
      if (!stage) {
        return errorResult('reopen 需要 stage：要回到哪个阶段（例如 propose）。', {
          action,
          code: 'missing_argument',
        });
      }
      if (!active) {
        const latest = await latestFlowRunForSession(sessionId);
        return errorResult(
          latest
            ? `流程「${latest.title}」已经结束（${latest.status === 'done' ? '已完成' : '已终止'}），不能回到之前的阶段；需要时重新 start。`
            : '当前会话没有进行中的流程。',
          { action, code: latest ? 'finished' : 'no_active', runId: latest?.id },
        );
      }
      try {
        const changed = reopenFlowStage(active, { stage });
        await saveFlowRun(changed.run, changed.event);
        const run = changed.run;
        const target = run.stages[run.currentStage];
        return {
          content: [
            {
              type: 'text',
              text: [
                `已回到第 ${run.currentStage + 1} 步「${target?.title ?? ''}」（stage="${target?.id ?? ''}"），它之后的阶段作废、需要重新确认。`,
                '',
                renderFlowStatus(run),
              ].join('\n'),
            },
          ],
          details: runDetails(run, action, `回到「${target?.title ?? ''}」阶段`),
        };
      } catch (error) {
        const flowError = normalizeError(error);
        if (!flowError) throw error;
        return errorResult(flowError.message, { action, code: flowError.code, runId: active.id });
      }
    }

    if (action === 'cancel') {
      if (!active) {
        const latest = await latestFlowRunForSession(sessionId);
        return errorResult(
          latest
            ? `流程「${latest.title}」已经结束（${latest.status === 'done' ? '已完成' : '已终止'}），不需要再终止。`
            : '当前会话没有进行中的流程。',
          { action, code: latest ? 'finished' : 'no_active', runId: latest?.id },
        );
      }
      const reason = trimmed(params.summary);
      const changed = cancelFlowRun(active, { reason: reason || undefined });
      await saveFlowRun(changed.run, changed.event);
      const run = changed.run;
      const stage = run.stages[run.currentStage];
      return {
        content: [
          {
            type: 'text',
            text: `已终止流程「${run.title}」，停在「${stage?.title ?? ''}」阶段${reason ? `（原因：${reason}）` : ''}。告诉用户流程已终止、之前收集的结果仍然有效；用户明确要重新开始时再 flow action="start"。`,
          },
        ],
        details: runDetails(run, action, `终止「${run.title}」`),
      };
    }

    // submit
    const stageId = trimmed(params.stage);
    const summaryInput = trimmed(params.summary);
    const highlightsInput = Array.isArray(params.highlights) ? params.highlights : [];
    const outputInput = typeof params.output === 'string' ? params.output : '';
    if (!stageId) {
      return errorResult('submit 需要 stage：当前阶段的 id（先用 flow action="status" 确认）。', {
        action,
        code: 'missing_argument',
      });
    }
    if (!summaryInput) {
      return errorResult('submit 需要 summary：一句话写清这一步的产出，显示在确认卡片上。', {
        action,
        code: 'missing_argument',
      });
    }
    if (highlightsInput.every((item) => !item.trim())) {
      return errorResult(
        'submit 需要 highlights：至少 1 条要点（建议 2–5 条，每条 ≤60 字）。卡片上用户主要看这些要点来通过或退回，写结论、关键数字或要他拍板的事；完整内容放 output。',
        { action, code: 'missing_argument' },
      );
    }
    if (!outputInput.trim()) {
      return errorResult(
        'submit 需要 output：这一步的完整产出（Markdown），会存入流程记录并在卡片里折叠显示。',
        {
          action,
          code: 'missing_argument',
        },
      );
    }
    if (!active) {
      const latest = await latestFlowRunForSession(sessionId);
      return errorResult(
        latest
          ? `流程「${latest.title}」已经结束（${latest.status === 'done' ? '已完成' : '已终止'}），不能再提交；需要新流程时用 flow action="start"。`
          : '当前会话没有进行中的流程。先用 flow action="start" 开始，再逐阶段提交。',
        { action, code: latest ? 'finished' : 'no_active', runId: latest?.id },
      );
    }

    let submitted: ReturnType<typeof submitFlowStage>;
    try {
      submitted = submitFlowStage(active, {
        stage: stageId,
        summary: summaryInput,
        highlights: highlightsInput,
        output: outputInput,
      });
    } catch (error) {
      const flowError = normalizeError(error);
      if (!flowError) throw error;
      return errorResult(flowError.message, { action, code: flowError.code, runId: active.id });
    }
    await saveFlowRun(submitted.run, submitted.event);
    const waitingRun = submitted.run;
    const stage = waitingRun.stages[waitingRun.currentStage];
    if (!stage) {
      return errorResult('流程阶段记录异常，无法打开确认卡片。', { action, code: 'invalid_stage' });
    }

    const bridge = requireInteractionBridge();
    const answer = await bridge.request(
      {
        kind: 'gate',
        toolCallId,
        title: `确认流程节点：「${stage.title}」`,
        flowTitle: waitingRun.flowTitle,
        stageTitle: stage.title,
        stepLabel: `${waitingRun.currentStage + 1} / ${waitingRun.stages.length}`,
        isLast: waitingRun.currentStage + 1 >= waitingRun.stages.length,
        summary: stage.summary,
        highlights: stage.highlights,
        output: stage.output,
      },
      signal,
    );

    if (answer.status !== 'answered' || !answer.values) {
      const outcome = answer.status === 'cancelled' ? 'cancelled' : 'dismissed';
      try {
        const settled = settleFlowGateWithoutDecision(waitingRun, { outcome });
        await saveFlowRun(settled.run, settled.event);
      } catch (error) {
        const flowError = normalizeError(error);
        if (!flowError) throw error;
      }
      const label = outcome === 'cancelled' ? '用户停止了这一轮' : '用户没有回应确认卡片';
      return errorResult(
        `流程节点「${stage.title}」的确认没有完成（${label}）。阶段仍停在「${stage.title}」：不要推进到下一阶段，也不要重复提交；如果用户还在，用 ask_user 问清楚是继续、修改还是终止。`,
        { action, code: 'unknown_decision', runId: waitingRun.id, stage: stage.id },
      );
    }

    const decision = trimmed(answer.values.decision);
    const feedback = answer.values.feedback ?? '';

    if (decision === 'approve') {
      let approved: ReturnType<typeof approveFlowStage>;
      try {
        approved = approveFlowStage(waitingRun, { feedback });
      } catch (error) {
        const flowError = normalizeError(error);
        if (!flowError) throw error;
        return errorResult(flowError.message, {
          action,
          code: flowError.code,
          runId: waitingRun.id,
        });
      }
      await saveFlowRun(approved.run, approved.event);
      const run = approved.run;
      const note = feedback.trim() ? `用户备注：${feedback.trim()}` : '';
      if (run.status === 'done') {
        const text = [
          `用户已通过并验收「${stage.title}」${note ? `（${note}）` : ''}。流程「${run.title}」全部 ${run.stages.length} 个阶段已完成。`,
          '如果用户还有明确的后续要求，按用户指令继续（需要确认的动作仍然逐次确认）；没有就收尾并告诉用户流程已完成，可在「流程记录」里回看每一步的产出与确认。',
        ].join('\n');
        return {
          content: [{ type: 'text', text }],
          details: runDetails(run, action, `通过「${stage.title}」· 流程完成`),
        };
      }
      const next = run.stages[run.currentStage];
      const text = [
        `用户已通过「${stage.title}」${note ? `（${note}）` : ''}。进入第 ${run.currentStage + 1}/${run.stages.length} 步「${next?.title ?? ''}」（stage="${next?.id ?? ''}"）：${next?.goal ?? ''}`,
        `本步提交时要包含：${next?.deliverable ?? ''}`,
        SUBMIT_HINT,
        '完成后用 flow action="submit" 提交；用户确认通过前不要开始再下一步。',
      ].join('\n');
      return {
        content: [{ type: 'text', text }],
        details: runDetails(run, action, `通过「${stage.title}」→ ${next?.title ?? ''}`),
      };
    }

    if (decision === 'revise') {
      let revised: ReturnType<typeof reviseFlowStage>;
      try {
        revised = reviseFlowStage(waitingRun, { feedback });
      } catch (error) {
        const flowError = normalizeError(error);
        if (!flowError) throw error;
        return errorResult(flowError.message, {
          action,
          code: flowError.code,
          runId: waitingRun.id,
        });
      }
      await saveFlowRun(revised.run, revised.event);
      const run = revised.run;
      const text = [
        `用户退回了「${stage.title}」，要求修改。修改意见：${feedback.trim() || '（未填写具体意见，请说明你打算怎么改并请用户确认）'}`,
        `按意见修改后用 flow action="submit"（stage="${stage.id}"）重新提交同一阶段；不要跳到下一阶段。`,
      ].join('\n');
      return {
        content: [{ type: 'text', text }],
        details: runDetails(run, action, `退回「${stage.title}」修改`),
      };
    }

    if (decision === 'cancel') {
      const reason = feedback.trim() || '用户在确认卡片上终止了流程';
      let cancelled: ReturnType<typeof cancelFlowRun>;
      try {
        cancelled = cancelFlowRun(waitingRun, { reason });
      } catch (error) {
        const flowError = normalizeError(error);
        if (!flowError) throw error;
        return errorResult(flowError.message, {
          action,
          code: flowError.code,
          runId: waitingRun.id,
        });
      }
      await saveFlowRun(cancelled.run, cancelled.event);
      const run = cancelled.run;
      return {
        content: [
          {
            type: 'text',
            text: `用户在确认卡片上终止了流程「${run.title}」。不要再继续这个流程的步骤；告诉用户流程已终止、停在「${stage.title}」，已经收集到的结果可以保留。用户明确要求重新开始时再 flow action="start"。`,
          },
        ],
        details: runDetails(run, action, '用户终止流程'),
      };
    }

    // 卡片返回了无法识别的决定：按「未决定」收尾，阶段回到待提交。
    try {
      const settled = settleFlowGateWithoutDecision(waitingRun, { outcome: 'dismissed' });
      await saveFlowRun(settled.run, settled.event);
    } catch (error) {
      const flowError = normalizeError(error);
      if (!flowError) throw error;
    }
    return errorResult(
      `无法识别确认卡片的决定「${decision || '空'}」。阶段停在「${stage.title}」，请用 ask_user 问清楚下一步。`,
      {
        action,
        code: 'unknown_decision',
        runId: waitingRun.id,
        stage: stage.id,
      },
    );
  },
};
