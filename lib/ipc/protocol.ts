import type { GrantKey } from '@/lib/agent/grants';
import type { AskQuestion, InteractionStatus } from '@/lib/agent/interactions';
import type { RunCheckpoint } from '@/lib/agent/run-recovery';
import type { RunStopInfo, StopReason } from '@/lib/agent/run-stop';
import type { DeliveryProgress } from '@/lib/agent/task-progress';
import type {
  BackupCategory,
  BackupManifest,
  BackupOptions,
  BackupRestoreResult,
  RestoreStrategy,
  WebDavConfig,
  WebDavSnapshot,
} from '@/lib/backup/types';
import type { UiSettings } from '@/lib/config/ui-settings';
import type { ContextSnapshot, ContextTraceEvent, WorkingMemory } from '@/lib/context/types';
import type { FlowRun, FlowSummary } from '@/lib/flow/types';
import type {
  MemoryAutoInfo,
  MemoryKind,
  MemoryLogEntry,
  MemoryOrigin,
  MemoryScope,
} from '@/lib/memory/types';
import type { ProfileMeta, ProfileRecord } from '@/lib/profile/types';
import type { SessionSummary, SessionTitle } from '@/lib/sessions/record';

export interface ProviderHeader {
  name: string;
  value: string;
}

export interface ProviderConfig {
  presetId: string;
  baseUrl: string;
  modelId: string;
  apiKey: string;
  /** 附加到模型请求的自定义 HTTP 请求头；值中的 {{sessionId}} 在发送前替换。 */
  headers?: ProviderHeader[];
  /** 当前模型是否接受图片输入；旧配置没有这个字段时按 false 处理。 */
  supportsImages?: boolean;
  /** 用户覆盖的上下文窗口；留空按 lib/config/model-capabilities.ts 推断。 */
  contextWindow?: number;
  /** 用户覆盖的单次输出上限；留空按模型名给保守值。 */
  maxOutputTokens?: number;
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
 * 用户在页面上点选的元素。只是选中那一刻的 DOM 快照（纯文本，不进附件表）；
 * selector 可直接传给 inspect / screenshot / interact 等工具继续使用。
 */
export interface ElementAttachment {
  id: string;
  /** 在所属文档内唯一的 CSS 选择器。 */
  selector: string;
  /** 小写标签名。 */
  tag: string;
  /** 输入框和消息气泡里显示的一行标签（aria-label / 文字摘录 / 标签名）。 */
  label: string;
  /** 可见文字摘录，最多 240 字。 */
  text?: string;
  /** 元素属性，最多 16 条，每条值最多 200 字。 */
  attributes?: Record<string, string>;
  rect?: { x: number; y: number; w: number; h: number };
  inViewport?: boolean;
  pageUrl?: string;
  pageTitle?: string;
  pickedAt?: number;
}

export type ElementPickResult =
  | { ok: true; element: ElementAttachment }
  | {
      ok: false;
      cancelled?: boolean;
      error: string;
      reason?: 'escape' | 'cancel' | 'timeout';
    };

/** 选元素进行中，从侧边栏转发给页面提示层的键盘动作。 */
export type ElementPickControl = 'cancel' | 'parent' | 'child';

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

/** 用户在本轮里显式引用的技能；和 text 分开存，气泡才能还原成块而不是一行文案。 */
export interface SkillRef {
  name: string;
  title: string;
  /** 引用时的用途说明，只用于悬停提示；不参与模型请求。 */
  description?: string;
}

export type ChatItem =
  | {
      kind: 'user';
      id: string;
      text: string;
      /** 模型上下文里的第几条 user（从 0 起，包含内部催办），用来定位分叉边界。 */
      promptIndex?: number;
      /** 本轮附加的技能引用，按插入顺序；不算进 text。 */
      skills?: SkillRef[];
      attachments?: ImageAttachment[];
      /** 用户随消息点选的页面元素，按点选顺序。 */
      elements?: ElementAttachment[];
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
      reasoningSummary?: string;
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
      mode: 'ask' | 'permission' | 'gate' | 'upload';
      title: string;
      questions?: AskQuestion[];
      reason?: string;
      /** 有值才允许「始终允许」这个站点。 */
      grantOrigin?: string | null;
      /** gate 模式：流程节点确认卡片的内容。 */
      flowTitle?: string;
      stageTitle?: string;
      stepLabel?: string;
      isLast?: boolean;
      summary?: string;
      highlights?: string[];
      output?: string;
      /** upload 模式：文件上传卡片的说明、允许的扩展名与最多文件数。 */
      uploadMessage?: string;
      accept?: string[];
      maxFiles?: number;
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
  tokenEstimate?: { args: number; text: number; images: number };
  verified?: boolean;
  reused?: boolean;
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
  /** 供应商报告的思考 token（是 output 的子集）；没报就是 undefined。 */
  reasoning?: number;
}

/**
 * 单次模型调用的时间线。旧诊断包没有这个字段。
 * 只有它能回答「慢在模型还是慢在工具」：墙钟耗时、首 token 延迟、结束原因、输出量。
 */
export interface DebugTraceLlmEvent {
  /** 本轮第几次调用，从 1 开始。 */
  call: number;
  startedAt: number;
  firstTokenAt?: number;
  lastTextAt?: number;
  endedAt?: number;
  durationMs?: number;
  /** 从发请求到第一段可见文本的时间；流式思考不算可见输出。 */
  firstTokenMs?: number;
  /** noToolCall / toolUse / length / error / aborted，原样记供应商的结束原因。 */
  finishReason?: string;
  input: number;
  output: number;
  reasoning?: number;
  cacheRead: number;
  cacheWrite: number;
  /** 调用期间是否触发过「长时间没有增量」的提示。 */
  stalled?: boolean;
  /** 是否因为静默超时或单次累计时长超限被中止。 */
  timedOut?: boolean;
}

export interface RunProgress {
  delivery?: DeliveryProgress;
  userId: string;
  startedAt: number;
  pausedMs: number;
  pausedAt: number | null;
  activity: string;
  latest?: string;
  /** 最近一次可见正文到达时，扣除用户等待时间后的本轮耗时。 */
  lastTextElapsedMs?: number;
  steps: number;
  failed: number;
  calls: number;
  tokens: number;
  limit: number | null;
}

export interface DebugAssistantMessage {
  id: string;
  call: number;
  at: number;
  messageType: 'progress' | 'partial' | 'final';
  text: string;
  reasoningSummary?: string;
  toolCallIds: string[];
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
  assistantMessages?: DebugAssistantMessage[];
  firstTextAt?: number;
  lastTextAt?: number;
  progressEvents?: { at: number; activity: string; toolCallId?: string; result?: string }[];
  status: 'running' | 'done' | 'error' | 'stopped';
  /** 运行时写入的终止原因；旧诊断包没有这个字段。 */
  stopReason?: StopReason;
  /** 单次模型调用时间线；旧诊断包没有这个字段，读取时按空数组处理。 */
  llmEvents?: DebugTraceLlmEvent[];
  /** 上下文事件流（估算、压缩、外置、降级）；旧诊断包没有这个字段。 */
  contextEvents?: ContextTraceEvent[];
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
  progress?: RunProgress | null;
  sessionId: string | null;
  title: SessionTitle;
  /** 本轮实际发给模型的上下文占比与分段。 */
  context?: ContextSnapshot | null;
  /** 会话级任务清单；侧边栏重连时用它恢复进度条。 */
  tasks?: TaskItem[];
  recovery?: RunCheckpoint | null;
  /** 当前会话最近一条强制流程（优先进行中）；没有就是 null。 */
  flow?: FlowRun | null;
}

/** 产物抽屉里的单个文件；只给 UI 展示，不含内容。 */
export interface VfsFileView {
  path: string;
  mime: string;
  bytes: number;
  updatedAt: number;
  /** 文件来源；UI 据此把抓取内容归到工作文件，不当成成果。 */
  source?: 'fetch' | 'model' | 'tool' | 'upload';
  /** 改名前的旧路径：回答里的旧链接靠它继续能打开。 */
  previousPaths?: string[];
}

/** 其他会话的文件分组；展开“其他会话”时才请求。 */
export interface VfsSessionView {
  sessionId: string;
  title: string;
  files: VfsFileView[];
}

/** 技能列表项；正文不在列表里，打开详情时才取。 */
export interface SkillView {
  /** 同名内置模板存在时，比较完整正文和元数据，保留用户自定义版本。 */
  templateCurrent?: boolean;
  name: string;
  title: string;
  description: string;
  /** 绑定的强制流程 id；绑定后读正文会要求用 flow 工具按阶段走。 */
  flow?: string;
  enabled: boolean;
  origin: 'user' | 'model' | 'import';
  updatedAt: number;
}

/** 记忆列表项；字段与 lib/memory/types.ts 的 MemoryRecord 对齐，不含去重键与来源会话。 */
export interface MemoryView {
  id: string;
  content: string;
  kind: MemoryKind;
  scope: MemoryScope;
  pinned: boolean;
  enabled: boolean;
  origin: MemoryOrigin;
  createdAt: number;
  updatedAt: number;
  lastUsedAt: number | null;
  useCount: number;
  auto?: MemoryAutoInfo;
  disabledReason?: string;
}

export type UiToBg =
  | { type: 'hello' }
  | {
      type: 'send';
      text: string;
      skills?: SkillRef[];
      images?: ImageAttachment[];
      files?: FileAttachment[];
      elements?: ElementAttachment[];
    }
  | { type: 'capture_screenshot'; requestId: string }
  | { type: 'pick_element'; requestId: string }
  | { type: 'control_pick_element'; action: ElementPickControl }
  | { type: 'recover_run'; id: string; action: 'resume' | 'release' }
  | { type: 'abort' }
  | { type: 'compact_context' }
  | { type: 'new_thread' }
  | { type: 'save_config'; config: ProviderConfig }
  | {
      type: 'list_models';
      requestId: string;
      baseUrl: string;
      apiKey: string;
      headers?: ProviderHeader[];
    }
  | { type: 'list_sessions' }
  | { type: 'open_session'; id: string }
  /** 从当前会话的某条消息分叉；include 表示是否保留这一条。 */
  | { type: 'fork_session'; atItemId: string; include: boolean }
  | { type: 'rename_session'; id: string; title: string }
  | { type: 'delete_session'; id: string }
  | { type: 'list_grants' }
  | { type: 'revoke_grant'; origin: string; toolName: string }
  | { type: 'list_vfs'; sessionId: string | null; withOthers?: boolean }
  | { type: 'list_skills' }
  | { type: 'read_skill'; name: string }
  | {
      type: 'save_skill';
      name: string;
      title: string;
      description: string;
      body: string;
      /** 流程 id（例如 delivery）。省略时保留已有绑定，空字符串解除绑定。 */
      flow?: string;
      /** 覆盖已有同名技能时才传 true；不传时同名会被拒绝。 */
      overwrite?: boolean;
    }
  | { type: 'toggle_skill'; name: string; enabled: boolean }
  | { type: 'delete_skill'; name: string }
  | { type: 'list_memories' }
  | { type: 'list_flows' }
  | { type: 'read_flow'; id: string }
  | { type: 'delete_flow'; id: string }
  | { type: 'list_profiles' }
  | { type: 'read_profile'; name: string }
  | { type: 'delete_profile'; name: string }
  | {
      type: 'save_memory';
      /** 传入表示编辑已有记忆；不传表示新建。 */
      id?: string;
      content: string;
      kind?: MemoryKind;
      scope?: string;
      pinned?: boolean;
    }
  | { type: 'delete_memory'; id: string }
  | { type: 'toggle_memory'; id: string; pinned?: boolean; enabled?: boolean }
  | { type: 'clear_memories' }
  | { type: 'organize_memories' }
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
      /** 上传卡片带回的文件（base64），只走内存与 Port，后台落进会话文件。 */
      files?: FileAttachment[];
    }
  | { type: 'backup_create_local'; requestId: string; options: BackupOptions }
  | {
      type: 'backup_restore_begin';
      requestId: string;
      totalBytes: number;
      categories: BackupCategory[];
      strategy: RestoreStrategy;
      password?: string;
    }
  | { type: 'backup_restore_chunk'; requestId: string; base64: string }
  | { type: 'backup_restore_commit'; requestId: string }
  | { type: 'webdav_get_config'; requestId: string }
  | { type: 'webdav_test'; requestId: string; config: WebDavConfig }
  | { type: 'webdav_save'; requestId: string; config: WebDavConfig }
  | { type: 'webdav_remove'; requestId: string }
  | { type: 'webdav_list'; requestId: string }
  | { type: 'webdav_backup'; requestId: string; options: BackupOptions }
  | { type: 'webdav_preview'; requestId: string; name: string }
  | {
      type: 'webdav_restore';
      requestId: string;
      name: string;
      categories: BackupCategory[];
      strategy: RestoreStrategy;
      password?: string;
    }
  | { type: 'webdav_delete'; requestId: string; name: string };

