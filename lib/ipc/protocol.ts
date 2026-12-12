import type {
  BudgetPreset,
  BudgetSnapshot,
  BudgetStopDetail,
  RunStopInfo,
  StopReason,
} from '@/lib/agent/budget';
import type { GrantKey } from '@/lib/agent/grants';
import type { AskQuestion, InteractionStatus } from '@/lib/agent/interactions';
import type { UiSettings } from '@/lib/config/ui-settings';
import type { ContextSnapshot, ContextTraceEvent, WorkingMemory } from '@/lib/context/types';
import type { SessionSummary, SessionTitle } from '@/lib/sessions/record';

export interface ProviderConfig {
  presetId: string;
  baseUrl: string;
  modelId: string;
  apiKey: string;
  /** 当前模型是否接受图片输入；旧配置没有这个字段时按 false 处理。 */
  supportsImages?: boolean;
  /** 用户覆盖的上下文窗口；留空按 lib/config/model-capabilities.ts 推断。 */
  contextWindow?: number;
  /** 单轮任务预算档位；旧配置没有这个字段时按标准档处理。 */
  budgetPreset?: BudgetPreset;
}

export interface ToolImage {
  data: string;
  mimeType: string;
  width?: number;
  height?: number;
  size?: number;
}

/** 用户输入框附上的截图；data 是 base64，只在内存/Port 中使用，落盘时转成附件引用。 */
export interface ImageAttachment {
  id: string;
  data: string;
  mimeType: string;
  width: number;
  height: number;
  size: number;
  name?: string;
}

export type CaptureResult =
  | { ok: true; image: ImageAttachment }
  | {
      ok: false;
      cancelled?: boolean;
      error: string;
      reason?: 'escape' | 'cancel' | 'timeout' | 'too_small';
    };

/**
 * 用户随消息附上的文件（目前只收 PDF）。
 * data 是 base64，只走内存和 Port；后台落进会话文件后就不再传字节。
 */
export interface FileAttachment {
  name: string;
  mimeType: string;
  size: number;
  data: string;
}

/** 文件在会话里的落点：只记路径和元信息，模型按路径用工具读。 */
export interface UserFileRef {
  name: string;
  path: string;
  mime: string;
  bytes: number;
  pages?: number;
}

export type TaskStatus = 'pending' | 'in_progress' | 'completed';

/** 会话级任务清单的一项；扁平结构，不做层级和优先级。 */
export interface TaskItem {
  text: string;
  status: TaskStatus;
}

export type ChatItem =
  | {
      kind: 'user';
      id: string;
      text: string;
      attachments?: ImageAttachment[];
      /** 用户随消息附上的文件，只留会话路径，不存字节。 */
      files?: UserFileRef[];
      /** 这一轮怎么结束的、花了多少；运行中为空。 */
      run?: RunStopInfo;
    }
  | {
      kind: 'assistant';
      id: string;
      text: string;
      status: 'streaming' | 'done' | 'error';
      error?: string;
    }
  | {
      kind: 'tool';
      id: string;
      toolCallId: string;
      name: string;
      args?: unknown;
      status: 'running' | 'ok' | 'error';
      summary: string;
      details?: unknown;
      images?: ToolImage[];
      startedAt: number;
      durationMs?: number;
    }
  | {
      kind: 'interaction';
      id: string;
      toolCallId: string;
      mode: 'ask' | 'permission';
      title: string;
      questions?: AskQuestion[];
      reason?: string;
      /** 有值才允许「始终允许」这个站点。 */
      grantOrigin?: string | null;
      status: 'pending' | InteractionStatus;
      answers?: Record<string, string>;
      startedAt: number;
    }
  | {
      kind: 'context_divider';
      id: string;
      checkpointId: string;
      coveredItemCount: number;
      beforeTokens: number;
      afterTokens: number;
      summary: WorkingMemory;
      status: 'done' | 'degraded';
      createdAt: number;
    };

export type InteractionItem = Extract<ChatItem, { kind: 'interaction' }>;
export type ContextDividerItem = Extract<ChatItem, { kind: 'context_divider' }>;

export type TraceKind = 'run' | 'tool' | 'error';

export interface TraceEntry {
  id: string;
  at: number;
  kind: TraceKind;
  title: string;
  detail?: string;
}

export type DebugTraceChannel =
  | 'text'
  | 'structure'
  | 'pixels'
  | 'action'
  | 'wait'
  | 'interaction'
  | 'other';

export interface DebugTraceImageMeta {
  mimeType: string;
  bytes: number;
  width?: number;
  height?: number;
}

export interface DebugTraceTarget {
  ref?: string | null;
  tag?: string;
  role?: string | null;
  label?: string | null;
  selector?: string | null;
  name?: string | null;
  risk_label?: string | null;
}

