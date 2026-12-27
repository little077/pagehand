import { Agent, type AgentEvent, type AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, ImageContent, TextContent } from '@earendil-works/pi-ai';
import { resolveContextWindow } from '@/lib/config/model-capabilities';
import { DEFAULT_MAX_ITERATIONS } from '@/lib/config/ui-settings';
import { archiveChunks } from '@/lib/context/archive';
import { artifactStore } from '@/lib/context/artifact-store';
import { estimateToolTokens, type ToolTokenEstimate } from '@/lib/context/estimate';
import type { ContextCheckpoint, ContextSnapshot } from '@/lib/context/types';
import { debugModeEnabled } from '@/lib/debug/mode';
import {
  addContextEvent,
  addRunUsage,
  beginLlmCall,
  beginRun,
  beginStep,
  createDebugTrace,
  finishLlmCall,
  finishRun,
  finishStep,
  isDebugTrace,
  markLlmFirstToken,
  markLlmStalled,
  recordAssistantOutput,
} from '@/lib/debug/trace';
import { renderFlowForPrompt } from '@/lib/flow/engine';
import { bindFlowChangeListener } from '@/lib/flow/publisher';
import { deleteFlowsForSession, restoreFlowForSession } from '@/lib/flow/store';
import { FLOW_EVENT_LABEL, type FlowEvent, type FlowRun } from '@/lib/flow/types';
import type {
  BgToUi,
  ChatItem,
  ContextDividerItem,
  DebugTrace,
  DebugTraceRun,
  ElementAttachment,
  FileAttachment,
  ImageAttachment,
  InteractionItem,
  ProviderConfig,
  RunProgress,
  SessionSnapshot,
  SkillRef,
  TaskItem,
  TraceEntry,
  TraceKind,
  UserFileRef,
} from '@/lib/ipc/protocol';
import type { MemoryRunDigest } from '@/lib/memory/auto';
import {
  type AutoOrganizeResult,
  runMemoryAutoExtract,
  runMemoryOrganize,
} from '@/lib/memory/auto-run';
import {
  currentMemorySection,
  ensureMemoryCatalog,
  memoryCatalogStale,
} from '@/lib/memory/catalog';
import { MEMORY_EXTRACT_MIN_CALLS } from '@/lib/memory/types';
import { getPdfInfo } from '@/lib/page/offscreen';
import { forkTitleOf, planFork, trimMessages } from '@/lib/sessions/fork';
import {
  createSessionTitle,
  renameTitle,
  resumeSequence,
  type SessionRecord,
  type SessionTitle,
} from '@/lib/sessions/record';
import { repairRecord, repairToolResults } from '@/lib/sessions/repair';
import {
  listSessions,
  loadCurrentSessionId,
  readSession,
  removeSession,
  saveCurrentSessionId,
  writeSession,
} from '@/lib/sessions/store';
import { currentSkillSection, ensureSkillCatalog, skillCatalogStale } from '@/lib/skills/catalog';
import { renderSkillRef } from '@/lib/skills/prompt';
import { ALLOWED_TOOL_NAMES, availableTools, isReadOnlyTool } from '@/lib/tools';
import { bindInteractionBridge } from '@/lib/tools/bridge';
import { setImageSupport, setReadScope } from '@/lib/tools/runtime';
import {
  getTasks,
  hasOpenTasks,
  normalizeTasks,
  renderTasksForPrompt,
  setTasks,
} from '@/lib/tools/task-board';
import { extractToolImages } from '@/lib/tools/tool-images';
import { joinPath, sanitizeFilename } from '@/lib/vfs/paths';
import { copySessionFiles, putBinaryFile, putTextFile, removeSessionFiles } from '@/lib/vfs/store';
import { ContextRunner } from './context-runner';
import { InteractionBridge, type InteractionRequest, type InteractionStatus } from './interactions';
import { RuntimeKeepAlive } from './keepalive';
import { LLM_IDLE_TIMEOUT_MS, type LlmWatchVerdict, watchLlmCall } from './llm-watchdog';
import { LoopDetector } from './loop-detector';
import { toPiModel } from './model';
import { streamModel } from './model-stream';
import { evaluateToolGate, TOOL_GATES } from './permission-gate';
import { toolActivity, toolOutcome } from './progress';
import { ProgressMonitor } from './progress-monitor';
import { buildSystemPrompt } from './prompt';
import { publicReasoningSummary } from './reasoning-summary';
import { planRecovery } from './recovery-planner';
import { RepeatGuard } from './repeat-guard';
import { assessRun } from './run-outcome';
import {
  canReview,
  checkpointOf,
  continuation,
  type ExternalWrite,
  isBrowserWrite,
  type RunCheckpoint,
  writeKeys,
} from './run-recovery';
import {
  iterationWrapUpStart,
  type RunStopInfo,
  type StopReason,
  shouldStopForIterationLimit,
} from './run-stop';
import { describeSelectedElements, MAX_SELECTED_ELEMENTS } from './selected-elements';
import { checklistIssue, planChecklist } from './task-plan';
import { TaskProgress } from './task-progress';
import { clearToolTargets, releaseToolTarget } from './tool-targets';
import {
  hasSideEffect,
  ITERATION_FINAL_PROMPT,
  ITERATION_WRAP_UP_PROMPT,
  shouldNudgeTruncated,
  shouldNudgeTurn,
  TRUNCATION_NUDGE_PROMPT,
  TURN_NUDGE_PROMPT,
} from './turn-guard';

const MAX_TRACE = 100;
const ITERATION_WRAP_UP_TOOLS = new Set([
  'create_dir',
  'edit_file',
  'list_files',
  'read_artifact',
  'read_file',
  'todo',
  'write_file',
  'job_report',
]);

