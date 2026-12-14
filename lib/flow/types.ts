export type FlowRunStatus = 'active' | 'done' | 'cancelled';
export type FlowStageStatus = 'pending' | 'active' | 'waiting' | 'approved';
export type FlowDecision = 'approve' | 'revise' | 'cancel';

/** 流程定义里的一个阶段：所有文案随提交/确认的工具结果一起交给模型。 */
export interface FlowStageDef {
  id: string;
  title: string;
  /** 这个阶段要做什么。 */
  goal: string;
  /** 提交时要包含什么。 */
  deliverable: string;
}

export interface FlowDef {
  id: string;
  title: string;
  description: string;
  stages: FlowStageDef[];
}

/** 一次流程里某个阶段的当前状态；提交产出和用户意见都留在这里。 */
export interface FlowStageState extends FlowStageDef {
  status: FlowStageStatus;
  /** 给确认卡片看的一行摘要。 */
  summary: string;
  /** 给确认卡片看的要点（2–5 条）：用户扫这一眼就要知道结论和要拍板的事。 */
  highlights: string[];
  /** 完整产出（Markdown）：卡片里折叠显示，历史记录里可展开看全文。 */
  output: string;
  feedback: string;
  /** 被提交过几次（含被退回的）。 */
  round: number;
  startedAt?: number;
  submittedAt?: number;
  decidedAt?: number;
}

export type FlowEventType =
  | 'start'
  | 'submit'
  | 'approve'
  | 'revise'
  | 'note'
  | 'reopen'
  | 'cancel';

/** 端到端记录的一条事件；时间线在界面「流程记录」里按顺序展示。 */
export interface FlowEvent {
  id: string;
  at: number;
  stage?: string;
  type: FlowEventType;
  text: string;
}

export interface FlowRun {
  id: string;
  flowId: string;
  flowTitle: string;
  title: string;
  /** 哪个会话发起的；流程记录跨会话保留，但状态栏和提示注入只认当前会话。 */
  sessionId: string;
  status: FlowRunStatus;
  /** 当前阶段在 stages 里的下标；流程完成后停在最后一个阶段。 */
  currentStage: number;
  stages: FlowStageState[];
  events: FlowEvent[];
  createdAt: number;
  updatedAt: number;
}

/** 列表用的摘要；不含各阶段产出与事件。 */
export interface FlowSummary {
  id: string;
  flowId: string;
  flowTitle: string;
  title: string;
  sessionId: string;
  status: FlowRunStatus;
  currentStage: number;
  stageCount: number;
  currentStageTitle: string;
  createdAt: number;
  updatedAt: number;
}

export const FLOW_TITLE_MAX = 60;
export const FLOW_SUMMARY_MAX = 120;
export const FLOW_HIGHLIGHTS_MAX = 6;
export const FLOW_HIGHLIGHT_CHARS_MAX = 160;
export const FLOW_OUTPUT_MAX = 8_000;
export const FLOW_FEEDBACK_MAX = 500;
/** 事件上限：超了丢最早的事件，避免一次流程无限膨胀。 */
export const FLOW_EVENT_MAX = 300;

export const FLOW_EVENT_LABEL: Record<FlowEventType, string> = {
  start: '开始流程',
  submit: '提交阶段产出',
  approve: '节点确认通过',
  revise: '节点退回修改',
  note: '节点确认未完成',
  reopen: '回到先前阶段',
  cancel: '流程终止',
};

export type FlowErrorCode =
  | 'not_found'
  | 'finished'
  | 'no_active'
  | 'wrong_stage'
  | 'invalid_stage'
  | 'invalid_input'
  | 'invalid_decision';

export class FlowError extends Error {
  readonly code: FlowErrorCode;

  constructor(message: string, code: FlowErrorCode) {
    super(message);
    this.name = 'FlowError';
    this.code = code;
  }
}