export type BgToUi =
  | ({ type: 'ready'; workerStartedAt?: number } & SessionSnapshot)
  | { type: 'config'; config: ProviderConfig | null }
  | {
      type: 'user_message';
      id: string;
      text: string;
      skills?: SkillRef[];
      attachments?: ImageAttachment[];
      elements?: ElementAttachment[];
      files?: UserFileRef[];
    }
  | {
      type: 'screenshot_captured';
      requestId: string;
      result: CaptureResult;
    }
  | {
      type: 'element_picked';
      requestId: string;
      result: ElementPickResult;
    }
  | { type: 'assistant_start'; id: string }
  | { type: 'assistant_delta'; id: string; text: string }
  | { type: 'assistant_summary'; id: string; reasoningSummary: string }
  | { type: 'assistant_end'; id: string; text: string; error?: string; reasoningSummary?: string }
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
  | { type: 'context'; snapshot: ContextSnapshot | null }
  | { type: 'recovery'; recovery: RunCheckpoint | null }
  | { type: 'tasks'; tasks: TaskItem[] }
  /** 当前会话的流程快照更新（开始 / 提交 / 确认 / 终止 / reopen）。 */
  | { type: 'flow'; flow: FlowRun | null }
  /** 全部流程记录摘要，按更新时间倒序（「流程记录」回访列表）。 */
  | { type: 'flows'; flows: FlowSummary[] }
  /** 某条流程记录的完整内容（阶段产出与事件时间线）。 */
  | { type: 'flow_detail'; flow: FlowRun | null }
  | { type: 'flow_error'; message: string }
  | { type: 'profiles'; profiles: ProfileMeta[] }
  | { type: 'profile_text'; profile: ProfileRecord | null }
  | { type: 'profile_error'; message: string }
  | { type: 'context_checkpoint'; item: ContextDividerItem }
  | { type: 'run_end'; userId: string; info: RunStopInfo }
  /** 运行中的轻量进度：模型请求次数、token 用量与可选的迭代上限（关闭时为 null）。 */
  | ({ type: 'run_progress' } & RunProgress)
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
      recovery?: RunCheckpoint | null;
      flow?: FlowRun | null;
    }
  /** 首条任务才创建会话 ID；创建后立即同步，否则 UI 会用 null 去查文件。 */
  | { type: 'session_id'; sessionId: string | null }
  /** 会话文件发生变化（写入 / 删除 / 抓取落盘），UI 据此刷新列表与角标。 */
  | { type: 'vfs_changed'; sessionId: string | null }
  | { type: 'sessions'; sessions: SessionSummary[] }
  | {
      type: 'vfs_files';
      sessionId: string | null;
      files: VfsFileView[];
      /** 已删除的路径：正文里提到时渲染成灰字。 */
      deleted?: string[];
      others?: VfsSessionView[];
    }
  | { type: 'vfs_preview'; sessionId: string; path: string; text: string; truncated: boolean }
  | { type: 'vfs_preview_error'; sessionId: string; path: string; message: string }
  /** 导出用的整份文本（预览只给前 2000 字，导出要全文）；转换在侧边栏完成。 */
  | { type: 'vfs_text'; sessionId: string; path: string; text: string }
  | { type: 'vfs_text_error'; sessionId: string; path: string; message: string }
  | { type: 'vfs_download'; name: string; mime: string; base64: string }
  | { type: 'vfs_download_error'; message: string }
  | { type: 'vfs_deleted'; sessionId: string; path: string; ok: boolean; message?: string }
  /** 技能列表；写入、删除、启停后都会重发一份。 */
  | { type: 'skills'; skills: SkillView[] }
  /** 技能库被写入（模型用 skill 工具、界面保存或以后的其他入口），UI 据此重拉列表。 */
  | { type: 'skills_changed' }
  | { type: 'skill_text'; skill: SkillView & { body: string } }
  | { type: 'skill_saved'; name: string; created: boolean }
  | {
      type: 'skill_error';
      action: 'list' | 'read' | 'save' | 'toggle' | 'delete';
      message: string;
    }
  | { type: 'memories'; memories: MemoryView[] }
  /** 记忆库被写入（模型用 memory 工具、界面保存等），UI 据此重拉列表。 */
  | { type: 'memories_changed' }
  | { type: 'memory_saved'; id: string; created: boolean }
  | { type: 'memory_logs'; logs: MemoryLogEntry[] }
  | { type: 'memory_organize_result'; message: string; log: MemoryLogEntry | null }
  | {
      type: 'memory_error';
      action: 'list' | 'save' | 'delete' | 'toggle' | 'clear' | 'organize';
      message: string;
    }
  | { type: 'grants'; grants: GrantKey[] }
  | { type: 'ui_settings'; settings: UiSettings }
  | { type: 'local_data_cleared' }
  | { type: 'models'; requestId: string; models: string[] }
  | { type: 'models_error'; requestId: string; message: string }
  | { type: 'backup_export_start'; requestId: string; name: string; totalBytes: number }
  | { type: 'backup_export_chunk'; requestId: string; base64: string }
  | { type: 'backup_export_done'; requestId: string }
  | { type: 'backup_restore_result'; requestId: string; result: BackupRestoreResult }
  | { type: 'backup_error'; requestId: string; code?: string; message: string }
  | { type: 'webdav_config'; requestId: string; config: WebDavConfig | null }
  | { type: 'webdav_test_result'; requestId: string; ok: boolean; code?: string; message?: string }
  | { type: 'webdav_saved'; requestId: string; config: WebDavConfig }
  | { type: 'webdav_removed'; requestId: string }
  | { type: 'webdav_snapshots'; requestId: string; snapshots: WebDavSnapshot[] }
  | {
      type: 'webdav_backup_result';
      requestId: string;
      snapshotName: string;
      bytes: number;
      removed: number;
      cleanupFailed: number;
    }
  | { type: 'webdav_manifest'; requestId: string; manifest: BackupManifest }
  | { type: 'webdav_deleted'; requestId: string }
  | { type: 'error'; message: string };

export const PORT_NAME = 'pagehand.sidepanel';
