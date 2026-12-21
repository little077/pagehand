import {
  FLOW_EVENT_MAX,
  FLOW_FEEDBACK_MAX,
  FLOW_HIGHLIGHT_CHARS_MAX,
  FLOW_HIGHLIGHTS_MAX,
  FLOW_OUTPUT_MAX,
  FLOW_SUMMARY_MAX,
  FLOW_TITLE_MAX,
  type FlowDef,
  FlowError,
  type FlowErrorCode,
  type FlowEvent,
  type FlowEventType,
  type FlowRun,
  type FlowRunStatus,
  type FlowStageState,
  type FlowStageStatus,
  type FlowSummary,
} from './types';

export interface FlowMutation {
  run: FlowRun;
  event: FlowEvent;
}

function clip(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : chars.slice(0, max).join('');
}

function cleanTitle(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return clip(text || '未命名流程', FLOW_TITLE_MAX);
}

function requireText(value: string, label: string, max: number): string {
  const text = value.trim();
  if (!text) throw new FlowError(`${label}不能为空。`, 'invalid_input');
  if ([...text].length > max) {
    throw new FlowError(`${label}最多 ${max} 字，现在 ${[...text].length} 字。`, 'invalid_input');
  }
  return text;
}

function cleanFeedback(value: string | undefined): string {
  return clip((value ?? '').replace(/\r\n/g, '\n').trim(), FLOW_FEEDBACK_MAX);
}

/** 规整要点列表：去空行与重复项、压空格、每条截到上限、最多保留 6 条。 */
export function cleanHighlights(input: readonly string[] | undefined): string[] {
  const items: string[] = [];
  const seen = new Set<string>();
  for (const raw of input ?? []) {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const clipped = clip(text, FLOW_HIGHLIGHT_CHARS_MAX);
    if (seen.has(clipped)) continue;
    seen.add(clipped);
    items.push(clipped);
    if (items.length >= FLOW_HIGHLIGHTS_MAX) break;
  }
  return items;
}

function eventId(now: number): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `ev-${now.toString(36)}-${random}`;
}

function pushEvent(
  run: FlowRun,
  input: { type: FlowEventType; text: string; stage?: string },
  now: number,
): FlowEvent {
  const event: FlowEvent = {
    id: eventId(now),
    at: now,
    type: input.type,
    text: input.text,
    ...(input.stage ? { stage: input.stage } : {}),
  };
  run.events.push(event);
  if (run.events.length > FLOW_EVENT_MAX) {
    run.events.splice(0, run.events.length - FLOW_EVENT_MAX);
  }
  return event;
}

function cloneRun(run: FlowRun): FlowRun {
  return structuredClone(run);
}

function currentStageOf(run: FlowRun): FlowStageState {
  const stage = run.stages[run.currentStage];
  if (!stage) {
    throw new FlowError('流程没有当前阶段，记录可能已损坏。', 'invalid_stage');
  }
  return stage;
}

export function flowStageMarker(status: FlowStageStatus): string {
  if (status === 'approved') return '[✓]';
  if (status === 'waiting') return '[?]';
  if (status === 'active') return '[>]';
  return '[ ]';
}

/** 新建一次流程：第 1 阶段立即开始，其余待开始；记录一条 start 事件。 */
export function createFlowRun(
  def: FlowDef,
  input: { id: string; title: string; sessionId: string; now?: number },
): FlowMutation {
  const now = input.now ?? Date.now();
  if (def.stages.length === 0) {
    throw new FlowError('流程定义没有任何阶段。', 'invalid_stage');
  }
  const stages: FlowStageState[] = def.stages.map((stage, index) => ({
    ...stage,
    status: index === 0 ? 'active' : 'pending',
    summary: '',
    highlights: [],
    output: '',
    feedback: '',
    round: 0,
    ...(index === 0 ? { startedAt: now } : {}),
  }));
  const first = stages[0] as FlowStageState;
  const run: FlowRun = {
    id: input.id,
    flowId: def.id,
    flowTitle: def.title,
    title: cleanTitle(input.title),
    sessionId: input.sessionId,
    status: 'active',
    currentStage: 0,
    stages,
    events: [],
    createdAt: now,
    updatedAt: now,
  };
  const event = pushEvent(
    run,
    { type: 'start', stage: first.id, text: `开始流程「${run.title}」，第 1 步：${first.title}` },
    now,
  );
  return { run, event };
}

/**
 * 提交当前阶段的产出：阶段进入 waiting，等待用户确认。
 * 只能提交「当前阶段」且必须是 active；跳阶段或等待确认时重复提交都直接报错。
 */