export interface DebugTraceStep {
  seq: number;
  tool: string;
  toolCallId: string;
  args: unknown;
  startedAt: number;
  durationMs?: number;
  status: 'running' | 'ok' | 'error';
  errorCode?: string;
  summary: string;
  resultPreview: string;
  resultChars: number;
  images: DebugTraceImageMeta[];
  channel: DebugTraceChannel;
  page?: { url: string; title: string } | null;
  target?: DebugTraceTarget | null;
  read_empty?: boolean;
  flags: string[];
}

export interface DebugTraceFlags {
  screenshotCount: number;
  screenshotBeforeRead: boolean;
  screenshotOnTextTask: boolean;
  repeatCalls: number;
  actionWithoutInspect: boolean;
  unverifiedActions: number;
  readEmpty: number;
  blocked: boolean;
  forbiddenLabels: string[];
}

/** 一轮任务实际消耗的模型 token；按每次 assistant 响应累加。 */
export interface DebugTraceUsage {
  /** 模型调用次数（每次 message_end 算一次）。 */
  calls: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
}

/** 一轮任务里的预算事件；用来复盘「什么时候提示收尾、什么时候被拦」。 */
export interface DebugTraceBudgetEvent {
  /** 事件发生的绝对时间，导出时换算成相对开轮的秒数。 */
  at: number;
  kind: 'soft' | 'blocked' | 'timeout' | 'end';
  /** 事件发生时已放行的工具调用数；被拦截的那次不计。 */
  calls: number;
  tokens: number;
  /** 仅 blocked / timeout 有。 */
  detail?: BudgetStopDetail;
}

export interface DebugTraceRun {
  id: string;
  startedAt: number;
  endedAt: number | null;
  prompt: string;
  model: {
    presetId: string;
    baseUrl: string;
    modelId: string;
    supportsImages: boolean;
  } | null;
  toolset: string[];
  page: { url: string; title: string } | null;
  steps: DebugTraceStep[];
  answer: string;
  status: 'running' | 'done' | 'error' | 'stopped';
  /** 这一轮用的预算档位与上限；旧诊断包没有这个字段。 */
  budget?: {
    preset: BudgetPreset;
    maxCalls: number;
    maxTokens: number;
    maxMs: number;
    contextWindow: number;
  };
  /** 运行时写入的终止原因；旧诊断包没有这个字段。 */
  stopReason?: StopReason;
  /** 预算停下的具体维度：calls / tokens / time / context。 */
  stopDetail?: BudgetStopDetail;
  /** 预算事件流（收尾提示、拦截、到时、结束）；旧诊断包没有这个字段。 */
  budgetEvents?: DebugTraceBudgetEvent[];
  /** 上下文事件流（估算、压缩、外置、降级）；旧诊断包没有这个字段。 */
  contextEvents?: ContextTraceEvent[];
  /** 软着陆提示是否真的发出过；旧诊断包按 false 处理。 */
  softWarned?: boolean;
  notes: string[];
  flags: DebugTraceFlags;
  /** 旧诊断包没有这个字段，读取时要按 0 处理。 */
  usage?: DebugTraceUsage;
}

export interface DebugTrace {
  version: 1;
  runs: DebugTraceRun[];
}

export interface SessionSnapshot {
  config: ProviderConfig | null;
  items: ChatItem[];
  trace: TraceEntry[];
  debugTrace: DebugTrace | null;
  busy: boolean;
  sessionId: string | null;
  title: SessionTitle;
  /** 正在跑的那一轮的预算用量；侧边栏重连时用它恢复预算条。 */
  budget?: BudgetSnapshot | null;
  /** 本轮实际发给模型的上下文占比与分段。 */
  context?: ContextSnapshot | null;
  /** 会话级任务清单；侧边栏重连时用它恢复进度条。 */
  tasks?: TaskItem[];
}

/** 产物抽屉里的单个文件；只给 UI 展示，不含内容。 */
export interface VfsFileView {
  path: string;
  mime: string;
  bytes: number;
  updatedAt: number;
  /** 文件来源；UI 据此把抓取内容算作工作文件，而不是成果。 */
  source?: 'fetch' | 'model' | 'tool' | 'upload';
}

/** 其他会话的文件分组；展开“其他会话”时才请求。 */
export interface VfsSessionView {
  sessionId: string;
  title: string;
  files: VfsFileView[];
}