const INTERACTION_STATUS_LABEL: Record<InteractionStatus, string> = {
  answered: '已收到回答',
  denied: '已被拒绝',
  dismissed: '未回应',
  cancelled: '已取消',
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function assistantText(message: AssistantMessage): string {
  return message.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

function firstContentText(result: unknown): string {
  const content = (result as { content?: unknown } | null)?.content;
  if (!Array.isArray(content)) return '';
  for (const block of content) {
    if (block && typeof block === 'object' && 'type' in block) {
      const typed = block as { type: unknown; text?: unknown };
      if (typed.type === 'text' && typeof typed.text === 'string') return typed.text;
    }
  }
  return '';
}

export class AgentSession {
  config: ProviderConfig | null = null;
  items: ChatItem[] = [];
  trace: TraceEntry[] = [];
  debugTrace: DebugTrace | null = null;
  busy = false;

  private agent: Agent | null = null;
  private seq = 0;
  private streamingId: string | null = null;
  private sessionId: string | null = null;
  private sessionCreatedAt = 0;
  private title: SessionTitle = createSessionTitle();
  /** 会话级任务清单；跟着会话落盘，压缩也不会动它。 */
  private tasks: TaskItem[] = [];
  private taskProgress: TaskProgress | null = null;
  /** 当前会话最近一条强制流程（优先进行中）；流程记录本体在 IndexedDB 的 flows 仓库。 */
  private flow: FlowRun | null = null;
  /** 从 IndexedDB 恢复、但还没回填给 Agent 的上下文。 */
  private restoredMessages: unknown[] | null = null;
  /** 落盘串行执行，避免一次长任务里并发写同一条记录。 */
  private writeChain: Promise<void> = Promise.resolve();
  /** 新会话首次落盘成功后才更新恢复指针。 */
  private pendingCurrentId: string | null = null;
  /** 正在跑的那一轮，用于发新消息时先把它收尾。 */
  private running: Promise<void> | null = null;
  /** 本次 Service Worker 生命周期里是否已经读过磁盘，重连时不能再读一次盖掉内存。 */
  private restorePromise: Promise<void> | null = null;
  private activeRun: RunCheckpoint | null = null;
  private recovery: RunCheckpoint | null = null;
  private readonly issuedWrites = new Set<string>();
  private pendingWriteId: string | null = null;
  private releasing = false;
  private readonly keepAlive = new RuntimeKeepAlive();
  private readonly emit: (message: BgToUi) => void;
  private readonly bridge: InteractionBridge;
  private currentDebugRun: DebugTraceRun | null = null;
  /** 本轮起始时间与等用户回答的累计时间；只用于运行块显示耗时。 */
  private runStartedAt = 0;
  private runPausedAt: number | null = null;
  private runPausedMs = 0;
  /** 本轮结束原因与用量；没有上限，只做展示和诊断。 */
  private runStopReason: StopReason | null = null;
  private runAborted = false;
  private runFailed = false;
  private runUsage = { calls: 0, tokens: 0, cacheRead: 0 };
  /** 本轮是由哪条用户消息发起的，结束时把结果写回它。 */
  private runUserId: string | null = null;
  private progress: RunProgress | null = null;
  private lastTextElapsedMs: number | undefined;
  /** 上下文压缩检查点；随会话落盘。 */
  private checkpoints: ContextCheckpoint[] = [];
  /** 每次请求前重建上下文、到水位时压缩。 */
  private contextRunner: ContextRunner | null = null;
  /** 工具 schema 的体积，建 Agent 时算一次；请求里每次都要带，属于固定成本。 */
  private toolEstimate: ToolTokenEstimate | null = null;
  private contextSnapshot: ContextSnapshot | null = null;
  /** 每轮单独记录结果、循环和重复调用。 */
  private progressMonitor = new ProgressMonitor();
  private loops = new LoopDetector();
  private repeatGuard: RepeatGuard | null = null;
  /** 单次模型调用的看门狗状态；只在一次调用期间存在。 */
  private llmWatch: {
    timedOut: boolean;
    event: ReturnType<typeof beginLlmCall> | null;
    timer: ReturnType<typeof watchLlmCall>;
  } | null = null;
  /** 收尾守卫每轮最多提醒一次。 */
  private turnNudged = false;
  /** 只统计真正进入执行阶段的操作，不能依赖可选的调试记录。 */
  private sideEffectCalls = 0;
  /** 上一条模型响应的结束原因；用来识别「输出被截断」。 */
  private lastFinishReason: string | null = null;
  /** 用户点过停止：即使模型刚好结束，也不要再自动催它继续。 */
  private abortRequested = false;
  /** 跨会话记忆总开关（来自界面设置）。 */
  private memoryEnabled = true;
  /** 当前 Agent 是按哪个记忆开关建的；开关变化时需要重建 Agent 换系统提示与工具表。 */
  private agentMemoryEnabled: boolean | null = null;
  /** 跨会话记忆自动提炼开关（来自界面设置，默认关闭）。 */
  private memoryAutoExtract = false;
  /** 单轮模型请求上限（来自界面设置，默认开启、150 次）。 */
  private iterationLimitEnabled = true;
  private maxIterations = DEFAULT_MAX_ITERATIONS;
  private iterationWrapUpActive = false;
  private iterationFinalPrompted = false;
  /** 正在后台跑的自动提炼 / 整理任务数；期间保持 Service Worker 存活。 */
  private autoMemoryTasks = 0;

  constructor(emit: (message: BgToUi) => void) {
    this.emit = emit;
    setReadScope(null);
    this.debugTrace = debugModeEnabled() ? createDebugTrace() : null;
    this.bridge = new InteractionBridge({
      beforeSubmit: (id, target) => this.reserveWrite(id, 'interact', [target]),
      open: (request) => this.openInteraction(request),
      settle: (id, status, values) => this.settleInteraction(id, status, values),
    });
    bindInteractionBridge(this.bridge);
    bindFlowChangeListener((run, event) => this.handleFlowChange(run, event));
  }

  snapshot(): SessionSnapshot {
    return {
      config: this.config,
      items: this.items,
      trace: this.trace,
      debugTrace: this.debugTrace,
      busy: this.busy,
      progress: this.progress,
      sessionId: this.sessionId,
      title: this.title,
      context: this.contextSnapshot,
      tasks: this.tasks,
      recovery: this.recovery,
      flow: this.flow,
    };
  }

  applyConfig(config: ProviderConfig): void {
    const changed = JSON.stringify(this.config) !== JSON.stringify(config);
    this.config = config;
    setImageSupport(config.supportsImages === true);
    if (changed) {
      this.agent = null;
    }
    this.emit({ type: 'config', config });
  }

  /** 界面设置里的记忆总开关；关闭后下一轮重建 Agent，提示词与工具表都不再含记忆。 */
  setMemoryEnabled(enabled: boolean): void {
    this.memoryEnabled = enabled;
  }

  /** 自动提炼开关：只影响任务结束后的后台提炼，不改变当前系统提示或工具表。 */
  setMemoryAutoExtract(enabled: boolean): void {
    this.memoryAutoExtract = enabled;
  }

  /** 单轮迭代上限：默认开启、150 次模型请求；关闭后退回无迭代上限。 */
  setRunLimits(options: { enabled: boolean; maxIterations: number }): void {
    this.iterationLimitEnabled = options.enabled;
    this.maxIterations = options.maxIterations;
  }

  /** Service Worker 重启后接着上次的会话看；记录已被删除时只清掉指针。 */
  async restore(): Promise<void> {
    // 侧边栏重连时后台可能还在跑：内存比磁盘新，读回来会把这一轮 abort 掉。
    this.restorePromise ??= this.loadCurrent();
    return this.restorePromise;
  }
  private async loadCurrent(): Promise<void> {
    const id = await loadCurrentSessionId();
    if (!id) return;
    const record = await readSession(id);
    if (!record) {
      await saveCurrentSessionId(null);
      return;
    }
    await this.applyRecord(record);
  }

  async openSession(id: string): Promise<void> {
    // 卡片挂着时可以切：那一轮会被作废，卡片按「已取消」收尾。
    if (this.bridge.pendingCount > 0) {
      await this.stopRunningTurn('dismissed');
    } else if (this.busy) {
      this.emit({ type: 'error', message: '上一轮还在处理，先点停止再切换会话。' });
      return;
    }
    const record = await readSession(id);
    if (!record) {
      this.emit({ type: 'error', message: '这个会话已经不在了，可能刚被删除。' });
      return;
    }
    await this.applyRecord(record);
    await saveCurrentSessionId(id);
    this.emitSessionSwitched();
  }

  /**
   * 从当前会话的某个位置分叉：复制到该条为止的对话 + 交付文件，然后切到新分支。
   * `include=false` 表示「从这一条之前重来」（用户消息上用它）。
   */
  async forkSession(atItemId: string, include: boolean): Promise<void> {
    if (!this.sessionId) {
      this.emit({ type: 'error', message: '还没有可以分叉的会话。' });
      return;
    }
    if (this.busy || this.bridge.pendingCount > 0) {
      this.emit({ type: 'error', message: '这一轮还在处理，等它停下来再分叉。' });
      return;
    }

    const source = await readSession(this.sessionId);
    if (!source) {
      this.emit({ type: 'error', message: '这个会话已经不在了，可能刚被删除。' });
      return;
    }

    const plan = planFork(source, atItemId, include);
    if (!plan || plan.items.length === 0) {
      this.emit({ type: 'error', message: '这个位置之前没有可复制的对话。' });
      return;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const checkpoint = checkpointOf(source.activeRun, plan.items);
    const record: SessionRecord = {
      ...(checkpoint?.write ? { activeRun: { ...checkpoint, id: crypto.randomUUID() } } : {}),
      id,
      createdAt: now,
      updatedAt: now,
      title: forkTitleOf(source.title),
      model: source.model,
      items: structuredClone(plan.items),
      messages: structuredClone(trimMessages(source.messages, plan.keptUserCount)),
    };

    try {
      await writeSession(record);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.emit({ type: 'error', message: `分叉失败：${detail}` });
      return;
    }

    // 文件跟着分支走。复制失败不该把已经写好的对话丢掉，只记一条运行记录。
    try {
      const copied = await copySessionFiles(this.sessionId, id);
      if (copied > 0) this.pushTrace('run', '分叉会话', `复制 ${copied} 个文件`);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.pushTrace('run', '分叉会话', `文件复制失败：${detail}`);
    }

    await this.openSession(id);
    // 会话列表由后台维护：不刷新的话新分支要等下次打开抽屉才出现。
    await this.emitSessions();
  }

  /**
   * 新会话不落盘：等第一条用户消息到了再创建记录，避免列表里堆一串空会话。
   */
  async newSession(): Promise<void> {
    // 先把当前那一轮停干净再清空状态：abort 之后 agent 还会补发
    // tool_end / message_end / agent_end，提前清空会把它们写进新会话。
    await this.stopRunningTurn('cancelled');
    clearToolTargets();
    this.agent = null;
    this.sessionId = null;
    this.activeRun = null;
    this.recovery = null;
    setReadScope(null);
    this.sessionCreatedAt = 0;
    this.title = createSessionTitle();
    this.items = [];
    this.trace = [];
    this.checkpoints = [];
    this.contextRunner = null;
    this.contextSnapshot = null;
    this.repeatGuard = null;
    this.resetDebugTrace();
    this.runUserId = null;
    this.seq = 0;
    this.streamingId = null;
    this.restoredMessages = null;
    this.tasks = [];
    setTasks([]);
    this.flow = null;
    this.syncKeepAlive();
    await saveCurrentSessionId(null);
    this.emitSessionSwitched();
  }

  async renameSession(id: string, value: string): Promise<void> {
    // 改名也排进持久化队列，防止旧记录覆盖刚写入的提交意图。
    if (id === this.sessionId) this.title = renameTitle(this.title, value);
    const rename = this.writeChain.then(async () => {
      const record = await readSession(id);
      if (!record) return;
      record.title = renameTitle(record.title, value);
      await writeSession(record);
    });
    this.writeChain = rename.catch(() => {});
    await rename;
    await this.emitSessions();
  }

  async deleteSession(id: string): Promise<void> {
    await removeSession(id);
    // 会话删了，它名下的文件与流程记录也一起清掉；否则会在抽屉/流程记录里留下没有归属的产物。
    await removeSessionFiles(id);
    await deleteFlowsForSession(id);
    if (id === this.sessionId) {
      this.flow = null;
      await this.newSession();
    }
    await this.emitSessions();
  }

  /** 只接受当前侧栏检查点。恢复和解除保护都必须由用户发起。 */
  async recover(id: string, action: 'resume' | 'release'): Promise<void> {
    const checkpoint = this.recovery;
    if (!checkpoint || id !== checkpoint.id || this.busy || this.releasing) return;
    if (action === 'resume') {
      await this.send(continuation(checkpoint, this.items), [], [], [], [], checkpoint);
      return;
    }
    if (action !== 'release') return;
    this.releasing = true;
    try {
      if (!(await this.schedulePersist(true))) {
        this.emit({ type: 'error', message: '未能保存核对结果，仍保留恢复提示。' });
        return;
      }
      if (this.recovery === checkpoint) {
        this.recovery = null;
        this.emit({ type: 'recovery', recovery: null });
      }
    } finally {
      this.releasing = false;
    }
  }

  /** 授权之后、产生外部影响之前。保存失败时禁止带病执行。 */
  private async reserveWrite(
    id: string,
    tool: ExternalWrite,
    keys: string[],
  ): Promise<string | null> {
    const run = this.activeRun;
    if (!run || this.abortRequested || this.runStopReason) return '本轮已停止。';
    if (
      new Set(keys).size !== keys.length ||
      keys.some((key) => this.issuedWrites.has(key)) ||
      this.pendingWriteId ||
      run.write?.state === 'unknown'
    ) {
      const reason = '已拦截可能重复的外部操作。请先核对原操作的结果。';
      this.runStopReason = 'error';
      this.emit({ type: 'error', message: reason });
      return reason;
    }
    const previous = run.write;
    run.write = { tool, state: 'pending' };
    this.pendingWriteId = id;
    if (!(await this.schedulePersist())) {
      this.pendingWriteId = null;
      run.write = previous;
      this.runStopReason = 'error';
      const reason = '无法保存操作检查点，已阻止执行。请检查本地存储。';
      this.emit({ type: 'error', message: reason });
      return reason;
    }
    for (const key of keys) this.issuedWrites.add(key);
    if (this.abortRequested || run !== this.activeRun) return '操作已取消。';
    return null;
  }

  async send(
    input: string,
    images: ImageAttachment[] = [],
    files: FileAttachment[] = [],
    skills: SkillRef[] = [],
    elements: ElementAttachment[] = [],
    resume?: RunCheckpoint,
  ): Promise<void> {
    if (this.releasing) return;
    const text = input.trim();
    const selectedElements = elements.slice(0, MAX_SELECTED_ELEMENTS);
    if (
      !text &&
      skills.length === 0 &&
      images.length === 0 &&
      files.length === 0 &&
      selectedElements.length === 0
    )
      return;

    // 卡片还挂着就发新消息 = 用户选择跳过回答：卡片作废，那一轮先收尾。
    if (this.bridge.pendingCount > 0) await this.stopRunningTurn('dismissed');

    if (this.busy) {
      this.emit({ type: 'error', message: '上一轮还在处理，请稍候或先点停止。' });
      return;
    }
    if (!this.config) {
      this.emit({ type: 'error', message: '还没有配置模型。请打开设置，填入 API Key 和模型。' });
      return;
    }
    if (images.length > 0 && this.config.supportsImages !== true) {
      this.emit({
        type: 'error',
        message:
          '当前模型没有开启图片输入，截图不会发送。请在设置里切换为支持图片的模型，或移除截图后再发送。',
      });
      return;
    }

    // 在附件或长文本的第一次异步写入之前占住本轮。新建会话也要等准备阶段退出。
    this.abortRequested = false;
    this.setBusy(true);
    const turn = this.prepareTurn(text, images, files, skills, selectedElements, resume);
    this.running = turn;
    try {
      await turn;
    } finally {
      if (this.running === turn) {
        this.running = null;
        if (this.busy) this.setBusy(false);
      }
    }
  }

  private async prepareTurn(
    text: string,
    images: ImageAttachment[],
    files: FileAttachment[],
    skills: SkillRef[],
    selectedElements: ElementAttachment[],
    resume?: RunCheckpoint,
  ): Promise<void> {
    const titleSeed =
      text ||
      (skills.length > 0
        ? `使用技能：${skills.map((skill) => skill.title).join('、')}`
        : images.length > 0
          ? `${images.length} 张截图`
          : selectedElements.length > 0
            ? `选中 ${selectedElements.length} 个元素`
            : `${files.length} 个文件`);
    if (!this.sessionId) {
      const sessionId = crypto.randomUUID();
      this.sessionId = sessionId;
      this.pendingCurrentId = sessionId;
      setReadScope(sessionId);
      this.sessionCreatedAt = Date.now();
      this.title = createSessionTitle(titleSeed);
      // UI 拿不到这个 ID 就会用 null 去查会话文件，抽屉和角标永远是空的。
      this.emit({ type: 'session_id', sessionId });
    } else if (!this.title.fromPrompt) {
      this.title = { ...this.title, fromPrompt: createSessionTitle(titleSeed).fromPrompt };
    }

    // 附件在“这一轮”开始前就落进会话文件：模型只拿路径，不拿字节。
    const storedFiles = files.length > 0 ? await this.storeUserFiles(files) : [];
    if (this.abortRequested) return;
    if (files.length > 0 && storedFiles.length === 0) {
      this.emit({ type: 'error', message: '附件保存失败，请重新拖入文件再试一次。' });
      return;
    }

    this.startRun();
    const userId = `u-${++this.seq}`;
    this.issuedWrites.clear();
    this.pendingWriteId = null;
    this.runUsage.calls = resume?.calls ?? 0;
    this.activeRun = {
      id: crypto.randomUUID(),
      userId: resume?.userId ?? userId,
      ...(resume?.planned ? { planned: true } : {}),
      calls: this.runUsage.calls,
      ...(this.recovery?.write
        ? { write: { ...this.recovery.write, state: 'unknown' as const } }
        : {}),
    };
    this.recovery = null;
    this.emit({ type: 'recovery', recovery: null });
    const history = this.agent?.state.messages ?? this.restoredMessages ?? [];
    this.items.push({
      kind: 'user',
      id: userId,
      text,
      promptIndex: history.filter(
        (message) => (message as { role?: string } | null)?.role === 'user',
      ).length,
      ...(skills.length > 0 ? { skills } : {}),
      ...(images.length > 0 ? { attachments: images } : {}),
      ...(selectedElements.length > 0 ? { elements: selectedElements } : {}),
      ...(storedFiles.length > 0 ? { files: storedFiles } : {}),
    });
    this.emit({
      type: 'user_message',
      id: userId,
      text,
      ...(skills.length > 0 ? { skills } : {}),
      ...(images.length > 0 ? { attachments: images } : {}),
      ...(selectedElements.length > 0 ? { elements: selectedElements } : {}),
      ...(storedFiles.length > 0 ? { files: storedFiles } : {}),
    });
    // trace 和运行标题都带上技能，评测时能一眼看出这一轮用了哪条技能。
    const taskLabel =
      [skills.map((skill) => `技能：${skill.title}`).join(' '), text].filter(Boolean).join(' · ') ||
      titleSeed;
    this.pushTrace('run', '收到任务', taskLabel.slice(0, 160));
    this.beginDebugRun(taskLabel);

    // 用户消息不摘要；超长粘贴只外置，模型看预览 + 句柄。
    // 这样既不丢原文，也不会让一条粘贴把整轮窗口吃掉。
    const longUserMessage = text.length > 8_000 && this.sessionId;
    const userArtifact = longUserMessage
      ? await artifactStore
          .put({
            sessionId: this.sessionId as string,
            kind: 'user_attachment',
            tool: 'user_message',
            text,
          })
          .catch(() => null)
      : null;
    const basePrompt = userArtifact
      ? [
          `【用户消息已外置】原始长度 ${text.length} 字，原文句柄：${artifactStore.uri(
            this.sessionId as string,
            'user_message',
            userArtifact.id,
          )}`,
          '下面是开头预览；需要原话或精确数字时调用 read_artifact。',
          text.slice(0, 4_000),
        ].join('\n')
      : text;
    // 技能引用单独存，发给模型时还原成固定句式；块在气泡里是块，模型看到的是这句话。
    const skillPrefix = skills.map((skill) => renderSkillRef(skill)).join('');
    const promptParts = [skillPrefix ? `${skillPrefix}${basePrompt}` : basePrompt];
    if (images.length > 0) {
      promptParts.push(`[用户附上了 ${images.length} 张截图，请结合图片回答。]`);
    }
    const elementsBlock = describeSelectedElements(selectedElements);
    if (elementsBlock) promptParts.push(elementsBlock);
    if (storedFiles.length > 0) promptParts.push(this.describeUserFiles(storedFiles));
    if (!resume && !this.activeRun.write && !this.flow && !hasOpenTasks(this.tasks)) {
      const planned = planChecklist(text);
      if (planned.length) {
        this.activeRun.planned = true;
        setTasks(planned);
        this.syncTasksIfChanged('todo');
      }
    }
    this.taskProgress = await TaskProgress.start(this.sessionId, this.items, this.activeRun.userId);
    if (this.taskProgress) promptParts.push(this.taskProgress.prompt(!!this.activeRun.write));
    const taskHint = renderTasksForPrompt(this.tasks);
    if (taskHint) promptParts.push(taskHint);
    if (this.activeRun.planned && !this.activeRun.write)
      promptParts.push('用户指定了顺序。用 todo 保留清单原文和顺序，仅按实际进展更新状态。');
    const flowHint = this.flow ? renderFlowForPrompt(this.flow) : '';
    if (flowHint) promptParts.push(flowHint);
    if (this.activeRun.write)
      promptParts.push('上一次外部操作待核对。当前会话只能只读核对，不能重试或改写。');
    const promptText = promptParts.filter(Boolean).join('\n\n');
    if (userArtifact) {
      this.pushTrace('run', '用户消息过长，已外置原文', `${text.length} 字`);
    }

    this.runUserId = userId;
    this.turnNudged = false;
    this.reportProgress('正在准备任务');

    await this.runTurn(promptText, images);
  }

  /**
   * 附件落进会话文件：字节只进 IndexedDB，模型和其他工具拿到的是路径。
   * 顺带读一次页数，让它不必为了“这文件多大”先跑一次 info。
   */
  private async storeUserFiles(files: FileAttachment[]): Promise<UserFileRef[]> {
    const sessionId = this.sessionId;
    if (!sessionId) return [];

    const stored: UserFileRef[] = [];
    for (const file of files) {
      if (this.abortRequested) break;
      const safeName = sanitizeFilename(file.name) || 'upload';
      const path = joinPath('files/uploads', safeName);
      try {
        const info = await putBinaryFile({
          sessionId,
          path,
          data: file.data,
          mime: file.mimeType || 'application/pdf',
          source: 'upload',
        });
        if (this.abortRequested) break;
        const pages = await this.pdfPageCount(info.path, file.data);
        stored.push({
          name: file.name || safeName,
          path: info.path,
          mime: info.mime,
          bytes: info.bytes,
          ...(pages ? { pages } : {}),
        });
      } catch (error) {
        this.pushTrace(
          'error',
          `附件「${safeName}」没有存下来`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    if (stored.length > 0) this.emit({ type: 'vfs_changed', sessionId });
    return stored;
  }

  /** 预读页数：失败不影响上传，模型可以自己用 pdf info 确认。 */
  private async pdfPageCount(path: string, data: string): Promise<number | undefined> {
    try {
      const info = await getPdfInfo({ data, key: `vfs:${this.sessionId}:${path}` });
      return info.pageCount;
    } catch {
      return undefined;
    }
  }

  /** 让模型知道文件在哪、有多大、该怎么读；不给读法它就只会整份读进来。 */
  private describeUserFiles(files: UserFileRef[]): string {
    const lines = ['【用户上传的文件】'];
    for (const file of files) {
      const kind = file.mime === 'application/pdf' ? 'PDF' : file.mime;
      const pages = file.pages ? `，共 ${file.pages} 页` : '，页数未读到';
      lines.push(`- ${file.path}（${kind}${pages}）`);
    }
    lines.push(
      '先 pdf({ action: "info", path }) 看目录，再用 page_range 只读需要的页；不要一次要求读完全文。',
    );
    return lines.join('\n');
  }

  /**
   * 压缩前把原文落成会话文件：摘要负责“记得”，归档负责“查得到”。
   * 写盘失败不拦压缩——摘要照样能继续，只是这段原文找不回来。
   */
  private async archiveCovered(text: string): Promise<string[]> {
    const sessionId = this.sessionId;
    if (!sessionId || !text.trim()) return [];

    // 后台重启后不能复用历史归档路径，同一次归档的分片共享一个编号。
    const archiveId = crypto.randomUUID();
    const chunks = archiveChunks(text);
    const refs: string[] = [];
    try {
      for (const [index, chunk] of chunks.entries()) {
        const suffix = chunks.length > 1 ? `-${index + 1}` : '';
        const path = joinPath('cache/archive', `turn-${archiveId}${suffix}.md`);
        const info = await putTextFile({
          sessionId,
          path,
          text: chunk,
          mime: 'text/markdown',
          source: 'tool',
        });
        refs.push(`${info.path}（压缩前原文）`);
      }
    } catch (error) {
      this.pushTrace(
        'error',
        '压缩原文归档失败',
        error instanceof Error ? error.message : String(error),
      );
      return refs;
    }

    if (refs.length > 0) {
      this.emit({ type: 'vfs_changed', sessionId });
      this.pushTrace('run', '已归档压缩前原文', refs.join('、'));
    }
    return refs;
  }

  /** 用户对卡片做决定：仅本次 / 始终允许 / 拒绝，或提交提问的答案。 */
  respondInteraction(input: {
    toolCallId: string;
    status: 'answered' | 'denied';
    always?: boolean;
    values?: Record<string, string>;
    files?: FileAttachment[];
  }): void {
    this.bridge.respond(input.toolCallId, {
      status: input.status,
      always: input.always,
      values: input.values,
      files: input.files,
    });
  }

  /**
   * 系统提示只在建 Agent 时生效，所以技能索引或常驻记忆段变了就必须换一个 Agent。
   * 换之前把对话消息搬过去，用户不会看到上下文被清空。
   */
  private async agentForTurn(): Promise<Agent> {
    const memoryActive = this.memoryEnabled;
    const stale =
      skillCatalogStale() ||
      (memoryActive && memoryCatalogStale()) ||
      this.agentMemoryEnabled !== memoryActive;
    if (this.agent && stale) {
      const messages = this.agent.state.messages.filter((message) => message.role !== 'system');
      this.agent = null;
      this.restoredMessages = messages;
    }
    await ensureSkillCatalog();
    if (memoryActive) await ensureMemoryCatalog();
    return this.ensureAgent();
  }

  private async runTurn(text: string, images: ImageAttachment[] = []): Promise<void> {
    try {
      if (this.abortRequested) return;
      const agent = await this.agentForTurn();
      // 初始化期间还没有可取消的 prompt，用户停止后不再启动它。
      if (this.abortRequested) return;
      if (this.iterationLimitEnabled && this.runUsage.calls >= this.maxIterations) {
        this.runStopReason = 'iteration_limit';
        return;
      }
      if (this.runUsage.calls > 0) this.advanceIterationWrapUp();
      this.contextRunner?.startRun();
      await agent.prompt(
        text,
        images.map((image) => ({
          type: 'image' as const,
          data: image.data,
          mimeType: image.mimeType,
        })),
      );
      // 模型用一句「我先看看」收尾时催一次；只催一次，且只在没动手时。
      const nudge = this.maybeNudgeTurn();
      if (nudge) await agent.prompt(nudge);
    } catch (error) {
      const message = errorMessage(error);
      this.runFailed = true;
      this.emit({ type: 'error', message });
      this.pushTrace('error', '运行失败', message);
    } finally {
      this.endLlmWatch();
      clearToolTargets();
      // 手动停止会让执行器提前退出，续聊前先补齐同批未完成的工具结果。
      if (this.agent && (this.runAborted || this.abortRequested || this.runFailed)) {
        this.agent.state.messages = repairToolResults(this.agent.state.messages) as AgentMessage[];
      }
      const digest = this.buildAutoExtractDigest();
      const outcome =
        this.sessionId &&
        this.runUserId &&
        !this.runStopReason &&
        !this.runFailed &&
        !this.runAborted
          ? assessRun(
              this.items,
              this.activeRun?.userId ?? this.runUserId,
              this.tasks,
              this.activeRun?.planned === true,
              await this.taskProgress?.verify(),
            )
          : undefined;
      this.taskProgress = null;
      const info = this.finishRun(outcome);
      this.finishDebugRun(
        info?.reason === 'error'
          ? 'error'
          : info && info.reason !== 'completed'
            ? 'stopped'
            : 'done',
        info,
      );
      const write = this.activeRun?.write;
      this.recovery =
        write && (write.state !== 'returned' || info?.reason !== 'completed')
          ? this.activeRun
          : null;
      this.activeRun = null;
      this.emit({ type: 'recovery', recovery: this.recovery });
      this.schedulePersist();
      this.setBusy(false);
      await this.writeChain;
      if (info && !this.recovery) this.kickAutoExtract(info, digest);
    }
  }

  /** 后台整理全部记忆（设置页「立即整理」）：模型通读后合并相似、停用矛盾/过时。 */
  async organizeMemories(): Promise<AutoOrganizeResult> {
    if (!this.config) {
      return { ok: false, message: '还没有配置模型，无法整理记忆。', log: null };
    }
    this.autoMemoryTasks += 1;
    this.syncKeepAlive();
    try {
      return await runMemoryOrganize({ config: this.config });
    } catch (error) {
      return {
        ok: false,
        message: `整理失败：${error instanceof Error ? error.message : String(error)}`,
        log: null,
      };
    } finally {
      this.autoMemoryTasks = Math.max(0, this.autoMemoryTasks - 1);
      this.syncKeepAlive();
    }
  }

  /** 把这一轮的用户消息、工具轨迹与最终回答裁成提炼物料。 */
  private buildAutoExtractDigest(): MemoryRunDigest {
    const start =
      this.runUserId === null
        ? -1
        : this.items.findIndex((item) => item.kind === 'user' && item.id === this.runUserId);
    const slice = start >= 0 ? this.items.slice(start) : this.items;
    let userText = '';
    const steps: MemoryRunDigest['steps'] = [];
    let answer = '';
    for (const item of slice) {
      if (item.kind === 'user') {
        if (!userText) userText = item.text;
      } else if (item.kind === 'tool' && item.status !== 'running') {
        steps.push({ tool: item.name, ok: item.status === 'ok', summary: item.summary });
      } else if (item.kind === 'assistant' && item.status === 'done' && item.text.trim()) {
        answer = item.text;
      }
    }
    return { userText, steps, answer, calls: this.runUsage.calls };
  }

  /**
   * 一轮正常完成后，若开了自动提炼：后台再发一次模型请求，从这一轮里提炼记忆并自动写入。
   * 不占本轮迭代额度、不阻塞用户发下一条消息，失败只记 trace 不影响主任务。
   */
  private kickAutoExtract(info: RunStopInfo, digest: MemoryRunDigest): void {
    if (!this.memoryAutoExtract || !this.memoryEnabled) return;
    if (info.reason !== 'completed') return;
    if (info.calls < MEMORY_EXTRACT_MIN_CALLS) return;
    if (!this.config || !this.sessionId) return;
    const config = this.config;
    const sessionId = this.sessionId;
    this.autoMemoryTasks += 1;
    this.syncKeepAlive();
    void (async () => {
      try {
        const { log } = await runMemoryAutoExtract({ config, sessionId, digest });
        if (this.sessionId === sessionId) {
          if (log) this.pushTrace('run', '自动提炼记忆', log.summary);
          this.schedulePersist();
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if (this.sessionId === sessionId) {
          this.pushTrace('error', '自动提炼记忆失败', detail.slice(0, 120));
        }
      } finally {
        this.autoMemoryTasks = Math.max(0, this.autoMemoryTasks - 1);
        this.syncKeepAlive();
      }
    })();
  }

  /**
   * 收尾守卫：本轮一次副作用动作都没有、结论又只是一句进度叙述时，提醒模型继续。
   * 只提醒一次；用户点过停止就不再催。
   */
  private maybeNudgeTurn(): string | null {
    if (
      this.turnNudged ||
      this.abortRequested ||
      this.runStopReason ||
      this.runAborted ||
      this.runFailed
    )
      return null;
    const answer = this.lastAssistantAnswer();
    const { sideEffectCalls } = this;
    const truncated = shouldNudgeTruncated({
      answer,
      sideEffectCalls,
      nudged: false,
      finishReason: this.lastFinishReason,
    });
    if (!truncated && !shouldNudgeTurn({ answer, sideEffectCalls, nudged: false })) return null;
    if (this.stopForIterationLimit('nudge')) return null;

    this.turnNudged = true;
    if (truncated) {
      this.pushTrace('run', '模型输出被截断，已提醒继续', answer.slice(0, 80));
      this.addDebugNote('收尾守卫：模型以 length 结束且正文很短，已自动提醒继续一次');
      return TRUNCATION_NUDGE_PROMPT;
    }
    this.pushTrace('run', '只有进度叙述，已提醒继续', answer.slice(0, 80));
    this.addDebugNote('收尾守卫：本轮没有副作用动作且结论是进度叙述，已自动提醒继续一次');
    return TURN_NUDGE_PROMPT;
  }

  private lastAssistantAnswer(): string {
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      const item = this.items[index];
      if (item?.kind === 'assistant' && item.status === 'done') return item.text;
    }
    return '';
  }

  /** 请求、重试和流式输出共用一次计时，收到响应头时不重置。 */
  private startLlmWatch(): void {
    this.endLlmWatch();
    const now = Date.now();
    this.llmWatch = {
      timedOut: false,
      event: this.currentDebugRun ? beginLlmCall(this.currentDebugRun, now) : null,
      timer: watchLlmCall(now, (verdict, idleMs, elapsedMs) =>
        this.handleLlmDelay(verdict, idleMs, elapsedMs),
      ),
    };
    this.emitDebugTrace();
  }

  /**
   * 任何增量都算「还在动」；但「首 token」只在用户看到第一个字时打点，
   * 否则思考型模型的 TTFT 会被思考阶段污染，没法用来判断响应快慢。
   */
  private touchLlmActivity(
    update: Extract<AgentEvent, { type: 'message_update' }>['assistantMessageEvent'],
  ): void {
    const watch = this.llmWatch;
    if (!watch) return;
    const now = Date.now();
    watch.timer.touch(now);
    if (update.type === 'thinking_delta') this.reportProgress('模型正在分析');
    if (update.type === 'toolcall_start' || update.type === 'toolcall_delta')
      this.reportProgress('正在准备下一步操作');
    if (update.type !== 'text_delta' || !update.delta.trim()) return;
    this.lastTextElapsedMs = this.elapsedRunMs(now);
    if (watch.event) markLlmFirstToken(watch.event, now);
    this.reportProgress('正在生成正文');
  }

  private handleLlmDelay(
    verdict: Exclude<LlmWatchVerdict, 'ok'>,
    idleMs: number,
    elapsedMs: number,
  ): void {
    const watch = this.llmWatch;
    if (!watch) return;
    if (watch.event) markLlmStalled(watch.event);
    const totalSeconds = Math.round(elapsedMs / 1000);
    if (verdict === 'stall') {
      const idleSeconds = Math.round(idleMs / 1000);
      this.pushTrace(
        'run',
        '模型响应较慢',
        `已 ${idleSeconds} 秒没有新输出，本次调用累计 ${totalSeconds} 秒`,
      );
      this.addDebugNote(`单次模型调用 ${idleSeconds} 秒没有新输出，已提示用户`);
      this.reportProgress('模型响应较慢，仍在等待输出');
      return;
    }

    watch.timedOut = true;
    this.abortRequested = true;
    const detail =
      verdict === 'timeout'
        ? `静默 ${Math.round(LLM_IDLE_TIMEOUT_MS / 1000)} 秒没有任何增量`
        : `累计 ${totalSeconds} 秒仍在生成，超过单次调用上限`;
    this.pushTrace('error', '单次模型调用中止', `${detail}，已停止等待`);
    this.addDebugNote(`单次模型调用中止：${detail}`);
    this.runStopReason ??= 'llm_timeout';
    this.agent?.abort();
  }

  private endLlmWatch(message?: AssistantMessage): void {
    const watch = this.llmWatch;
    if (!watch) return;
    watch.timer.stop();
    this.llmWatch = null;
    if (!watch.event) return;
    finishLlmCall(watch.event, {
      usage: message?.usage,
      finishReason: message?.stopReason ?? 'aborted',
      timedOut: watch.timedOut,
    });
    if (message?.stopReason === 'length') {
      this.pushTrace('error', '模型输出被截断', '达到模型的单次输出上限，回答可能不完整');
      this.addDebugNote('模型以 length 结束：输出达到上限，可能是提示或任务太大');
    }
    this.emitDebugTrace();
  }

  /** 只在阶段变化或操作结束时推送，计时由侧栏本地刷新。 */
  private reportProgress(
    activity: string,
    toolCallId?: string,
    result?: string,
    failed = false,
  ): void {
    if (!this.runUserId) return;
    const previous = this.progress;
    // 进度包含正在等待的这一次，迭代上限仍按已结束的回复计算。
    const calls = this.runUsage.calls + (this.llmWatch ? 1 : 0);
    const unchanged =
      !toolCallId &&
      previous?.activity === activity &&
      previous.calls === calls &&
      previous.pausedAt === this.runPausedAt;
    // 连续输出时只同步最新正文时间，避免为每个字重复发送进度或记日志。
    if (unchanged && (this.lastTextElapsedMs ?? 0) - (previous?.lastTextElapsedMs ?? 0) < 2_000)
      return;
    this.progress = {
      ...(this.taskProgress ? { delivery: this.taskProgress.snapshot() } : {}),
      userId: this.runUserId,
      startedAt: this.runStartedAt,
      pausedAt: this.runPausedAt,
      pausedMs: this.runPausedMs,
      activity,
      latest: result ?? previous?.latest,
      lastTextElapsedMs: this.lastTextElapsedMs,
      steps: (previous?.steps ?? 0) + (result ? 1 : 0),
      failed: (previous?.failed ?? 0) + (failed ? 1 : 0),
      calls,
      tokens: this.runUsage.tokens,
      limit: this.iterationLimitEnabled ? this.maxIterations : null,
    };
    this.emit({ type: 'run_progress', ...this.progress });
    const run = this.currentDebugRun;
    if (unchanged || run?.status !== 'running') return;
    run.progressEvents ??= [];
    run.progressEvents.push({ at: Date.now(), activity, toolCallId, result });
  }

  private startRun(): void {
    this.sideEffectCalls = 0;
    this.progressMonitor = new ProgressMonitor();
    this.loops = new LoopDetector();
    this.repeatGuard = new RepeatGuard({ isReadOnly: isReadOnlyTool });
    this.runStartedAt = Date.now();
    this.lastTextElapsedMs = undefined;
    this.progress = null;
    this.runPausedAt = null;
    this.runPausedMs = 0;
    this.runStopReason = null;
    this.runAborted = false;
    this.runFailed = false;
    this.runUsage = { calls: 0, tokens: 0, cacheRead: 0 };
    this.lastFinishReason = null;
    this.iterationWrapUpActive = false;
    this.iterationFinalPrompted = false;
  }

  private queueIterationPrompt(prompt: string, limit: number, final = false): void {
    const calls = this.runUsage.calls;
    const budgetNote = final
      ? `下一次是第 ${calls + 1}/${limit} 次请求，也是本轮最后一次请求。`
      : `当前已用 ${calls}/${limit} 次请求，剩余 ${limit - calls} 次。`;
    this.agent?.steer({
      role: 'user',
      content: `${prompt}\n\n${budgetNote}`,
      timestamp: Date.now(),
    });
  }

  private canUseIterationWrapUpTool(toolName: string): boolean {
    if (!ITERATION_WRAP_UP_TOOLS.has(toolName)) return false;
    return toolName !== 'todo' || this.tasks.length > 0;
  }

  private advanceIterationWrapUp(): void {
    if (!this.iterationLimitEnabled || !Number.isFinite(this.maxIterations)) return;
    const limit = Math.max(1, Math.floor(this.maxIterations));
    if (this.runUsage.calls >= limit) return;
    const start = iterationWrapUpStart(this.maxIterations);
    if (start === null) return;

    if (!this.iterationWrapUpActive && this.runUsage.calls >= start) {
      this.iterationWrapUpActive = true;
      this.pushTrace(
        'run',
        '请求预算进入收尾阶段',
        `${this.runUsage.calls}/${limit} 次模型请求，开始保存已有进度`,
      );
      if (this.runUsage.calls >= limit - 1) {
        this.iterationFinalPrompted = true;
        this.queueIterationPrompt(
          `${ITERATION_WRAP_UP_PROMPT}\n\n${ITERATION_FINAL_PROMPT}`,
          limit,
          true,
        );
        return;
      }
      this.queueIterationPrompt(ITERATION_WRAP_UP_PROMPT, limit);
    }

    if (
      this.iterationWrapUpActive &&
      !this.iterationFinalPrompted &&
      this.runUsage.calls >= limit - 1
    ) {
      this.iterationFinalPrompted = true;
      this.pushTrace('run', '已预留最后一次请求用于总结');
      this.queueIterationPrompt(ITERATION_FINAL_PROMPT, limit, true);
    }
  }

  private stopForIterationLimit(next: 'tools' | 'nudge'): boolean {
    if (
      !shouldStopForIterationLimit({
        enabled: this.iterationLimitEnabled,
        calls: this.runUsage.calls,
        maxIterations: this.maxIterations,
        hasToolCalls: next === 'tools',
        needsNudge: next === 'nudge',
      })
    )
      return false;

    // 由 beforeToolCall 拒绝整批工具，再由 finishTurn 收轮。直接 abort 会让后续调用缺少配对结果。
    this.runStopReason = 'iteration_limit';
    this.pushTrace(
      'run',
      '达到本轮迭代上限，已停止',
      `${this.runUsage.calls}/${this.maxIterations} 次模型请求`,
    );
    this.addDebugNote(`迭代上限：第 ${this.runUsage.calls} 次模型请求后已停止`);
    return true;
  }

  private elapsedRunMs(at: number): number {
    return Math.max(0, (this.runPausedAt ?? at) - this.runStartedAt - this.runPausedMs);
  }

  /** 一轮结束时收口：写回耗时与用量，通知侧边栏，并清空本轮状态。 */
  private finishRun(outcome: RunStopInfo['outcome']): RunStopInfo | null {
    if (!this.runUserId) return null;
    const elapsedMs = this.elapsedRunMs(Date.now());
    const reason: StopReason =
      this.runStopReason ?? (this.runAborted ? 'aborted' : this.runFailed ? 'error' : 'completed');
    const info: RunStopInfo = {
      reason,
      ...(reason === 'completed' && outcome ? { outcome } : {}),
      calls: this.runUsage.calls,
      tokens: this.runUsage.tokens,
      cacheRead: this.runUsage.cacheRead,
      elapsedMs,
    };
    const userId = this.runUserId;
    this.runUserId = null;
    this.progress = null;
    const item = this.findItem(userId);
    if (item?.kind === 'user') item.run = info;
    this.emit({ type: 'run_end', userId, info });
    return info;
  }

  private setBusy(value: boolean): void {
    this.busy = value;
    this.syncKeepAlive();
    this.emit({ type: 'busy', value });
  }

  /** 只有循环真的在干活才保活；停下来等人回答时不占着 Service Worker。 */
  private syncKeepAlive(): void {
    const runningTurn = this.busy && this.bridge.pendingCount === 0;
    this.keepAlive.setActive(runningTurn || this.autoMemoryTasks > 0);
  }

  /**
   * 停掉正在跑的那一轮：先给挂起卡片定结局，再 abort 并等所有收尾事件走完。
   * 必须等 running 结束再清空或切会话，否则旧轮的补发事件会漏进下一个会话。
   */
  private async stopRunningTurn(status: 'dismissed' | 'cancelled'): Promise<void> {
    this.abortRequested = true;
    this.llmWatch?.timer.stop();
    if (status === 'dismissed') this.bridge.dismissAll();
    else this.bridge.cancelAll();
    // 从这里停掉的一轮同样是「用户中止」，不能因为走的是切换会话路径就记成 completed。
    this.runAborted = true;
    this.agent?.abort();
    await this.running;
  }

  abort(): void {
    this.abortRequested = true;
    this.llmWatch?.timer.stop();
    clearToolTargets();
    this.bridge.cancelAll();
    this.runAborted = true;
    this.agent?.abort();
    this.pushTrace('run', '已请求停止');
    this.finishDebugRun('stopped');
  }

  /** 用户点“压缩上下文”：只在空闲时执行，运行中由 prepareRequest 自动处理。 */
  async compactContext(): Promise<void> {
    if (this.busy) {
      this.emit({ type: 'error', message: '任务运行中，会在下一步自动检查压缩；先等这一轮结束。' });
      return;
    }
    try {
      this.ensureAgent();
    } catch (error) {
      this.emit({
        type: 'error',
        message: `还没有配置模型，无法压缩：${error instanceof Error ? error.message : String(error)}`,
      });
      return;
    }
    const runner = this.contextRunner;
    if (!runner) return;
    try {
      const checkpoint = await runner.compactNow();
      if (!checkpoint) {
        this.emit({ type: 'error', message: '当前没有可压缩的历史，或消息还太少。' });
        return;
      }
      this.pushTrace(
        'run',
        '已压缩上下文',
        `${checkpoint.beforeTokens} → ${checkpoint.afterTokens} token${
          checkpoint.degraded ? '（规则摘要）' : ''
        }`,
      );
      this.schedulePersist();
    } catch (error) {
      this.emit({
        type: 'error',
        message: `压缩失败，原文已保留：${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  private addContextDivider(checkpoint: ContextCheckpoint): void {
    if (
      this.items.some(
        (item) => item.kind === 'context_divider' && item.checkpointId === checkpoint.id,
      )
    ) {
      return;
    }
    const item: ContextDividerItem = {
      kind: 'context_divider',
      id: `c-${++this.seq}`,
      checkpointId: checkpoint.id,
      coveredItemCount: this.items.length,
      beforeTokens: checkpoint.beforeTokens,
      afterTokens: checkpoint.afterTokens,
      summary: structuredClone(checkpoint.workingMemory),
      status: checkpoint.degraded ? 'degraded' : 'done',
      createdAt: checkpoint.createdAt,
    };
    this.items.push(item);
    this.emit({ type: 'context_checkpoint', item });
    this.schedulePersist();
  }

  private currentPage(): { url: string; title: string } | null {
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      const item = this.items[index];
      if (item?.kind !== 'tool' || !item.details || typeof item.details !== 'object') continue;
      const details = item.details as Record<string, unknown>;
      if (typeof details.url !== 'string') continue;
      return {
        url: details.url,
        title: typeof details.title === 'string' ? details.title : '',
      };
    }
    return null;
  }

  private async applyRecord(record: SessionRecord): Promise<void> {
    clearToolTargets();
    this.bridge.cancelAll();
    this.agent?.abort();
    this.agent = null;

    const repaired = repairRecord(record);
    this.sessionId = record.id;
    setReadScope(record.id);
    this.sessionCreatedAt = record.createdAt;
    this.title = record.title;
    this.items = repaired.items;
    this.activeRun = null;
    this.recovery = checkpointOf(record.activeRun, this.items);
    this.restoredMessages = repaired.messages;
    this.checkpoints = repaired.checkpoints;
    this.tasks = normalizeTasks(record.tasks);
    setTasks(this.tasks);
    this.flow = null;
    this.contextRunner = null;
    this.contextSnapshot = null;
    this.repeatGuard = null;
    this.trace = Array.isArray(record.trace) ? record.trace.slice(-MAX_TRACE) : [];
    // 诊断跟着会话落盘，切回历史会话仍能导出当轮的 zip。
    this.debugTrace = debugModeEnabled()
      ? isDebugTrace(record.debugTrace)
        ? record.debugTrace
        : createDebugTrace()
      : null;
    this.currentDebugRun = null;
    this.runUserId = null;
    this.streamingId = null;
    this.setBusy(false);
    // 历史消息的 id 是 u-1 / a-2 这种自增形式，新消息必须接着编号，否则 UI 的 key 会撞车。
    this.seq = resumeSequence(repaired.items);
    try {
      this.flow = await restoreFlowForSession(record.id);
    } catch (error) {
      this.emit({
        type: 'error',
        message: `恢复流程失败，重新打开会话可重试：${errorMessage(error)}`,
      });
    }

    if (repaired.interrupted > 0 && !this.recovery) {
      this.emit({
        type: 'error',
        message: `上次有 ${repaired.interrupted} 步在中断时没跑完，已按取消收尾。`,
      });
    }
  }

  private emitSessionSwitched(): void {
    this.emit({
      type: 'session_switched',
      sessionId: this.sessionId,
      title: this.title,
      items: this.items,
      trace: this.trace,
      debugTrace: this.debugTrace,
      context: this.contextRunner?.snapshot() ?? null,
      tasks: this.tasks,
      recovery: this.recovery,
      flow: this.flow,
    });
  }

  /**
   * 流程库变化（工具写入后发布）：只同步当前会话的流程快照，同时把事件记进
   * 运行 trace 与诊断备注——「流程记录」看业务过程，trace 看它发生在哪一轮哪一步。
   */
  private handleFlowChange(run: FlowRun, event: FlowEvent | null): void {
    if (!this.sessionId || run.sessionId !== this.sessionId) return;
    this.flow = run;
    this.emit({ type: 'flow', flow: run });
    if (event) {
      this.pushTrace('run', `流程：${FLOW_EVENT_LABEL[event.type]}`, event.text);
      this.addDebugNote(`流程「${run.title}」：${event.text}`);
    }
  }

  /** 界面删掉了一条流程记录（流程记录面板）：如果是当前会话正在显示的，清空状态栏。 */
  flowRunDeleted(id: string): void {
    if (this.flow?.id !== id) return;
    this.flow = null;
    this.emit({ type: 'flow', flow: null });
  }

  /** 写文件类工具执行完，让侧边栏立即重拉列表和角标；不靠用户手动刷新。 */
  private notifyVfsIfChanged(toolName: string): void {
    if (
      toolName !== 'write_file' &&
      toolName !== 'job_report' &&
      toolName !== 'delete_file' &&
      toolName !== 'fetch_url' &&
      toolName !== 'ask_file'
    ) {
      return;
    }
    this.emit({ type: 'vfs_changed', sessionId: this.sessionId });
  }

  /**
   * todo 只在工具里改内存清单；UI 的进度和落盘必须在这里跟上，
   * 否则刷新侧边栏就退回上一次的清单。
   */
  private syncTasksIfChanged(toolName: string): void {
    if (toolName !== 'todo') return;
    this.tasks = getTasks();
    this.emit({ type: 'tasks', tasks: this.tasks });
    this.schedulePersist();
  }

  private resetDebugTrace(): void {
    this.debugTrace = debugModeEnabled() ? createDebugTrace() : null;
    this.currentDebugRun = null;
  }

  private beginDebugRun(prompt: string): void {
    if (!this.debugTrace) return;
    const config = this.config;
    const run = beginRun(this.debugTrace, {
      id: `run-${crypto.randomUUID()}`,
      prompt,
      model: config
        ? {
            presetId: config.presetId,
            baseUrl: config.baseUrl,
            modelId: config.modelId,
            supportsImages: config.supportsImages === true,
          }
        : null,
      toolset: availableTools(config?.supportsImages === true).map((tool) => tool.name),
    });
    this.currentDebugRun = run;
    this.emitDebugTrace();
  }

  private finishDebugRun(status: 'done' | 'error' | 'stopped', info?: RunStopInfo | null): void {
    const run = this.currentDebugRun;
    if (!run) return;
    if (info) run.stopReason = info.reason;
    if (run.status === 'running') {
      finishRun(run, status, Date.now(), info ? { reason: info.reason } : undefined);
    }
    this.emitDebugTrace();
  }

  private addDebugNote(note: string): void {
    if (!this.currentDebugRun) return;
    this.currentDebugRun.notes.push(note);
    this.emitDebugTrace();
  }

  /**
   * 只根据原始结果判断进展。补充给模型的建议和省略提示不能反过来算作新信息。
   */
  private trackProgress(
    tool: string,
    signature: string,
    details: unknown,
    failed: boolean,
  ): string | undefined {
    if (this.runStopReason || this.runAborted || this.abortRequested || this.iterationWrapUpActive)
      return;
    const step = this.progressMonitor.observe({
      tool,
      signature,
      details,
      failed,
      readOnly: isReadOnlyTool(tool),
    });
    const decision = this.loops.observe(step, this.runUsage.calls, tool);
    if (decision === 'advise') {
      const write = this.activeRun?.write;
      const plan = planRecovery(
        tool,
        details,
        !!write && write.state !== 'returned',
        this.loops.stalledTools,
      );
      this.pushTrace('run', '检测到循环，已建议换方法', `${tool} · ${plan.strategy}`);
      return `【恢复建议】近期操作没有新证据。${plan.hint}`;
    }
    if (decision === 'recovered') this.pushTrace('run', '已获得新信息', tool);
    if (decision === 'stop') {
      this.runStopReason = 'stuck';
      this.pushTrace('run', '连续没有新进展，已停止', `${tool} · 建议后仍无新证据`);
      return '【已停止】建议换方法后仍未获得新信息，本轮已结束。';
    }
  }

  private applyRepeatGuard(
    tool: string,
    args: unknown,
    result: { content?: (TextContent | ImageContent)[]; details?: unknown },
    failed: boolean,
  ): (TextContent | ImageContent)[] | null {
    const guard = this.repeatGuard;
    if (!guard || !result.content || result.content.length === 0) return null;
    const outcome = guard.apply({ tool, args, blocks: result.content });
    if (outcome.stuck && !this.runAborted && !this.abortRequested && !this.runStopReason) {
      // 交给 beforeToolCall 拦截剩余操作，再由 finishTurn 收轮，保留配对的工具结果。
      this.runStopReason ??= 'stuck';
      this.pushTrace(
        'run',
        '连续没有新进展，已停止',
        `${tool} · 连续 ${outcome.consecutive} 次相同结果`,
      );
      return outcome.blocks;
    }
    const feedback = this.trackProgress(tool, outcome.signature, result.details, failed);
    if (feedback) {
      const blocks = outcome.action === 'dedupe' ? outcome.blocks : result.content;
      return [...blocks, { type: 'text', text: feedback }];
    }
    if (outcome.action === 'none') return null;
    // read_page 自己已经用「与上次读取完全一致」说明过同一次重复，别再说第二遍。
    const alreadyExplained =
      (result.details as { deduped?: boolean } | undefined)?.deduped === true;
    if (outcome.action === 'notice' && alreadyExplained) return null;
    this.pushTrace(
      'tool',
      outcome.action === 'dedupe' ? '重复结果已省略' : '重复调用已提示',
      `${tool} · 第 ${outcome.repeat} 次相同调用（首次在第 ${outcome.firstStep} 步）`,
    );
    return outcome.blocks;
  }

  private emitDebugTrace(): void {
    if (!this.debugTrace) return;
    this.emit({ type: 'debug_trace', trace: this.debugTrace });
  }

  private async emitSessions(): Promise<void> {
    this.emit({ type: 'sessions', sessions: await listSessions() });
  }

  private toRecord(): SessionRecord {
    const checkpoint = this.activeRun ?? this.recovery;
    const transcript = this.agent
      ? this.agent.state.messages.filter((message) => message.role !== 'system')
      : this.restoredMessages;
    return {
      id: this.sessionId ?? '',
      createdAt: this.sessionCreatedAt,
      updatedAt: Date.now(),
      title: this.title,
      // 只记模型标识，API Key 永远不进 IndexedDB。
      model: this.config
        ? {
            presetId: this.config.presetId,
            baseUrl: this.config.baseUrl,
            modelId: this.config.modelId,
          }
        : null,
      items: structuredClone(
        this.items.filter((item) => !(item.kind === 'assistant' && item.status === 'streaming')),
      ),
      messages: structuredClone(transcript ?? []),
      trace: structuredClone(this.trace),
      debugTrace: this.debugTrace ? structuredClone(this.debugTrace) : null,
      checkpoints: structuredClone(this.checkpoints),
      tasks: structuredClone(this.tasks),
      ...(checkpoint ? { activeRun: structuredClone(checkpoint) } : {}),
    };
  }

  private schedulePersist(release = false): Promise<boolean> {
    if (!this.sessionId) return Promise.resolve(false);
    const record = this.toRecord();
    if (release) delete record.activeRun;
    const write = this.writeChain.then(async () => {
      await writeSession(record);
      if (this.pendingCurrentId === record.id && this.sessionId === record.id) {
        await saveCurrentSessionId(record.id);
        if (this.pendingCurrentId === record.id) this.pendingCurrentId = null;
      }
    });
    this.writeChain = write.catch((error: unknown) => {
      if (this.sessionId === record.id)
        this.emit({ type: 'error', message: '未能保存最新进度。中断后可能只能恢复到更早的步骤。' });
      console.error('[pagehand] failed to persist session', error);
    });
    return write.then(
      () => true,
      () => false,
    );
  }

  private ensureAgent(): Agent {
    if (this.agent) return this.agent;
    if (!this.config) throw new Error('缺少模型配置');

    const config = this.config;
    setImageSupport(config.supportsImages === true);
    const tools = availableTools(config.supportsImages === true, {
      memoryEnabled: this.memoryEnabled,
    });
    // pi 会并行执行同一批工具。涉及授权时按顺序执行，让拒绝决定先于后续操作生效。
    for (const tool of tools) {
      if (TOOL_GATES.some((gate) => gate.toolName === tool.name)) tool.executionMode = 'sequential';
    }
    this.toolEstimate = estimateToolTokens(tools);
    this.agentMemoryEnabled = this.memoryEnabled;
    const agent = new Agent({
      initialState: {
        systemPrompt: buildSystemPrompt(
          currentSkillSection(),
          this.memoryEnabled ? currentMemorySection() : '',
        ),
        model: toPiModel(config, this.sessionId ?? undefined),
        tools,
        thinkingLevel: 'off',
      },
      streamFn: (model, context, options) => {
        this.startLlmWatch();
        this.reportProgress('正在等待模型响应');
        return streamModel(model, context, options);
      },
      getApiKey: () => this.config?.apiKey,
      // 同批混有成功结果时，单个工具的 terminate 不会结束 pi 循环。
      finishTurn: () => (this.runStopReason || this.runAborted ? { action: 'end' } : undefined),
      beforeToolCall: async ({ toolCall, args }, signal) => {
        if (this.runStopReason === 'stuck') {
          return { block: true, terminate: true, reason: '连续操作没有新进展，后续操作均未执行。' };
        }
        if (this.runStopReason === 'permission_denied') {
          return { block: true, terminate: true, reason: '用户已拒绝授权，本轮后续操作均未执行。' };
        }
        if (this.runStopReason === 'iteration_limit') {
          return {
            block: true,
            terminate: true,
            reason: '本轮已达到迭代上限，这些工具调用没有执行。',
          };
        }
        if (!ALLOWED_TOOL_NAMES.has(toolCall.name)) {
          return { block: true, reason: `工具 ${toolCall.name} 当前未开放。` };
        }
        if (this.iterationWrapUpActive && !this.canUseIterationWrapUpTool(toolCall.name)) {
          return {
            block: true,
            reason: '本轮已进入请求预算收尾阶段，请停止搜索和页面操作，只保存已有成果并整理摘要。',
          };
        }
        if (this.repeatGuard?.blocked(toolCall.name, args)) {
          // pi 不会为执行前被拦截的调用触发 afterToolCall。
          const feedback = this.trackProgress(toolCall.name, '', { changed: false }, false);
          return {
            block: true,
            terminate: !!this.runStopReason,
            reason:
              feedback ??
              '同一交互已两次未确认效果，本次未执行。请改查已选状态、换目标或请求用户协助。',
          };
        }
        if (this.abortRequested || this.runStopReason === 'error')
          return { block: true, terminate: true, reason: '本轮已停止。' };
        if (
          this.activeRun?.write &&
          this.activeRun.write.state !== 'returned' &&
          !canReview(toolCall.name, args)
        ) {
          this.runStopReason = 'error';
          return {
            block: true,
            terminate: true,
            reason: '上次操作可能已生效，本轮只允许核对，禁止重复提交。',
          };
        }
        if (toolCall.name === 'todo' && this.activeRun?.planned) {
          const next = normalizeTasks((args as { items?: unknown }).items);
          let issue = checklistIssue(this.tasks, next);
          if (
            !hasOpenTasks(next) &&
            this.taskProgress &&
            this.taskProgress.snapshot().check?.status !== 'matched'
          ) {
            issue ??= '目标文件尚未通过核验。请保留未完成的交付项，说明缺口。';
          }
          if (issue) {
            const feedback = this.trackProgress('todo', '', { code: 'invalid_plan' }, true);
            return {
              block: true,
              terminate: !!this.runStopReason,
              reason: issue + (feedback ?? ''),
            };
          }
        }
        const gate = await evaluateToolGate(
          {
            toolName: toolCall.name,
            toolCallId: toolCall.id,
            args,
            sessionId: this.sessionId,
            signal,
          },
          this.bridge,
        );
        if (gate?.block || signal?.aborted) return gate;
        const external =
          toolCall.name === 'execute_js'
            ? 'execute_js'
            : isBrowserWrite(toolCall.name, args)
              ? 'chrome_api'
              : null;
        if (external) {
          const reason = await this.reserveWrite(toolCall.id, external, writeKeys(external, args));
          if (reason) return { block: true, terminate: true, reason };
        }
        return gate;
      },
      afterToolCall: async (context) => {
        if (hasSideEffect(context.toolCall.name, context.args, context.result.details)) {
          this.sideEffectCalls += 1;
        }
        releaseToolTarget(context.toolCall.id);
        this.notifyVfsIfChanged(context.toolCall.name);
        this.syncTasksIfChanged(context.toolCall.name);
        this.repeatGuard?.recordAction(
          context.toolCall.name,
          context.args,
          context.result.details,
          context.isError,
        );
        let repeated = this.applyRepeatGuard(
          context.toolCall.name,
          context.args,
          context.result,
          context.isError,
        );
        if (this.taskProgress && !context.isError && !this.runStopReason && !this.abortRequested) {
          const update = await this.taskProgress.update(
            context.toolCall.name,
            context.result.details,
          );
          if (update)
            repeated = [...(repeated ?? context.result.content), { type: 'text', text: update }];
        }
        if (!repeated) return undefined;
        return {
          content: repeated,
          ...(context.toolCall.name === 'screenshot' &&
          context.result.content.some((b) => b.type === 'image') &&
          !repeated.some((b) => b.type === 'image')
            ? { details: { ...(context.result.details as object), reused: true } }
            : {}),
          ...(context.result.structuredContent !== undefined
            ? { structuredContent: context.result.structuredContent }
            : {}),
        };
      },
    });

    agent.subscribe((event) => this.handleEvent(event));
    this.agent = agent;

    if (this.restoredMessages) {
      // 系统提示和工具声明由新建的 Agent 现算，历史只回填它们之后的部分。
      const lead = agent.state.messages.filter((message) => message.role === 'system');
      agent.state.messages = [...lead, ...(this.restoredMessages as AgentMessage[])];
      this.restoredMessages = null;
    }

    this.contextRunner = new ContextRunner({
      getMessages: () => this.agent?.state.messages ?? [],
      getCheckpoints: () => this.checkpoints,
      addCheckpoint: (checkpoint) => {
        if (!this.checkpoints.some((item) => item.id === checkpoint.id)) {
          this.checkpoints.push(checkpoint);
          this.repeatGuard?.forgetImages();
        }
      },
      getModel: () => (this.config ? toPiModel(this.config, this.sessionId ?? undefined) : null),
      getApiKey: () => this.config?.apiKey,
      getWindow: () =>
        resolveContextWindow({
          modelId: this.config?.modelId ?? '',
          override: this.config?.contextWindow,
        }),
      getPendingToolCalls: () => this.agent?.state.pendingToolCalls.size ?? 0,
      getTools: () => this.toolEstimate,
      getPage: () => this.currentPage(),
      emitSnapshot: (snapshot) => {
        this.contextSnapshot = snapshot;
        this.emit({ type: 'context', snapshot });
      },
      emitCheckpoint: (checkpoint) => this.addContextDivider(checkpoint),
      recordEvent: (event) => {
        if (!this.currentDebugRun) return;
        addContextEvent(this.currentDebugRun, event);
        this.emitDebugTrace();
      },
      archiveCovered: (text) => this.archiveCovered(text),
      onExhausted: () => {
        this.pushTrace('run', '上下文无法继续压缩，停止本轮');
        this.runAborted = true;
        this.agent?.abort();
      },
    });

    agent.prepareRequest = async ({ context }, signal) => {
      const runner = this.contextRunner;
      if (!runner) return { context };
      try {
        return { context: await runner.prepare(context, signal) };
      } catch {
        signal?.throwIfAborted();
        // 压缩是增强，不是主链路；它失败时不能让这一轮请求直接挂掉。
        return { context };
      }
    };

    return agent;
  }

  private handleEvent(event: AgentEvent): void | Promise<void> {
    switch (event.type) {
      case 'message_start': {
        if (event.message.role !== 'assistant') return;
        const id = `a-${++this.seq}`;
        this.streamingId = id;
        this.items.push({ kind: 'assistant', id, text: '', status: 'streaming' });
        this.emit({ type: 'assistant_start', id });
        return;
      }
      case 'message_update': {
        if (!this.streamingId) return;
        const update = event.assistantMessageEvent;
        // 只对外提供状态和供应商标记的公开摘要，其他增量仅用于保活。
        this.touchLlmActivity(update);
        if (update.type === 'thinking_end') {
          const summary = publicReasoningSummary(update.partial);
          const item = this.findItem(this.streamingId);
          if (summary && item?.kind === 'assistant' && item.reasoningSummary !== summary) {
            item.reasoningSummary = summary;
            this.emit({
              type: 'assistant_summary',
              id: this.streamingId,
              reasoningSummary: summary,
            });
          }
        }
        if (update.type !== 'text_delta') return;
        const item = this.findItem(this.streamingId);
        if (item?.kind === 'assistant') {
          item.text += update.delta;
        }
        this.emit({ type: 'assistant_delta', id: this.streamingId, text: update.delta });
        return;
      }
      case 'message_end': {
        if (event.message.role === 'user' || event.message.role === 'toolResult') {
          if (
            event.message.role === 'toolResult' &&
            this.pendingWriteId === event.message.toolCallId &&
            this.activeRun?.write
          ) {
            const unverified =
              this.activeRun.write.tool === 'interact' &&
              (event.message.details as { verified?: boolean } | undefined)?.verified !== true;
            this.activeRun.write.state =
              event.message.isError ||
              (event.message.details as { partial?: boolean } | undefined)?.partial === true ||
              unverified
                ? 'unknown'
                : 'returned';
            this.pendingWriteId = null;
          }
          // pi 此时才把本条结果加入 transcript。下一步开始前确保可恢复。
          return this.schedulePersist().then(() => {});
        }
        if (event.message.role !== 'assistant') return;
        const id = this.streamingId;
        this.streamingId = null;
        if (!id) return;
        const message = event.message;
        const item = this.findItem(id);
        const previous = item?.kind === 'assistant' ? item : null;
        const interrupted = message.stopReason === 'aborted' || message.stopReason === 'error';
        if (message.stopReason === 'aborted') this.runAborted = true;
        // 兼容只在增量里发送正文，收尾帧仅返回工具的端点。
        const finalText = assistantText(message);
        const text = finalText.trim() ? finalText : (previous?.text ?? '');
        const reasoningSummary =
          publicReasoningSummary(message) ?? (interrupted ? previous?.reasoningSummary : undefined);
        if (text.trim() && !previous?.text.trim())
          this.lastTextElapsedMs = this.elapsedRunMs(Date.now());
        const failed = message.stopReason === 'error';
        let error = failed ? (message.errorMessage ?? '模型请求失败') : undefined;
        if (failed && this.lastTurnUsedImages()) {
          error = `${error}\n\n如果当前端点不接受图片，请在设置里关闭「该模型支持图片输入」或换一个支持视觉的模型。`;
        }

        if (item?.kind === 'assistant') {
          item.text = text;
          item.status = failed ? 'error' : 'done';
          item.reasoningSummary = reasoningSummary;
          item.error = error;
        }
        this.emit({ type: 'assistant_end', id, text, error, reasoningSummary });
        this.endLlmWatch(message);
        this.runUsage.calls += 1;
        if (this.activeRun) this.activeRun.calls = this.runUsage.calls;
        this.lastFinishReason = message.stopReason ?? null;
        const usage = message.usage;
        this.runUsage.tokens +=
          usage.totalTokens ||
          (usage.input ?? 0) +
            (usage.output ?? 0) +
            (usage.cacheRead ?? 0) +
            (usage.cacheWrite ?? 0);
        this.runUsage.cacheRead += usage.cacheRead ?? 0;
        const toolCallIds = message.content.flatMap((block) =>
          block.type === 'toolCall' ? [block.id] : [],
        );
        const hasToolCalls = toolCallIds.length > 0;
        if (!interrupted) this.reportProgress(hasToolCalls ? '正在准备下一步操作' : '正在整理输出');
        if (hasToolCalls && !failed && !this.runAborted && !this.runStopReason) {
          this.stopForIterationLimit('tools');
        }
        if (!interrupted && !this.runAborted && !this.runStopReason) this.advanceIterationWrapUp();
        if (failed) this.runFailed = true;
        if (this.currentDebugRun) {
          addRunUsage(this.currentDebugRun, message.usage);
          recordAssistantOutput(this.currentDebugRun, {
            id,
            call: this.runUsage.calls,
            at: Date.now(),
            messageType:
              failed || message.stopReason === 'aborted' || message.stopReason === 'length'
                ? 'partial'
                : 'progress',
            text,
            reasoningSummary,
            toolCallIds,
          });
          this.emitDebugTrace();
        }
        if (failed) {
          this.pushTrace('error', '模型请求失败', error ?? '未知错误');
        }
        this.schedulePersist();
        this.contextRunner?.refresh();
        return;
      }
      case 'tool_execution_start': {
        // 停止后跳过的工具调用只做上下文配对，不建 UI 步骤。
        if (this.runStopReason || this.runAborted) return;
        const id = `t-${++this.seq}`;
        const startedAt = Date.now();
        this.items.push({
          kind: 'tool',
          id,
          toolCallId: event.toolCallId,
          name: event.toolName,
          args: event.args,
          status: 'running',
          summary: '正在执行…',
          startedAt,
        });
        this.reportProgress(`正在${toolActivity(event.toolName, event.args)}`, event.toolCallId);
        this.pushTrace('tool', `调用 ${event.toolName}`, JSON.stringify(event.args ?? {}));
        if (this.currentDebugRun) {
          beginStep(this.currentDebugRun, {
            tool: event.toolName,
            toolCallId: event.toolCallId,
            args: event.args,
            at: startedAt,
          });
          this.emitDebugTrace();
        }
        this.emit({
          type: 'tool_start',
          id,
          toolCallId: event.toolCallId,
          name: event.toolName,
          args: event.args,
          startedAt,
        });
        return;
      }
      case 'tool_execution_end': {
        const item = this.findTool(event.toolCallId);
        if ((this.runStopReason || this.runAborted) && item?.status !== 'running') return;
        const summary = this.describeToolResult(event.toolName, event.result, event.isError);
        if (item) {
          const durationMs = event.durationMs ?? Date.now() - item.startedAt;
          item.status = event.isError ? 'error' : 'ok';
          item.summary = summary;
          item.details = (event.result as { details?: unknown } | null)?.details;
          item.images = extractToolImages(event.result);
          item.durationMs = durationMs;
          const active = this.items.findLast(
            (candidate) =>
              candidate.kind === 'user' ||
              (candidate.kind === 'tool' && candidate.status === 'running'),
          );
          this.reportProgress(
            active?.kind === 'tool'
              ? `正在${toolActivity(active.name, active.args)}`
              : '正在整理操作结果',
            event.toolCallId,
            toolOutcome(item),
            event.isError,
          );
          this.emit({
            type: 'tool_end',
            id: item.id,
            name: event.toolName,
            ok: !event.isError,
            summary,
            details: item.details,
            images: item.images,
            durationMs,
          });
        }
        if (this.currentDebugRun) {
          const step = this.currentDebugRun.steps.findLast(
            (candidate) =>
              candidate.toolCallId === event.toolCallId && candidate.status === 'running',
          );
          if (step) {
            finishStep(this.currentDebugRun, step, {
              result: event.result,
              isError: event.isError,
              summary,
              durationMs: event.durationMs,
            });
            this.emitDebugTrace();
          }
        }
        this.pushTrace('tool', `${event.toolName} ${event.isError ? '失败' : '完成'}`, summary);
        this.contextRunner?.refresh();
        return;
      }
      case 'agent_end': {
        this.pushTrace('run', '本轮结束');
        this.contextRunner?.refresh();
        return;
      }
      default:
        return;
    }
  }

  private openInteraction(request: InteractionRequest): string {
    const id = `i-${++this.seq}`;
    const base = {
      kind: 'interaction' as const,
      id,
      toolCallId: request.toolCallId,
      title: request.title,
      status: 'pending' as const,
      startedAt: Date.now(),
    };
    const item: InteractionItem =
      request.kind === 'ask'
        ? { ...base, mode: 'ask', questions: request.questions }
        : request.kind === 'permission'
          ? {
              ...base,
              mode: 'permission',
              reason: request.reason,
              grantOrigin: request.grantOrigin,
            }
          : request.kind === 'gate'
            ? {
                ...base,
                mode: 'gate',
                flowTitle: request.flowTitle,
                stageTitle: request.stageTitle,
                stepLabel: request.stepLabel,
                isLast: request.isLast,
                summary: request.summary,
                highlights: request.highlights ?? [],
                output: request.output,
              }
            : {
                ...base,
                mode: 'upload',
                uploadMessage: request.message,
                accept: request.accept,
                maxFiles: request.maxFiles,
              };

    if (this.runPausedAt === null) this.runPausedAt = Date.now();
    this.items.push(item);
    if (request.kind === 'permission' && this.currentDebugRun) {
      beginStep(this.currentDebugRun, {
        tool: 'permission',
        toolCallId: request.toolCallId,
        args: { title: request.title, reason: request.reason },
      });
      this.emitDebugTrace();
    }
    const waitingTitle =
      request.kind === 'ask'
        ? '等你补充信息'
        : request.kind === 'permission'
          ? '等你授权'
          : request.kind === 'gate'
            ? '等你确认流程节点'
            : '等你上传文件';
    this.pushTrace('run', waitingTitle, request.title);
    this.reportProgress(waitingTitle, request.toolCallId);
    if (request.kind === 'gate') {
      this.addDebugNote(`流程节点确认：${request.title}（${request.summary}）`);
    }
    this.emit({ type: 'interaction_open', item });
    this.syncKeepAlive();
    this.schedulePersist();
    return id;
  }

  private settleInteraction(
    id: string,
    status: InteractionStatus,
    values?: Record<string, string>,
  ): void {
    const item = this.findItem(id);
    if (item?.kind !== 'interaction') return;
    if (this.runPausedAt !== null && this.bridge.pendingCount === 0) {
      this.runPausedMs += Date.now() - this.runPausedAt;
      this.runPausedAt = null;
    }
    item.status = status;
    // 普通门禁与 interact 内部的高风险确认都通过这里结算。跳过问答或上传不算拒绝授权。
    if (item.mode === 'permission' && status === 'denied') {
      this.runStopReason ??= 'permission_denied';
    }
    if (values) item.answers = values;
    if (this.currentDebugRun) {
      const step = this.currentDebugRun.steps.findLast(
        (candidate) =>
          candidate.toolCallId === item.toolCallId &&
          candidate.tool === 'permission' &&
          candidate.status === 'running',
      );
      if (step) {
        const text = `授权结果：${INTERACTION_STATUS_LABEL[status]}`;
        finishStep(this.currentDebugRun, step, {
          result: { content: [{ type: 'text', text }], details: {} },
          isError: status !== 'answered',
          summary: text,
        });
        this.emitDebugTrace();
      }
    }
    if (!this.bridge.pendingCount) this.reportProgress('正在处理你的选择', item.toolCallId);
    this.emit({ type: 'interaction_settle', id, status, answers: values });
    this.pushTrace('run', INTERACTION_STATUS_LABEL[status], item.title);
    this.syncKeepAlive();
    this.schedulePersist();
  }

  private findItem(id: string): ChatItem | undefined {
    return this.items.find((item) => item.id === id);
  }

  private findTool(toolCallId: string): Extract<ChatItem, { kind: 'tool' }> | undefined {
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      const item = this.items[index];
      if (item?.kind === 'tool' && item.toolCallId === toolCallId) return item;
    }
    return undefined;
  }

  private lastTurnUsedImages(): boolean {
    for (let index = this.items.length - 1; index >= 0; index -= 1) {
      const item = this.items[index];
      if (item?.kind === 'tool') {
        return item.name === 'screenshot' && item.status === 'ok';
      }
      if (item?.kind === 'user') {
        return (item.attachments?.length ?? 0) > 0;
      }
    }
    return false;
  }

  private describeToolResult(name: string, result: unknown, isError: boolean): string {
    if (isError) {
      return firstContentText(result).slice(0, 200) || `${name} 执行失败`;
    }
    const details = (result as { details?: Record<string, unknown> } | null)?.details;
    if ((name === 'read_page' || name === 'read_tab') && details) {
      const title = typeof details.title === 'string' ? details.title : '当前页面';
      const chars = typeof details.totalChars === 'number' ? details.totalChars : 0;
      const truncated = details.truncated === true;
      const modeLabel = typeof details.modeLabel === 'string' ? details.modeLabel : '';
      const frameId = typeof details.frameId === 'number' ? details.frameId : 0;
      const frameCount = typeof details.frameCount === 'number' ? details.frameCount : 0;
      const parts = [`已读取「${title}」`, `${chars} 字`];
      if (modeLabel) parts.push(modeLabel);
      if (frameId > 0) parts.push(`子框架 ${frameId}`);
      else if (frameCount > 0) parts.push(`发现 ${frameCount} 个子框架`);
      return `${parts.join(' · ')}${truncated ? '（已截断）' : ''}`;
    }
    if (name === 'list_tabs' && details) {
      const count = typeof details.count === 'number' ? details.count : 0;
      return count > 0 ? `找到 ${count} 个标签页` : '没有可读取的网页标签页';
    }
    if (name === 'tab' && details) {
      const action = typeof details.action === 'string' ? details.action : '';
      const title =
        typeof details.title === 'string'
          ? details.title.replace(/\s+/g, ' ').trim().slice(0, 80)
          : '';
      const label = title ? `「${title}」` : '';
      const navigation = details.navigation;
      const suffix =
        navigation === 'timeout'
          ? ' · 页面可能仍在加载'
          : navigation === 'closed'
            ? ' · 页面已关闭'
            : details.focused === false
              ? ' · 窗口未聚焦'
              : '';
      if (action === 'open') {
        return `已${details.active === true ? '打开并切换到' : '后台打开'}${label}${suffix}`;
      }
      if (action === 'switch') return `已切换到${label}${suffix}`;
      if (action === 'reload') return `已刷新${label}${suffix}`;
      return '已更新标签页';
    }
    if (name === 'read_selection' && details) {
      if (details.excludedSensitive === true) return '已排除密码框内容';
      if (details.empty === true) return '没有选中文本';
      const chars = typeof details.chars === 'number' ? details.chars : 0;
      return `已读取选中文本 · ${chars} 字${details.truncated === true ? '（已截断）' : ''}`;
    }
    if (name === 'inspect' && details) {
      if (details.cached === true) return '与上次检查相同，页面没有变化';
      if (details.scope_miss === true) return '没有找到指定的区域';
      const total = typeof details.total === 'number' ? details.total : 0;
      if (total === 0) {
        const scopeTotal = typeof details.scope_total === 'number' ? details.scope_total : 0;
        return scopeTotal > 0 ? '当前筛选没有匹配到元素' : '没有找到可操作元素';
      }
      const parts = [`找到 ${total} 个可操作元素`];
      const hidden = typeof details.hidden_count === 'number' ? details.hidden_count : 0;
      const covered = typeof details.covered_count === 'number' ? details.covered_count : 0;
      if (hidden > 0) parts.push(`${hidden} 个不可见`);
      if (covered > 0) parts.push(`${covered} 个被遮挡`);
      return parts.join(' · ');
    }
    if (name === 'chrome_api' && details) {
      const summary = typeof details.summary === 'string' ? details.summary : '';
      if (summary) return summary;
    }
    if (name === 'screenshot' && details) {
      if (details.reused) return '已复用相同截图';
      if (Array.isArray(details.rows)) return `已合并 ${details.rows.length} 个局部截图`;
      const width = typeof details.image_width === 'number' ? details.image_width : 0;
      const height = typeof details.image_height === 'number' ? details.image_height : 0;
      const source = details.source === 'element' ? 'element' : 'viewport';
      const selector = typeof details.selector === 'string' ? details.selector : '';
      return source === 'element' && selector
        ? `已截图元素「${selector}」 · ${width}×${height}`
        : `已截图当前视口 · ${width}×${height}`;
    }
    if (name === 'interact' && details) {
      const action = typeof details.action === 'string' ? details.action : '';
      if (action === 'scroll' && (details.to === 'bottom' || details.to === 'top')) {
        const rounds = typeof details.rounds === 'number' ? details.rounds : 1;
        if (details.to === 'top') return details.changed === false ? '已经在顶部' : '已回到顶部';
        if (details.outcome === 'stalled') return `加载停滞 · ${rounds} 轮`;
        if (details.outcome === 'no_progress') return '滚动无效 · 可能没选对容器';
        if (details.outcome === 'reached_end') {
          return rounds > 1 ? `已滚到底 · ${rounds} 轮` : '已滚到底';
        }
        const distance =
          typeof details.distance_bottom === 'number'
            ? ` · 距底 ${Math.round(details.distance_bottom)}px`
            : '';
        return `滚动了 ${rounds} 轮 · 未确认到底${distance}`;
      }
      const labels: Record<string, string> = {
        click: '点击',
        fill: '填写',
        type: '输入',
        press: '按键',
        select: '选择',
        check: '勾选',
        uncheck: '取消勾选',
        hover: '悬停',
        scroll: '滚动',
        wait_for: '等待',
      };
      const target = details.target as
        | { label?: string | null; risk_label?: string | null }
        | undefined;
      const labelText = target?.label || target?.risk_label;
      const label = labelText ? `「${labelText}」` : '';
      const changed = details.changed === true;
      const already = details.already === true;
      const navigation = details.navigation;
      const newTab = details.new_tab as { title?: string } | null | undefined;
      if (action === 'wait_for') return '等待条件已满足';
      if (already) return '已经是目标状态，没有重复操作';
      if (navigation === 'completed') return `已${labels[action] ?? '操作'}${label} · 页面已跳转`;
      if (navigation === 'timeout')
        return `已${labels[action] ?? '操作'}${label} · 页面可能仍在加载`;
      if (navigation === 'closed') return `已${labels[action] ?? '操作'}${label} · 页面已关闭`;
      if (newTab) return `已${labels[action] ?? '操作'}${label} · 打开了新标签页`;
      if (details.verified) return `已${labels[action] ?? '操作'}${label} · 已验证`;
      if (details.native) return '已发送原生输入 · 效果待验证';
      if (!changed) return `已${labels[action] ?? '操作'}${label} · 页面无可见变化`;
      return `已${labels[action] ?? '操作'}${label}`;
    }
    if (name === 'ask_user' && details) {
      const answers = details.answers as Record<string, unknown> | undefined;
      const count = answers ? Object.keys(answers).length : 0;
      return count > 0 ? `已收到 ${count} 个回答` : '你没回答这个问题';
    }
    if ((name === 'flow' || name === 'profile') && details) {
      const summary = typeof details.summary === 'string' ? details.summary : '';
      if (summary) return summary;
    }
    if (name === 'ask_file' && details) {
      const summary = typeof details.summary === 'string' ? details.summary : '';
      return summary || '没有收到文件';
    }
    return firstContentText(result).slice(0, 160) || `${name} 完成`;
  }

  private pushTrace(kind: TraceKind, title: string, detail?: string): void {
    const entry: TraceEntry = { id: `tr-${++this.seq}`, at: Date.now(), kind, title, detail };
    this.trace.push(entry);
    if (this.trace.length > MAX_TRACE) this.trace.shift();
    this.emit({ type: 'trace', entry });
  }
}