export function submitFlowStage(
  run: FlowRun,
  input: { stage: string; summary: string; highlights?: string[]; output: string; now?: number },
): FlowMutation {
  if (run.status !== 'active') {
    throw new FlowError(
      `流程「${run.title}」已${run.status === 'done' ? '完成' : '终止'}，不能继续提交；需要新流程时用 flow action="start" 重新开始。`,
      'finished',
    );
  }
  const now = input.now ?? Date.now();
  const stage = currentStageOf(run);
  const stageId = input.stage.trim();
  if (stageId !== stage.id) {
    throw new FlowError(
      `当前阶段是第 ${run.currentStage + 1} 步「${stage.title}」（stage="${stage.id}"），不能提交「${stageId || '空'}」。按顺序推进，不得跳阶段。`,
      'wrong_stage',
    );
  }
  if (stage.status !== 'active') {
    throw new FlowError(
      `「${stage.title}」已经提交，正在等待用户确认，不能重复提交。`,
      'wrong_stage',
    );
  }
  const summary = requireText(
    input.summary.replace(/\s+/g, ' '),
    '阶段摘要（summary）',
    FLOW_SUMMARY_MAX,
  );
  const highlights = cleanHighlights(input.highlights);
  if (highlights.length === 0) {
    throw new FlowError(
      '阶段要点（highlights）不能为空：写 2–5 条用户必须知道或要拍板的事（每条 60 字以内），卡片上只展示这些要点。',
      'invalid_input',
    );
  }
  const output = requireText(input.output, '阶段产出（output）', FLOW_OUTPUT_MAX);

  const next = cloneRun(run);
  const target = next.stages[next.currentStage] as FlowStageState;
  target.status = 'waiting';
  target.summary = summary;
  target.highlights = highlights;
  target.output = output;
  target.submittedAt = now;
  target.round += 1;
  next.updatedAt = now;
  const event = pushEvent(
    next,
    {
      type: 'submit',
      stage: target.id,
      text: `提交第 ${next.currentStage + 1} 步「${target.title}」：${summary}`,
    },
    now,
  );
  return { run: next, event };
}

/** 用户通过当前阶段：进入下一阶段；最后一个阶段通过则整个流程完成。 */
export function approveFlowStage(
  run: FlowRun,
  input: { feedback?: string; now?: number } = {},
): FlowMutation {
  if (run.status !== 'active') {
    throw new FlowError('流程已经结束，没有待确认的阶段。', 'finished');
  }
  const now = input.now ?? Date.now();
  const stage = currentStageOf(run);
  if (stage.status !== 'waiting') {
    throw new FlowError('当前没有等待用户确认的阶段。', 'invalid_input');
  }
  const feedback = cleanFeedback(input.feedback);
  const next = cloneRun(run);
  const target = next.stages[next.currentStage] as FlowStageState;
  target.status = 'approved';
  target.decidedAt = now;
  if (feedback) target.feedback = feedback;

  const isLast = next.currentStage + 1 >= next.stages.length;
  let text = `通过第 ${next.currentStage + 1} 步「${target.title}」${feedback ? `（备注：${feedback}）` : ''}`;
  if (isLast) {
    next.status = 'done';
    text += `；流程「${next.title}」全部 ${next.stages.length} 个阶段已完成`;
  } else {
    next.currentStage += 1;
    const upcoming = next.stages[next.currentStage] as FlowStageState;
    upcoming.status = 'active';
    upcoming.startedAt = now;
    text += `，进入「${upcoming.title}」`;
  }
  next.updatedAt = now;
  const event = pushEvent(next, { type: 'approve', stage: target.id, text }, now);
  return { run: next, event };
}

/** 用户退回当前阶段：回到 active 并带上修改意见，下一轮重新提交同一阶段。 */
export function reviseFlowStage(
  run: FlowRun,
  input: { feedback?: string; now?: number } = {},
): FlowMutation {
  if (run.status !== 'active') {
    throw new FlowError('流程已经结束，没有可退回的阶段。', 'finished');
  }
  const now = input.now ?? Date.now();
  const stage = currentStageOf(run);
  if (stage.status !== 'waiting') {
    throw new FlowError('当前没有等待用户确认的阶段。', 'invalid_input');
  }
  const feedback = cleanFeedback(input.feedback);
  const next = cloneRun(run);
  const target = next.stages[next.currentStage] as FlowStageState;
  target.status = 'active';
  target.decidedAt = now;
  target.feedback = feedback;
  next.updatedAt = now;
  const event = pushEvent(
    next,
    {
      type: 'revise',
      stage: target.id,
      text: `退回第 ${next.currentStage + 1} 步「${target.title}」修改：${feedback || '未填写具体意见'}`,
    },
    now,
  );
  return { run: next, event };
}