export type UiToBg =
  | { type: 'hello' }
  | { type: 'send'; text: string; images?: ImageAttachment[]; files?: FileAttachment[] }
  | { type: 'capture_screenshot'; requestId: string }
  | { type: 'abort' }
  | { type: 'compact_context' }
  | { type: 'new_thread' }
  | { type: 'save_config'; config: ProviderConfig }
  | { type: 'list_models'; requestId: string; baseUrl: string; apiKey: string }
  | { type: 'list_sessions' }
  | { type: 'open_session'; id: string }
  | { type: 'rename_session'; id: string; title: string }
  | { type: 'delete_session'; id: string }
  | { type: 'list_grants' }
  | { type: 'revoke_grant'; origin: string; toolName: string }
  | { type: 'list_vfs'; sessionId: string | null; withOthers?: boolean }
  | { type: 'preview_vfs'; sessionId: string; path: string }
  | { type: 'read_vfs_text'; sessionId: string; path: string }
  | { type: 'clear_vfs_work'; sessionId: string }
  | { type: 'download_vfs'; sessionId: string; path: string }
  | { type: 'delete_vfs'; sessionId: string; path: string }
  | { type: 'load_ui_settings' }
  | { type: 'save_ui_settings'; settings: UiSettings }
  | { type: 'clear_local_data' }
  | {
      type: 'respond_interaction';
      toolCallId: string;
      status: 'answered' | 'denied';
      always?: boolean;
      values?: Record<string, string>;
    };

export type BgToUi =
  | ({ type: 'ready' } & SessionSnapshot)
  | { type: 'config'; config: ProviderConfig | null }
  | {
      type: 'user_message';
      id: string;
      text: string;
      attachments?: ImageAttachment[];
      files?: UserFileRef[];
    }
  | {
      type: 'screenshot_captured';
      requestId: string;
      result: CaptureResult;
    }
  | { type: 'assistant_start'; id: string }
  | { type: 'assistant_delta'; id: string; text: string }
  | { type: 'assistant_end'; id: string; text: string; error?: string }
  | {
      type: 'tool_start';
      id: string;
      toolCallId: string;
      name: string;
      args?: unknown;
      startedAt: number;
    }
  | {
      type: 'tool_end';
      id: string;
      name: string;
      ok: boolean;
      summary: string;
      details?: unknown;
      images?: ToolImage[];
      durationMs?: number;
    }
  | { type: 'trace'; entry: TraceEntry }
  | { type: 'debug_trace'; trace: DebugTrace }
  | { type: 'budget'; snapshot: BudgetSnapshot }
  | { type: 'context'; snapshot: ContextSnapshot | null }
  | { type: 'tasks'; tasks: TaskItem[] }
  | { type: 'context_checkpoint'; item: ContextDividerItem }
  | { type: 'run_end'; userId: string; info: RunStopInfo }
  | { type: 'busy'; value: boolean }
  | { type: 'interaction_open'; item: InteractionItem }
  | {
      type: 'interaction_settle';
      id: string;
      status: InteractionStatus;
      answers?: Record<string, string>;
    }
  | {
      type: 'session_switched';
      sessionId: string | null;
      title: SessionTitle;
      items: ChatItem[];
      trace: TraceEntry[];
      debugTrace: DebugTrace | null;
      context: ContextSnapshot | null;
      tasks?: TaskItem[];
    }
  /** 首条任务才创建会话 ID；创建后立即同步，否则 UI 会用 null 去查文件。 */
  | { type: 'session_id'; sessionId: string | null }
  /** 会话文件发生变化（写入 / 删除 / 抓取落盘），UI 据此刷新列表与角标。 */
  | { type: 'vfs_changed'; sessionId: string | null }
  | { type: 'sessions'; sessions: SessionSummary[] }
  | { type: 'vfs_files'; sessionId: string | null; files: VfsFileView[]; others?: VfsSessionView[] }
  | { type: 'vfs_preview'; sessionId: string; path: string; text: string; truncated: boolean }
  | { type: 'vfs_preview_error'; sessionId: string; path: string; message: string }
  /** 导出用的整份文本（预览只给前 2000 字，导出要全文）；转换在侧边栏完成。 */
  | { type: 'vfs_text'; sessionId: string; path: string; text: string }
  | { type: 'vfs_text_error'; sessionId: string; path: string; message: string }
  | { type: 'vfs_download'; name: string; mime: string; base64: string }
  | { type: 'vfs_download_error'; message: string }
  | { type: 'vfs_deleted'; sessionId: string; path: string; ok: boolean; message?: string }
  | { type: 'grants'; grants: GrantKey[] }
  | { type: 'ui_settings'; settings: UiSettings }
  | { type: 'local_data_cleared' }
  | { type: 'models'; requestId: string; models: string[] }
  | { type: 'models_error'; requestId: string; message: string }
  | { type: 'error'; message: string };

export const PORT_NAME = 'pagehand.sidepanel';