/** 确认卡片未得到决定，阶段回到 active，保留产出供重新提交。 */
export function settleFlowGateWithoutDecision(
  run: FlowRun,
  input: { outcome: 'dismissed' | 'cancelled' | 'interrupted'; now?: number },
): FlowMutation {
  if (run.status !== 'active') {
    throw new FlowError('流程已经结束，没有待确认的阶段。', 'finished');
  }
  const now = input.now ?? Date.now();
  const stage = currentStageOf(run);
  if (stage.status !== 'waiting') {
    throw new FlowError('当前没有等待用户确认的阶段。', 'invalid_input');
  }
  const next = cloneRun(run);
  const target = next.stages[next.currentStage] as FlowStageState;
  target.status = 'active';
  next.updatedAt = now;
  const reason = {
    dismissed: '用户没有回应就直接发了新消息',
    cancelled: '用户停止了这一轮',
    interrupted: '后台中断，原确认卡片已失效',
  }[input.outcome];
  const event = pushEvent(
    next,
    {
      type: 'note',
      stage: target.id,
      text: `「${target.title}」的确认没有完成（${reason}），阶段停在待提交`,
    },
    now,
  );
  return { run: next, event };
}

/** 终止流程：已通过的阶段保留记录，等待中的阶段退回未通过状态。 */
export function cancelFlowRun(
  run: FlowRun,
  input: { reason?: string; now?: number } = {},
): FlowMutation {
  if (run.status !== 'active') {
    throw new FlowError('流程已经结束，不需要再终止。', 'finished');
  }
  const now = input.now ?? Date.now();
  const next = cloneRun(run);
  const stage = next.stages[next.currentStage] as FlowStageState;
  if (stage.status === 'waiting') stage.status = 'active';
  next.status = 'cancelled';
  next.updatedAt = now;
  const reason = clip((input.reason ?? '').replace(/\s+/g, ' ').trim(), 200);
  const event = pushEvent(
    next,
    {
      type: 'cancel',
      stage: stage.id,
      text: `终止流程「${next.title}」（停在「${stage.title}」）${reason ? `：${reason}` : ''}`,
    },
    now,
  );
  return { run: next, event };
}

/** 回到前面某个阶段：目标阶段重新变成 active，它之后的所有阶段都作废、需要重新确认。 */
export function reopenFlowStage(
  run: FlowRun,
  input: { stage: string; now?: number },
): FlowMutation {
  if (run.status !== 'active') {
    throw new FlowError('流程已经结束，不能回到之前的阶段；需要时重新开始流程。', 'finished');
  }
  const now = input.now ?? Date.now();
  const stageId = input.stage.trim();
  const index = run.stages.findIndex((stage) => stage.id === stageId);
  if (index < 0) {
    const ids = run.stages.map((stage) => `${stage.id}（${stage.title}）`).join('、');
    throw new FlowError(`没有阶段「${stageId || '空'}」。可选：${ids}。`, 'invalid_stage');
  }
  if (index > run.currentStage) {
    const current = currentStageOf(run);
    throw new FlowError(
      `第 ${index + 1} 步还没走到；当前只能回到第 ${run.currentStage + 1} 步「${current.title}」或更早的阶段。`,
      'wrong_stage',
    );
  }
  const next = cloneRun(run);
  for (let cursor = index; cursor < next.stages.length; cursor += 1) {
    const stage = next.stages[cursor] as FlowStageState;
    const reset: FlowStageState = {
      ...stage,
      status: cursor === index ? 'active' : 'pending',
      summary: '',
      highlights: [],
      output: '',
      feedback: '',
      round: 0,
      ...(cursor === index ? { startedAt: now } : {}),
    };
    delete reset.submittedAt;
    delete reset.decidedAt;
    next.stages[cursor] = reset;
  }
  next.currentStage = index;
  next.updatedAt = now;
  const target = next.stages[index] as FlowStageState;
  const event = pushEvent(
    next,
    {
      type: 'reopen',
      stage: target.id,
      text: `回到第 ${index + 1} 步「${target.title}」，之后的阶段需要重新确认`,
    },
    now,
  );
  return { run: next, event };
}

export function summarizeFlow(run: FlowRun): FlowSummary {
  const current = run.stages[run.currentStage] ?? run.stages[run.stages.length - 1];
  return {
    id: run.id,
    flowId: run.flowId,
    flowTitle: run.flowTitle,
    title: run.title,
    sessionId: run.sessionId,
    status: run.status,
    currentStage: run.currentStage,
    stageCount: run.stages.length,
    currentStageTitle: current?.title ?? '',
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

function statusWord(status: FlowRunStatus): string {
  if (status === 'done') return '已完成';
  if (status === 'cancelled') return '已终止';
  return '进行中';
}

function stageStatusWord(status: FlowStageStatus): string {
  if (status === 'approved') return '已通过';
  if (status === 'waiting') return '等待用户确认';
  if (status === 'active') return '进行中';
  return '未开始';
}

/** 给模型看的状态全文（flow status 的返回、reopen 之后的状态）。 */
export function renderFlowStatus(run: FlowRun): string {
  const current = run.stages[run.currentStage];
  const lines = [
    `流程「${run.title}」（${run.flowTitle}，flow="${run.flowId}"）· ${statusWord(run.status)}`,
    `阶段 ${Math.min(run.currentStage + 1, run.stages.length)}/${run.stages.length}：`,
  ];
  for (const [index, stage] of run.stages.entries()) {
    const summary = stage.summary ? ` — ${stage.summary}` : '';
    const round = stage.round > 1 ? `（第 ${stage.round} 次提交）` : '';
    lines.push(
      `${flowStageMarker(stage.status)} ${index + 1}. ${stage.title}［${stageStatusWord(stage.status)}］${summary}${round}`,
    );
  }
  if (run.status === 'active' && current) {
    lines.push(`当前阶段「${current.title}」要做的事：${current.goal}`);
    lines.push(`提交时要包含：${current.deliverable}`);
    if (current.status === 'active' && current.feedback) {
      lines.push(`上一轮用户意见：${current.feedback}`);
    }
    if (current.status === 'waiting') {
      lines.push('当前阶段正在等待用户确认；不要重复提交，也不要开始下一阶段。');
    } else {
      lines.push(
        `做完后用 flow action="submit"（stage="${current.id}"）提交，用户通过后才会进入下一步。`,
      );
    }
  }
  return lines.join('\n');
}

/**
 * 注入到下一轮用户消息里的流程状态。
 * 和任务清单一样只放用户消息，不改 system prompt（前缀缓存不失效）；
 * 流程结束就不再占上下文。
 */
export function renderFlowForPrompt(run: FlowRun): string {
  if (run.status !== 'active') return '';
  const current = run.stages[run.currentStage];
  if (!current) return '';
  const lines = [
    `【进行中的流程】「${run.title}」（flow="${run.flowId}"）当前第 ${run.currentStage + 1}/${run.stages.length} 步「${current.title}」`,
  ];
  for (const [index, stage] of run.stages.entries()) {
    const summary = stage.summary ? ` — ${stage.summary}` : '';
    lines.push(`${flowStageMarker(stage.status)} ${index + 1}. ${stage.title}${summary}`);
  }
  lines.push(
    `要求：围绕当前阶段工作，做完后用 flow action="submit"（stage="${current.id}"）提交，用户确认通过前不得进入下一阶段；上一轮退回意见要按条改掉。`,
  );
  if (current.feedback) lines.push(`上一轮用户意见：${current.feedback}`);
  return lines.join('\n');
}

/** 校验从 IndexedDB 读出来的记录是不是一条可用的流程（损坏记录直接忽略）。 */
export function isFlowRun(value: unknown): value is FlowRun {
  if (!value || typeof value !== 'object') return false;
  const run = value as Record<string, unknown>;
  if (
    typeof run.id !== 'string' ||
    typeof run.flowId !== 'string' ||
    typeof run.flowTitle !== 'string' ||
    typeof run.title !== 'string' ||
    typeof run.sessionId !== 'string' ||
    (run.status !== 'active' && run.status !== 'done' && run.status !== 'cancelled') ||
    typeof run.currentStage !== 'number' ||
    !Array.isArray(run.stages) ||
    !Array.isArray(run.events) ||
    typeof run.createdAt !== 'number' ||
    typeof run.updatedAt !== 'number'
  ) {
    return false;
  }
  if (run.stages.length === 0) return false;
  return run.stages.every((stage) => {
    if (!stage || typeof stage !== 'object') return false;
    const item = stage as Record<string, unknown>;
    return (
      typeof item.id === 'string' &&
      typeof item.title === 'string' &&
      typeof item.status === 'string' &&
      typeof item.summary === 'string' &&
      typeof item.output === 'string'
    );
  });
}

export function flowErrorCode(error: unknown): FlowErrorCode | null {
  return error instanceof FlowError ? error.code : null;
}

/** 兼容旧记录：要点字段是后加的，旧版本存下来的阶段没有 highlights，读回时补成空数组。 */
export function hydrateFlowRun(run: FlowRun): FlowRun {
  return {
    ...run,
    stages: run.stages.map((stage) => ({
      ...stage,
      highlights: Array.isArray(stage.highlights)
        ? stage.highlights.filter((item): item is string => typeof item === 'string')
        : [],
    })),
  };
}
