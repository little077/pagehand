import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type Browser, browser } from 'wxt/browser';
import type { GrantKey } from '@/lib/agent/grants';
import type { RunCheckpoint } from '@/lib/agent/run-recovery';
import { applyAppearanceToDocument } from '@/lib/config/appearance';
import { DEFAULT_UI_SETTINGS, type UiSettings } from '@/lib/config/ui-settings';
import type { ContextSnapshot } from '@/lib/context/types';
import { debugModeEnabled } from '@/lib/debug/mode';
import {
  DEBUG_DEFAULT_ROUTE,
  type DebugRoute,
  debugHash,
  parseDebugHash,
} from '@/lib/debug/routes';
import { downloadBase64 } from '@/lib/export/download';
import type { FlowRun, FlowSummary } from '@/lib/flow/types';
import {
  type BgToUi,
  type CaptureResult,
  type ChatItem,
  type DebugTrace,
  type ElementAttachment,
  type ElementPickControl,
  type ElementPickResult,
  type FileAttachment,
  type ImageAttachment,
  type InteractionItem,
  type MemoryView,
  PORT_NAME,
  type ProviderConfig,
  type ProviderHeader,
  type RunProgress,
  type SkillRef,
  type SkillView,
  type TaskItem,
  type TraceEntry,
  type UiToBg,
  type VfsFileView,
  type VfsSessionView,
} from '@/lib/ipc/protocol';
import type { MemoryLogEntry } from '@/lib/memory/types';
import type { ProfileMeta, ProfileRecord } from '@/lib/profile/types';
import type { SessionSummary } from '@/lib/sessions/record';
import { cn } from '@/lib/utils';
import { isDeliverableFile } from '@/lib/vfs/types';
import { ChromePermissionBanner } from './components/ChromePermissionBanner';
import { Composer, type ComposerHandle } from './components/Composer';
import { DebugNotch } from './components/DebugNotch';
import { DebugView } from './components/DebugView';
import { FilesSheet, fileKey, type VfsPreview } from './components/FilesSheet';
import { FlowBar } from './components/FlowBar';
import { FlowSheet } from './components/FlowSheet';
import { Header } from './components/Header';
import { Home } from './components/Home';
import type { InteractionCardProps } from './components/InteractionCard';
import type { MemoryDraftInput } from './components/MemorySettingsPanel';
import { MessageList } from './components/MessageList';
import { PendingDeck } from './components/PendingDeck';
import { RecoveryBar } from './components/RecoveryBar';
import { ScrollToLatestButton } from './components/ScrollToLatestButton';
import { SessionsSheet } from './components/SessionsSheet';
import { SettingsPage } from './components/SettingsPage';
import type { SkillDraftInput } from './components/SkillSettingsPanel';
import { TaskBoard } from './components/TaskBoard';
import { Toast } from './components/Toast';
import { TraceSheet } from './components/TraceSheet';
import { publishBackupMessage } from './lib/backup-bridge';
import { BROWSER_PERMISSIONS } from './lib/browser-permissions';
import type { ExportInput } from './lib/export';
import { applyLanguage, getResolvedLanguage, subscribeLanguage } from './lib/i18n';
import { openAllVfsPage, openVfsPage } from './lib/open-vfs';
import { useStickToBottom } from './useStickToBottom';

type Connection = 'connecting' | 'ready' | 'lost';

type InteractionResponsePayload = Parameters<InteractionCardProps['onRespond']>[1];

interface PendingModelRequest {
  resolve: (models: string[]) => void;
  reject: (error: Error) => void;
  timer: number;
}

interface PendingCaptureRequest {
  resolve: (result: CaptureResult) => void;
  timer: number;
}

interface PendingPickRequest {
  resolve: (result: ElementPickResult) => void;
  timer: number;
}

const RECONNECT_BASE_DELAY_MS = 1_000;
const RECONNECT_MAX_DELAY_MS = 15_000;
const MODEL_LIST_TIMEOUT_MS = 20_000;
const CAPTURE_TIMEOUT_MS = 70_000;
const PICK_TIMEOUT_MS = 70_000;

/** 重拉技能列表；放在模块级，好让 `applyMessage` 调它而不重建回调。 */
function requestSkills(port: Browser.runtime.Port | null): void {
  port?.postMessage({ type: 'list_skills' } satisfies UiToBg);
}

function requestMemories(port: Browser.runtime.Port | null): void {
  port?.postMessage({ type: 'list_memories' } satisfies UiToBg);
}

export default function App() {
  const [connection, setConnection] = useState<Connection>('connecting');
  const [config, setConfig] = useState<ProviderConfig | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [trace, setTrace] = useState<TraceEntry[]>([]);
  const [debugTrace, setDebugTrace] = useState<DebugTrace | null>(null);
  const [recovery, setRecovery] = useState<RunCheckpoint | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    if (!busy) setStopping(false);
  }, [busy]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [skills, setSkills] = useState<SkillView[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillDetail, setSkillDetail] = useState<(SkillView & { body: string }) | null>(null);
  const [skillDetailLoading, setSkillDetailLoading] = useState(false);
  const [skillSavedTick, setSkillSavedTick] = useState(0);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [memories, setMemories] = useState<MemoryView[]>([]);
  const [memoriesLoading, setMemoriesLoading] = useState(false);
  const [memorySavedTick, setMemorySavedTick] = useState(0);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [memoryLogs, setMemoryLogs] = useState<MemoryLogEntry[]>([]);
  const [memoryNotice, setMemoryNotice] = useState<string | null>(null);
  const [memoryOrganizing, setMemoryOrganizing] = useState(false);
  const [files, setFiles] = useState<VfsFileView[]>([]);
  /** 已删除的路径：回答里提到时渲染成灰字，而不是点不开的链接。 */
  const [deletedPaths, setDeletedPaths] = useState<string[]>([]);
  const [otherFiles, setOtherFiles] = useState<VfsSessionView[] | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);
  const [othersLoading, setOthersLoading] = useState(false);
  const [preview, setPreview] = useState<VfsPreview | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [connectAttempt, setConnectAttempt] = useState(0);
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugRoute, setDebugRoute] = useState<DebugRoute>(DEBUG_DEFAULT_ROUTE);
  const [grants, setGrants] = useState<GrantKey[]>([]);
  const [uiSettings, setUiSettings] = useState<UiSettings | null>(null);
  const [context, setContext] = useState<ContextSnapshot | null>(null);
  const [runProgress, setRunProgress] = useState<RunProgress | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [flow, setFlow] = useState<FlowRun | null>(null);
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [flowsLoading, setFlowsLoading] = useState(false);
  const [flowDetail, setFlowDetail] = useState<FlowRun | null>(null);
  const [flowDetailLoading, setFlowDetailLoading] = useState(false);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [flowSheetOpen, setFlowSheetOpen] = useState(false);
  const [profiles, setProfiles] = useState<ProfileMeta[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [profileDetail, setProfileDetail] = useState<ProfileRecord | null>(null);
  const [profileDetailLoading, setProfileDetailLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  // chrome_api 缺浏览器权限时，记录缺哪一项，在输入框上方给一条就地授权的提示。
  const [chromePermission, setChromePermission] = useState<string | null>(null);
  const [homeScrolled, setHomeScrolled] = useState(false);

  const portRef = useRef<Browser.runtime.Port | null>(null);
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const disconnectNoticeTimerRef = useRef<number | null>(null);
  const workerStartedAtRef = useRef<number | null>(null);
  const [showDisconnectNotice, setShowDisconnectNotice] = useState(false);
  useEffect(
    () => () => {
      if (disconnectNoticeTimerRef.current !== null) {
        window.clearTimeout(disconnectNoticeTimerRef.current);
      }
    },
    [],
  );
  const modelRequestsRef = useRef(new Map<string, PendingModelRequest>());
  const captureRequestsRef = useRef(new Map<string, PendingCaptureRequest>());
  const pickRequestsRef = useRef(new Map<string, PendingPickRequest>());
  const startupAppliedRef = useRef(false);
  const viewportRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const composerApi = useRef<ComposerHandle>(null);
  const lastComposerRectRef = useRef<DOMRect | null>(null);
  const wasHomeRef = useRef(true);
  const flipTimerRef = useRef<number | null>(null);
  /** 等着后台回全文的一次导出；同一时间只允许一个。 */
  const pendingExportRef = useRef<{ key: string; format: ExportInput['format'] } | null>(null);

  // 外观设置写到根节点：主题、全局字体、对话字号；跟随系统时监听系统明暗变化。
  useEffect(() => {
    const appearance = uiSettings ?? DEFAULT_UI_SETTINGS;
    applyAppearanceToDocument(appearance);
    applyLanguage(appearance.language);
    if (appearance.theme !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyAppearanceToDocument(appearance);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [uiSettings]);

  // 语言切换要重渲染整棵界面：在根上订阅，t() 读到的就是新语言的目录。
  useSyncExternalStore(subscribeLanguage, getResolvedLanguage);

  const { forceFollow, scrollToBottom, showButton } = useStickToBottom({
    viewportRef,
    contentRef,
    connection,
    sessionId,
    busy,
    follow: items.length > 0,
  });

  // 首页内容比对话短得多，回到首页时要从头看，而不是停在上一轮的底部。
  useEffect(() => {
    if (items.length === 0) {
      viewportRef.current?.scrollTo({ top: 0, behavior: 'auto' });
      setHomeScrolled(false);
    }
  }, [items.length]);

  // 输入框在首页居中、任务态吸底：两个位置切换时用 FLIP 补间，DOM 不换。
  useLayoutEffect(() => {
    const element = composerRef.current;
    if (!element) return;

    const isHome = items.length === 0;
    const after = element.getBoundingClientRect();
    const before = lastComposerRectRef.current;
    if (before && wasHomeRef.current !== isHome) {
      const dx = before.left - after.left;
      const dy = before.top - after.top;
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!reduceMotion && (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5)) {
        if (flipTimerRef.current !== null) window.clearTimeout(flipTimerRef.current);
        element.style.transition = 'none';
        element.style.transform = `translate(${dx}px, ${dy}px)`;
        element.style.willChange = 'transform';
        void element.offsetWidth;
        window.requestAnimationFrame(() => {
          element.style.transition = 'transform 520ms cubic-bezier(0.4, 0, 0.2, 1)';
          element.style.transform = 'translate(0, 0)';
        });
        flipTimerRef.current = window.setTimeout(() => {
          element.style.transition = '';
          element.style.transform = '';
          element.style.willChange = '';
          flipTimerRef.current = null;
        }, 560);
      }
    }

    lastComposerRectRef.current = after;
    wasHomeRef.current = isHome;
  });

  useEffect(() => {
    return () => {
      if (flipTimerRef.current !== null) window.clearTimeout(flipTimerRef.current);
    };
  }, []);

  const cancelReconnect = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const scheduleReconnect = useCallback(() => {
    if (reconnectTimerRef.current !== null) return;
    const delay = Math.min(
      RECONNECT_BASE_DELAY_MS * 2 ** reconnectAttemptRef.current,
      RECONNECT_MAX_DELAY_MS,
    );
    reconnectAttemptRef.current += 1;
    reconnectTimerRef.current = window.setTimeout(() => {
      reconnectTimerRef.current = null;
      setConnectAttempt((attempt) => attempt + 1);
    }, delay);
  }, []);

  const failModelRequests = useCallback((reason: string) => {
    for (const [requestId, pending] of modelRequestsRef.current) {
      window.clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      modelRequestsRef.current.delete(requestId);
    }
  }, []);

  const failCaptureRequests = useCallback((reason: string) => {
    for (const [requestId, pending] of captureRequestsRef.current) {
      window.clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: reason });
      captureRequestsRef.current.delete(requestId);
    }
  }, []);

  const failPickRequests = useCallback((reason: string) => {
    for (const [requestId, pending] of pickRequestsRef.current) {
      window.clearTimeout(pending.timer);
      pending.resolve({ ok: false, error: reason });
      pickRequestsRef.current.delete(requestId);
    }
  }, []);

  const requestModels = useCallback(
    (baseUrl: string, apiKey: string, headers?: ProviderHeader[]) => {
      return new Promise<string[]>((resolve, reject) => {
        const port = portRef.current;
        if (!port) {
          reject(new Error('与后台的连接已断开，请稍后重试。'));
          return;
        }

        const requestId = crypto.randomUUID();
        const timer = window.setTimeout(() => {
          modelRequestsRef.current.delete(requestId);
          reject(new Error('获取模型超时，请检查 Base URL 和网络。'));
        }, MODEL_LIST_TIMEOUT_MS);
        modelRequestsRef.current.set(requestId, { resolve, reject, timer });

        try {
          port.postMessage({
            type: 'list_models',
            requestId,
            baseUrl,
            apiKey,
            ...(headers?.length ? { headers } : {}),
          } satisfies UiToBg);
        } catch {
          window.clearTimeout(timer);
          modelRequestsRef.current.delete(requestId);
          reject(new Error('与后台的连接已断开，请稍后重试。'));
        }
      });
    },
    [],
  );

  const captureScreenshot = useCallback(() => {
    return new Promise<CaptureResult>((resolve) => {
      const port = portRef.current;
      if (!port) {
        resolve({ ok: false, error: '与后台的连接已断开，请稍后重试。' });
        return;
      }
      const requestId = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        captureRequestsRef.current.delete(requestId);
        resolve({ ok: false, error: '截图超时，请重试。' });
      }, CAPTURE_TIMEOUT_MS);
      captureRequestsRef.current.set(requestId, { resolve, timer });
      try {
        port.postMessage({ type: 'capture_screenshot', requestId } satisfies UiToBg);
      } catch {
        window.clearTimeout(timer);
        captureRequestsRef.current.delete(requestId);
        resolve({ ok: false, error: '与后台的连接已断开，请稍后重试。' });
      }
    });
  }, []);

  const pickElement = useCallback(() => {
    return new Promise<ElementPickResult>((resolve) => {
      const port = portRef.current;
      if (!port) {
        resolve({ ok: false, error: '与后台的连接已断开，请稍后重试。' });
        return;
      }
      const requestId = crypto.randomUUID();
      const timer = window.setTimeout(() => {
        pickRequestsRef.current.delete(requestId);
        resolve({ ok: false, error: '选元素超时，请重试。' });
      }, PICK_TIMEOUT_MS);
      pickRequestsRef.current.set(requestId, { resolve, timer });
      try {
        port.postMessage({ type: 'pick_element', requestId } satisfies UiToBg);
      } catch {
        window.clearTimeout(timer);
        pickRequestsRef.current.delete(requestId);
        resolve({ ok: false, error: '与后台的连接已断开，请稍后重试。' });
      }
    });
  }, []);

  const controlPickElement = useCallback((action: ElementPickControl) => {
    portRef.current?.postMessage({ type: 'control_pick_element', action } satisfies UiToBg);
  }, []);

  const applyMessage = useCallback(
    (message: BgToUi) => {
      switch (message.type) {
        case 'ready':
          if (disconnectNoticeTimerRef.current !== null) {
            window.clearTimeout(disconnectNoticeTimerRef.current);
            disconnectNoticeTimerRef.current = null;
          }
          setShowDisconnectNotice(false);
          if (workerStartedAtRef.current !== null) {
            console.info('[pagehand] sidepanel reconnected', {
              workerRestarted: workerStartedAtRef.current !== message.workerStartedAt,
              attempts: reconnectAttemptRef.current,
            });
          }
          workerStartedAtRef.current = message.workerStartedAt ?? null;
          setConfig(message.config);
          setItems(message.items);
          setTrace(message.trace);
          setDebugTrace(message.debugTrace);
          setBusy(message.busy);
          setRunProgress(message.progress ?? null);
          setContext(message.context ?? null);
          setSessionId(message.sessionId);
          setRecovery(message.recovery ?? null);
          setTasks(message.tasks ?? []);
          setFlow(message.flow ?? null);
          setConnection('ready');
          reconnectAttemptRef.current = 0;
          cancelReconnect();
          portRef.current?.postMessage({
            type: 'list_vfs',
            sessionId: message.sessionId,
          } satisfies UiToBg);
          return;
        case 'config':
          setConfig(message.config);
          return;
        case 'user_message':
          setContext(null);
          setRunProgress(null);
          setItems((previous) => [
            ...previous,
            {
              kind: 'user',
              id: message.id,
              text: message.text,
              ...(message.skills ? { skills: message.skills } : {}),
              ...(message.attachments ? { attachments: message.attachments } : {}),
              ...(message.elements ? { elements: message.elements } : {}),
              ...(message.files ? { files: message.files } : {}),
            },
          ]);
          return;
        case 'screenshot_captured': {
          const pending = captureRequestsRef.current.get(message.requestId);
          if (!pending) return;
          window.clearTimeout(pending.timer);
          captureRequestsRef.current.delete(message.requestId);
          pending.resolve(message.result);
          return;
        }
        case 'element_picked': {
          const pending = pickRequestsRef.current.get(message.requestId);
          if (!pending) return;
          window.clearTimeout(pending.timer);
          pickRequestsRef.current.delete(message.requestId);
          pending.resolve(message.result);
          return;
        }
        case 'assistant_start':
          setItems((previous) => [
            ...previous,
            { kind: 'assistant', id: message.id, text: '', status: 'streaming' },
          ]);
          return;
        case 'assistant_delta':
          setItems((previous) =>
            previous.map((item) =>
              item.kind === 'assistant' && item.id === message.id
                ? { ...item, text: item.text + message.text }
                : item,
            ),
          );
          return;
        case 'assistant_summary':
          setItems((previous) =>
            previous.map((item) =>
              item.kind === 'assistant' && item.id === message.id
                ? { ...item, reasoningSummary: message.reasoningSummary }
                : item,
            ),
          );
          return;
        case 'assistant_end':
          setItems((previous) =>
            previous.map((item) =>
              item.kind === 'assistant' && item.id === message.id
                ? {
                    ...item,
                    text: message.text,
                    status: message.error ? 'error' : 'done',
                    error: message.error,
                    reasoningSummary: message.reasoningSummary,
                  }
                : item,
            ),
          );
          return;
        case 'tool_start':
          setItems((previous) => [
            ...previous,
            {
              kind: 'tool',
              id: message.id,
              toolCallId: message.toolCallId,
              name: message.name,
              args: message.args,
              status: 'running',
              summary: '正在执行…',
              startedAt: message.startedAt,
            },
          ]);
          return;
        case 'tool_end':
          setItems((previous) =>
            previous.map((item) =>
              item.kind === 'tool' && item.id === message.id
                ? {
                    ...item,
                    status: message.ok ? 'ok' : 'error',
                    summary: message.summary,
                    details: message.details,
                    images: message.images,
                    durationMs: message.durationMs ?? Date.now() - item.startedAt,
                  }
                : item,
            ),
          );
          {
            // chrome_api 因为缺浏览器权限停下时，把缺的权限带到输入框上方，让用户就地授权。
            const details = message.details as
              | { code?: unknown; permission?: unknown }
              | null
              | undefined;
            const permission = details?.code === 'permission_missing' ? details.permission : null;
            if (typeof permission === 'string' && permission) setChromePermission(permission);
          }
          return;
        case 'interaction_open':
          setItems((previous) => [...previous, message.item]);
          return;
        case 'interaction_settle':
          setItems((previous) =>
            previous.map((item) =>
              item.kind === 'interaction' && item.id === message.id
                ? { ...item, status: message.status, answers: message.answers ?? item.answers }
                : item,
            ),
          );
          return;
        case 'trace':
          setTrace((previous) => [...previous, message.entry].slice(-100));
          return;
        case 'debug_trace':
          setDebugTrace(message.trace);
          return;
        case 'context':
          setContext(message.snapshot);
          return;
        case 'recovery':
          setRecovery(message.recovery);
          return;
        case 'tasks':
          setTasks(message.tasks);
          return;
        case 'flow':
          setFlow(message.flow);
          return;
        case 'flows':
          setFlows(message.flows);
          setFlowsLoading(false);
          setFlowDetail((current) =>
            current && !message.flows.some((item) => item.id === current.id) ? null : current,
          );
          return;
        case 'flow_detail':
          setFlowDetail(message.flow);
          setFlowDetailLoading(false);
          return;
        case 'flow_error':
          setFlowsLoading(false);
          setFlowDetailLoading(false);
          setFlowError(message.message);
          return;
        case 'profiles':
          setProfiles(message.profiles);
          setProfilesLoading(false);
          return;
        case 'profile_text':
          setProfileDetail(message.profile);
          setProfileDetailLoading(false);
          return;
        case 'profile_error':
          setProfilesLoading(false);
          setProfileDetailLoading(false);
          setProfileError(message.message);
          return;
        case 'context_checkpoint':
          setItems((previous) => [...previous, message.item]);
          return;
        case 'run_end':
          setRunProgress(null);
          setItems((previous) =>
            previous.map((item) =>
              item.kind === 'user' && item.id === message.userId
                ? { ...item, run: message.info }
                : item,
            ),
          );
          return;
        case 'busy':
          setBusy(message.value);
          return;
        case 'run_progress':
          setRunProgress(message);
          return;
        case 'session_switched':
          setRunProgress(null);
          setItems(message.items);
          setTrace(message.trace);
          setDebugTrace(message.debugTrace);
          setBusy(false);
          setContext(message.context ?? null);
          setSessionId(message.sessionId);
          setRecovery(message.recovery ?? null);
          setTasks(message.tasks ?? []);
          setFlow(message.flow ?? null);
          setPreview(null);
          setOtherFiles(null);
          setFiles([]);
          setChromePermission(null);
          portRef.current?.postMessage({
            type: 'list_vfs',
            sessionId: message.sessionId,
          } satisfies UiToBg);
          return;
        case 'session_id':
          setSessionId(message.sessionId);
          setChromePermission(null);
          portRef.current?.postMessage({
            type: 'list_vfs',
            sessionId: message.sessionId,
          } satisfies UiToBg);
          return;
        case 'vfs_changed':
          portRef.current?.postMessage({
            type: 'list_vfs',
            sessionId: message.sessionId,
          } satisfies UiToBg);
          return;
        case 'sessions':
          setSessions(message.sessions);
          setSessionsLoading(false);
          return;
        case 'vfs_files':
          setFiles(message.files);
          setDeletedPaths(message.deleted ?? []);
          setFilesLoading(false);
          if (message.others) {
            setOtherFiles(message.others);
            setOthersLoading(false);
          }
          return;
        case 'vfs_preview':
          setPreview({
            key: fileKey(message.sessionId, message.path),
            path: message.path,
            text: message.text,
            truncated: message.truncated,
          });
          return;
        case 'vfs_preview_error':
          setPreview({
            key: fileKey(message.sessionId, message.path),
            path: message.path,
            text: '',
            truncated: false,
            error: message.message,
          });
          return;
        case 'vfs_text': {
          const pending = pendingExportRef.current;
          if (!pending || pending.key !== fileKey(message.sessionId, message.path)) return;
          pendingExportRef.current = null;
          const input: ExportInput = {
            path: message.path,
            text: message.text,
            format: pending.format,
          };
          void import('./lib/export')
            .then(({ performExport }) => performExport(input))
            .then((notice) => setToast(notice))
            .catch((error: unknown) =>
              setToast(`导出失败：${error instanceof Error ? error.message : String(error)}`),
            );
          return;
        }
        case 'vfs_text_error':
          if (pendingExportRef.current?.key === fileKey(message.sessionId, message.path)) {
            pendingExportRef.current = null;
          }
          setToast(`导出失败：${message.message}`);
          return;
        case 'vfs_download':
          downloadBase64(message.name, message.mime, message.base64);
          setToast(`已下载 ${message.name}`);
          return;
        case 'vfs_download_error':
          setToast(`下载失败：${message.message}`);
          return;
        case 'vfs_deleted': {
          setFilesLoading(true);
          portRef.current?.postMessage({
            type: 'list_vfs',
            sessionId: message.sessionId,
            withOthers: true,
          } satisfies UiToBg);
          setToast(message.ok ? '文件已删除' : (message.message ?? '删除失败'));
          return;
        }
        case 'skills':
          setSkills(message.skills);
          setSkillsLoading(false);
          return;
        case 'skills_changed':
          // 模型用 skill 工具写了库，或别的入口改了库：重拉一份，`/` 菜单才不会停在旧快照。
          requestSkills(portRef.current);
          return;
        case 'skill_text':
          setSkillDetail(message.skill);
          setSkillDetailLoading(false);
          return;
        case 'skill_saved':
          setSkillSavedTick((tick) => tick + 1);
          setSkillError(null);
          setToast(message.created ? '技能已保存' : '技能已更新');
          return;
        case 'skill_error':
          setSkillsLoading(false);
          setSkillDetailLoading(false);
          setSkillError(message.message);
          if (message.action !== 'save') setToast(message.message);
          return;
        case 'memories':
          setMemories(message.memories);
          setMemoriesLoading(false);
          return;
        case 'memories_changed':
          // 模型用 memory 工具写入或别的入口改了库：重拉一份，设置页不会停在旧快照。
          requestMemories(portRef.current);
          return;
        case 'memory_saved':
          setMemorySavedTick((tick) => tick + 1);
          setMemoryError(null);
          setToast(message.created ? '记忆已保存' : '记忆已更新');
          return;
        case 'memory_logs':
          setMemoryLogs(message.logs);
          return;
        case 'memory_organize_result':
          setMemoryOrganizing(false);
          setMemoryError(null);
          setMemoryNotice(message.message);
          setToast(message.message);
          return;
        case 'memory_error':
          setMemoriesLoading(false);
          if (message.action === 'organize') setMemoryOrganizing(false);
          setMemoryError(message.message);
          if (message.action !== 'save') setToast(message.message);
          return;
        case 'grants':
          setGrants(message.grants);
          return;
        case 'ui_settings':
          setUiSettings(message.settings);
          return;
        case 'local_data_cleared':
          setMemories([]);
          setMemoryLogs([]);
          setMemoryNotice(null);
          setFlow(null);
          setFlows([]);
          setFlowDetail(null);
          setProfiles([]);
          setProfileDetail(null);
          setToast('本地会话数据已清除');
          return;
        case 'models': {
          const pending = modelRequestsRef.current.get(message.requestId);
          if (!pending) return;
          window.clearTimeout(pending.timer);
          modelRequestsRef.current.delete(message.requestId);
          pending.resolve(message.models);
          return;
        }
        case 'models_error': {
          const pending = modelRequestsRef.current.get(message.requestId);
          if (!pending) return;
          window.clearTimeout(pending.timer);
          modelRequestsRef.current.delete(message.requestId);
          pending.reject(new Error(message.message));
          return;
        }
        case 'backup_export_start':
        case 'backup_export_chunk':
        case 'backup_export_done':
        case 'backup_restore_result':
        case 'backup_error':
        case 'webdav_config':
        case 'webdav_test_result':
        case 'webdav_saved':
        case 'webdav_removed':
        case 'webdav_snapshots':
        case 'webdav_backup_result':
        case 'webdav_manifest':
        case 'webdav_deleted':
          publishBackupMessage(message);
          return;
        case 'error':
          setToast(message.message);
          return;
      }
    },
    [cancelReconnect],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: connectAttempt 只作重连触发器，递增即重建 Port
  useEffect(() => {
    setConnection('connecting');
    const port = browser.runtime.connect({ name: PORT_NAME });
    portRef.current = port;

    const onMessage = (raw: unknown) => applyMessage(raw as BgToUi);
    const onDisconnect = () => {
      console.warn('[pagehand] sidepanel port disconnected', {
        reason: browser.runtime.lastError?.message ?? 'unknown',
        reconnectAttempt: reconnectAttemptRef.current,
      });
      if (portRef.current === port) portRef.current = null;
      setConnection('lost');
      if (disconnectNoticeTimerRef.current !== null) {
        window.clearTimeout(disconnectNoticeTimerRef.current);
      }
      disconnectNoticeTimerRef.current = window.setTimeout(() => {
        disconnectNoticeTimerRef.current = null;
        setShowDisconnectNotice(true);
      }, 1200);
      setBusy(false);
      failModelRequests('与后台的连接已断开，请重试。');
      failCaptureRequests('与后台的连接已断开，请重试。');
      failPickRequests('与后台的连接已断开，请重试。');
      scheduleReconnect();
    };

    port.onMessage.addListener(onMessage);
    port.onDisconnect.addListener(onDisconnect);
    port.postMessage({ type: 'hello' } satisfies UiToBg);

    return () => {
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(onDisconnect);
      cancelReconnect();
      failModelRequests('与后台的连接已断开，请重试。');
      failCaptureRequests('与后台的连接已断开，请重试。');
      failPickRequests('与后台的连接已断开，请重试。');
      port.disconnect();
    };
  }, [
    applyMessage,
    cancelReconnect,
    connectAttempt,
    failCaptureRequests,
    failModelRequests,
    failPickRequests,
    scheduleReconnect,
  ]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // 打开侧边栏时的默认页：每次挂载只应用一次，保存设置时不重复触发。
  // biome-ignore lint/correctness/useExhaustiveDependencies: openSessions / newThread 是组件内函数声明，重跑会绕过「只应用一次」的守卫
  useEffect(() => {
    if (connection !== 'ready' || !uiSettings || startupAppliedRef.current) return;
    startupAppliedRef.current = true;
    if (uiSettings.startupView === 'history') {
      openSessions();
      return;
    }
    if (uiSettings.startupView === 'new' && !recovery && !busy && items.length > 0) newThread();
  }, [connection, uiSettings, busy, items.length, recovery]);

  // 输入框的 `/` 引用要随时有列表，所以连接建立后先拉一次；后续由设置页的刷新兜住。
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshSkills 是组件内函数声明，只在连接建立时拉一次
  useEffect(() => {
    if (connection !== 'ready') return;
    refreshSkills();
  }, [connection]);

  useEffect(() => {
    if (!debugModeEnabled()) return;
    const sync = () => {
      const parsed = parseDebugHash(window.location.hash);
      setDebugOpen(parsed.open);
      setDebugRoute(parsed.route);
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  function closeDebug() {
    const { pathname, search } = window.location;
    window.history.replaceState(null, '', `${pathname}${search}`);
    setDebugOpen(false);
    setDebugRoute(DEBUG_DEFAULT_ROUTE);
  }

  function send(
    text: string,
    attachments: ImageAttachment[],
    files: FileAttachment[],
    skills: SkillRef[],
    elements: ElementAttachment[] = [],
  ) {
    if (!config) {
      openSettings();
      return;
    }
    const port = portRef.current;
    if (!port) {
      setToast('后台连接已断开，正在自动重连。');
      return;
    }
    port.postMessage({
      type: 'send',
      text,
      ...(skills.length > 0 ? { skills } : {}),
      ...(attachments.length > 0 ? { images: attachments } : {}),
      ...(elements.length > 0 ? { elements } : {}),
      ...(files.length > 0 ? { files } : {}),
    } satisfies UiToBg);
    forceFollow();
  }

  function stop() {
    if (!busy || stopping) return;
    setStopping(true);
    portRef.current?.postMessage({ type: 'abort' } satisfies UiToBg);
  }

  /**
   * 授权条里点了「允许并继续」：权限拿到后，用一条普通消息把那一轮续上。
   * 工具调用已经以 permission_missing 结束，没法从工具层重试；发一条新消息是最稳的续跑方式。
   */
  function grantChromePermission() {
    const label = BROWSER_PERMISSIONS.find((entry) => entry.id === chromePermission)?.label ?? '';
    setChromePermission(null);
    setToast(label ? `已允许「${label}」，继续执行` : '权限已允许，继续执行');
    send(
      label ? `已允许「${label}」权限，继续刚才的任务。` : '权限已允许，继续刚才的任务。',
      [],
      [],
      [],
    );
  }

  function compactContext() {
    portRef.current?.postMessage({ type: 'compact_context' } satisfies UiToBg);
  }

  const returnToLatest = useCallback(() => {
    scrollToBottom();
    window.requestAnimationFrame(() => {
      const composer = composerRef.current;
      if (!composer) return;
      composer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      composer
        .querySelector<HTMLElement>('[contenteditable="true"]')
        ?.focus({ preventScroll: true });
    });
  }, [scrollToBottom]);

  function respondInteraction(toolCallId: string, payload: InteractionResponsePayload) {
    portRef.current?.postMessage({
      type: 'respond_interaction',
      toolCallId,
      ...payload,
    } satisfies UiToBg);
  }

  const postBackground = useCallback((message: UiToBg): boolean => {
    const port = portRef.current;
    if (!port) return false;
    try {
      port.postMessage(message);
      return true;
    } catch {
      return false;
    }
  }, []);

  function newThread() {
    portRef.current?.postMessage({ type: 'new_thread' } satisfies UiToBg);
  }

  function openSettings() {
    setSettingsOpen(true);
    const port = portRef.current;
    if (!port) return;
    port.postMessage({ type: 'list_grants' } satisfies UiToBg);
    port.postMessage({ type: 'load_ui_settings' } satisfies UiToBg);
  }

  function openSessions() {
    setSessionsOpen(true);
    const port = portRef.current;
    if (!port) {
      setSessionsLoading(false);
      setToast('后台连接已断开，正在自动重连。');
      return;
    }
    setSessionsLoading(true);
    port.postMessage({ type: 'list_sessions' } satisfies UiToBg);
  }

  function openFiles() {
    setFilesOpen(true);
    setPreview(null);
    const port = portRef.current;
    if (!port) {
      setFilesLoading(false);
      setToast('后台连接已断开，正在自动重连。');
      return;
    }
    setFilesLoading(true);
    port.postMessage({ type: 'list_vfs', sessionId } satisfies UiToBg);
  }

  function loadOtherFiles() {
    const port = portRef.current;
    if (!port) return;
    setOthersLoading(true);
    port.postMessage({ type: 'list_vfs', sessionId, withOthers: true } satisfies UiToBg);
  }

  function previewFile(id: string, path: string) {
    const key = fileKey(id, path);
    if (preview?.key === key) {
      setPreview(null);
      return;
    }
    setPreview({ key, path, text: '', truncated: false, loading: true });
    portRef.current?.postMessage({ type: 'preview_vfs', sessionId: id, path } satisfies UiToBg);
  }

  function openFilePage(id: string, path: string) {
    openVfsPage(id, path);
  }

  function downloadFile(id: string, path: string) {
    portRef.current?.postMessage({ type: 'download_vfs', sessionId: id, path } satisfies UiToBg);
  }

  function exportFile(id: string, path: string, format: ExportInput['format']) {
    const port = portRef.current;
    if (!port) {
      setToast('后台连接已断开，正在自动重连。');
      return;
    }
    pendingExportRef.current = { key: fileKey(id, path), format };
    port.postMessage({ type: 'read_vfs_text', sessionId: id, path } satisfies UiToBg);
  }

  function clearWorkFiles(id: string) {
    const port = portRef.current;
    if (!port) {
      setToast('后台连接已断开，正在自动重连。');
      return;
    }
    port.postMessage({ type: 'clear_vfs_work', sessionId: id } satisfies UiToBg);
  }

  function deleteFile(id: string, path: string) {
    portRef.current?.postMessage({ type: 'delete_vfs', sessionId: id, path } satisfies UiToBg);
  }

  function refreshSkills() {
    const port = portRef.current;
    if (!port) {
      setSkillsLoading(false);
      setToast('后台连接已断开，正在自动重连。');
      return;
    }
    setSkillsLoading(true);
    requestSkills(port);
  }

  function readSkill(name: string) {
    setSkillDetail(null);
    setSkillError(null);
    setSkillDetailLoading(true);
    portRef.current?.postMessage({ type: 'read_skill', name } satisfies UiToBg);
  }

  function saveSkill(input: SkillDraftInput) {
    setSkillError(null);
    portRef.current?.postMessage({ type: 'save_skill', ...input } satisfies UiToBg);
  }

  function toggleSkill(name: string, enabled: boolean) {
    portRef.current?.postMessage({ type: 'toggle_skill', name, enabled } satisfies UiToBg);
  }

  function deleteSkill(name: string) {
    portRef.current?.postMessage({ type: 'delete_skill', name } satisfies UiToBg);
  }

  function refreshMemories() {
    const port = portRef.current;
    if (!port) {
      setMemoriesLoading(false);
      setToast('后台连接已断开，正在自动重连。');
      return;
    }
    setMemoriesLoading(true);
    requestMemories(port);
  }

  function saveMemory(input: MemoryDraftInput) {
    setMemoryError(null);
    portRef.current?.postMessage({ type: 'save_memory', ...input } satisfies UiToBg);
  }

  function deleteMemory(id: string) {
    portRef.current?.postMessage({ type: 'delete_memory', id } satisfies UiToBg);
  }

  function toggleMemory(id: string, patch: { pinned?: boolean; enabled?: boolean }) {
    portRef.current?.postMessage({ type: 'toggle_memory', id, ...patch } satisfies UiToBg);
  }

  function clearMemories() {
    portRef.current?.postMessage({ type: 'clear_memories' } satisfies UiToBg);
  }

  function organizeMemories() {
    setMemoryError(null);
    setMemoryNotice(null);
    setMemoryOrganizing(true);
    portRef.current?.postMessage({ type: 'organize_memories' } satisfies UiToBg);
  }

  function openFlowSheet() {
    setFlowError(null);
    setFlowSheetOpen(true);
  }

  function refreshFlows() {
    const port = portRef.current;
    if (!port) {
      setFlowsLoading(false);
      return;
    }
    setFlowsLoading(true);
    port.postMessage({ type: 'list_flows' } satisfies UiToBg);
  }

  function openFlowRun(id: string) {
    const port = portRef.current;
    if (!port) return;
    setFlowDetailLoading(true);
    setFlowError(null);
    port.postMessage({ type: 'read_flow', id } satisfies UiToBg);
  }

  function deleteFlowRun(id: string) {
    portRef.current?.postMessage({ type: 'delete_flow', id } satisfies UiToBg);
  }

  function refreshProfiles() {
    const port = portRef.current;
    if (!port) {
      setProfilesLoading(false);
      return;
    }
    setProfilesLoading(true);
    setProfileError(null);
    port.postMessage({ type: 'list_profiles' } satisfies UiToBg);
  }

  function readProfile(name: string) {
    const port = portRef.current;
    if (!port) return;
    setProfileDetail(null);
    setProfileDetailLoading(true);
    setProfileError(null);
    port.postMessage({ type: 'read_profile', name } satisfies UiToBg);
  }

  function deleteProfile(name: string) {
    portRef.current?.postMessage({ type: 'delete_profile', name } satisfies UiToBg);
  }

  function openSession(id: string) {
    portRef.current?.postMessage({ type: 'open_session', id } satisfies UiToBg);
    setSessionsOpen(false);
  }

  /** 分叉由后台落盘并切换会话：切完会收到 session_switched，UI 不需要自己拼记录。 */
  function forkSession(atItemId: string, include: boolean) {
    portRef.current?.postMessage({ type: 'fork_session', atItemId, include } satisfies UiToBg);
  }

  function renameSession(id: string, title: string) {
    portRef.current?.postMessage({ type: 'rename_session', id, title } satisfies UiToBg);
  }

  function deleteSession(id: string) {
    setSessionsLoading(true);
    portRef.current?.postMessage({ type: 'delete_session', id } satisfies UiToBg);
  }

  function saveConfig(next: ProviderConfig) {
    portRef.current?.postMessage({ type: 'save_config', config: next } satisfies UiToBg);
    setSettingsOpen(false);
  }

  function revokeGrant(key: GrantKey) {
    portRef.current?.postMessage({
      type: 'revoke_grant',
      origin: key.origin,
      toolName: key.toolName,
    } satisfies UiToBg);
  }

  function updateUiSettings(next: UiSettings) {
    setUiSettings(next);
    portRef.current?.postMessage({ type: 'save_ui_settings', settings: next } satisfies UiToBg);
  }

  function clearLocalData() {
    portRef.current?.postMessage({ type: 'clear_local_data' } satisfies UiToBg);
  }

  function reconnectNow() {
    cancelReconnect();
    reconnectAttemptRef.current = 0;
    setConnectAttempt((attempt) => attempt + 1);
  }

  // 卡片展开时整块盖住输入框；要先回答或点右上角收起，才能回到输入框发新消息（发了即按未回答处理）。
  const pendingInteractions = items.filter(
    (item): item is InteractionItem => item.kind === 'interaction' && item.status === 'pending',
  );
  const debugEnabled = debugModeEnabled();

  if (debugEnabled && debugOpen) {
    return (
      <DebugView
        route={debugRoute}
        onClose={closeDebug}
        sessionId={sessionId}
        itemCount={items.length}
      />
    );
  }

  const firstUserText =
    items
      .find((item) => item.kind === 'user')
      ?.text.replace(/\s+/g, ' ')
      .trim() ?? '';
  const threadTitle = firstUserText ? [...firstUserText].slice(0, 20).join('') : '新任务';
  const hasThread = items.length > 0;
  // 角标只数成果：抓取原文属于工作文件，不该让用户以为产出了那么多东西。
  const deliverableCount = files.filter(isDeliverableFile).length;

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-app text-ink">
      <Header
        connection={connection}
        hasThread={hasThread}
        busy={busy}
        title={threadTitle}
        fileCount={deliverableCount}
        scrolled={!hasThread && homeScrolled}
        onNewThread={newThread}
        onOpenTrace={() => setTraceOpen(true)}
        showTrace={debugEnabled}
        onOpenSessions={openSessions}
        onOpenFiles={openFiles}
        onOpenSettings={openSettings}
      />

      {connection !== 'ready' && showDisconnectNotice && (
        <div
          className={cn(
            'flex h-[30px] flex-shrink-0 items-center justify-between gap-2 border-b border-warning/20 bg-warning/[0.09] px-[13px] text-[12px] text-warning',
            !hasThread && 'absolute inset-x-0 top-[54px] z-20 bg-app/90 backdrop-blur',
          )}
        >
          与后台的连接已断开，正在自动重连…
          <button
            type="button"
            onClick={reconnectNow}
            className="font-semibold underline underline-offset-2"
          >
            立即重连
          </button>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        <main
          ref={viewportRef}
          className="h-full overflow-y-auto"
          onScroll={(event) => {
            if (hasThread) return;
            // 内容纸面滑到顶栏下方时才换成实色顶栏，避免白字压在纸色上。
            const sheet = event.currentTarget.querySelector<HTMLElement>('[data-home-sheet]');
            const threshold = (sheet?.offsetTop ?? 0) - 48;
            setHomeScrolled(event.currentTarget.scrollTop > threshold + 2);
          }}
        >
          <div
            aria-hidden={hasThread}
            inert={hasThread}
            className={cn('ph-home-layer', hasThread && 'ph-home-layer-hidden')}
          >
            <Home onPick={(text) => composerApi.current?.fill(text)} />
          </div>
          {hasThread && (
            <div className="ph-task-in">
              <MessageList
                items={items}
                busy={busy}
                contentRef={contentRef}
                progress={runProgress}
                contextRatio={context?.ratio ?? null}
                files={files}
                deleted={deletedPaths}
                onFork={forkSession}
                sessionId={sessionId}
              />
            </div>
          )}
        </main>
        {showButton && <ScrollToLatestButton onClick={returnToLatest} />}
      </div>

      <div
        ref={composerRef}
        className={cn(
          'z-20',
          hasThread
            ? 'relative flex-shrink-0'
            : 'absolute inset-x-0 top-[calc(var(--ph-home-hero-h)+14px)]',
        )}
      >
        <PendingDeck items={pendingInteractions} onRespond={respondInteraction} />
        {chromePermission ? (
          <ChromePermissionBanner
            permission={chromePermission}
            label={
              BROWSER_PERMISSIONS.find((entry) => entry.id === chromePermission)?.label ??
              chromePermission
            }
            onGranted={grantChromePermission}
            onDismiss={() => setChromePermission(null)}
          />
        ) : null}
        {flow && <FlowBar flow={flow} onOpen={openFlowSheet} />}
        {recovery && !busy && connection === 'ready' && (
          <RecoveryBar
            key={recovery.id}
            checkpoint={recovery}
            onChoose={(action) =>
              portRef.current?.postMessage({
                type: 'recover_run',
                id: recovery.id,
                action,
              } satisfies UiToBg)
            }
          />
        )}
        <TaskBoard tasks={tasks} running={busy && pendingInteractions.length === 0} />
        <Composer
          ref={composerApi}
          busy={busy && pendingInteractions.length === 0}
          stopping={stopping}
          configured={Boolean(config)}
          supportsImages={config?.supportsImages === true}
          skills={skills}
          onSend={send}
          onCapture={captureScreenshot}
          onPickElement={pickElement}
          onControlPick={controlPickElement}
          onStop={stop}
          onOpenSettings={openSettings}
          context={context}
          onCompact={compactContext}
        />
      </div>

      {debugEnabled && (
        <TraceSheet
          open={traceOpen}
          entries={trace}
          debugTrace={debugTrace}
          items={items}
          debugEnabled={debugEnabled}
          onClose={() => setTraceOpen(false)}
        />
      )}
      <FlowSheet
        open={flowSheetOpen}
        currentFlow={flow}
        flows={flows}
        flowsLoading={flowsLoading}
        detail={flowDetail}
        detailLoading={flowDetailLoading}
        error={flowError}
        onClose={() => setFlowSheetOpen(false)}
        onRefresh={refreshFlows}
        onOpenRun={openFlowRun}
        onDeleteRun={deleteFlowRun}
      />
      <SessionsSheet
        open={sessionsOpen}
        sessions={sessions}
        currentId={sessionId}
        loading={sessionsLoading}
        onClose={() => setSessionsOpen(false)}
        onOpen={openSession}
        onRename={renameSession}
        onDelete={deleteSession}
      />
      <FilesSheet
        open={filesOpen}
        currentId={sessionId}
        files={files}
        others={otherFiles}
        loading={filesLoading}
        othersLoading={othersLoading}
        preview={preview}
        onClose={() => setFilesOpen(false)}
        onLoadOthers={loadOtherFiles}
        onPreview={previewFile}
        onOpen={openFilePage}
        onDownload={downloadFile}
        onExport={exportFile}
        onDelete={deleteFile}
        onClearWork={clearWorkFiles}
        onOpenAll={openAllVfsPage}
      />
      {settingsOpen && (
        <div className="fixed inset-0 z-40 bg-app">
          <SettingsPage
            config={config}
            grants={grants}
            uiSettings={uiSettings}
            skills={skills}
            skillsLoading={skillsLoading}
            skillDetail={skillDetail}
            skillDetailLoading={skillDetailLoading}
            skillSavedTick={skillSavedTick}
            skillError={skillError}
            onRefreshSkills={refreshSkills}
            onReadSkill={readSkill}
            onSaveSkill={saveSkill}
            onToggleSkill={toggleSkill}
            onDeleteSkill={deleteSkill}
            profiles={profiles}
            profilesLoading={profilesLoading}
            profileDetail={profileDetail}
            profileDetailLoading={profileDetailLoading}
            profileError={profileError}
            onRefreshProfiles={refreshProfiles}
            onReadProfile={readProfile}
            onDeleteProfile={deleteProfile}
            memories={memories}
            memoriesLoading={memoriesLoading}
            memorySavedTick={memorySavedTick}
            memoryError={memoryError}
            memoryLogs={memoryLogs}
            memoryNotice={memoryNotice}
            memoryOrganizing={memoryOrganizing}
            onOrganizeMemories={organizeMemories}
            onRefreshMemories={refreshMemories}
            onSaveMemory={saveMemory}
            onDeleteMemory={deleteMemory}
            onToggleMemory={toggleMemory}
            onClearMemories={clearMemories}
            onClose={() => setSettingsOpen(false)}
            onSaveConfig={saveConfig}
            onListModels={requestModels}
            onRevokeGrant={revokeGrant}
            onSaveUiSettings={updateUiSettings}
            onClearLocalData={clearLocalData}
            onPostBackground={postBackground}
          />
        </div>
      )}
      <Toast message={toast} onDismiss={() => setToast(null)} />

      {debugEnabled && !debugOpen && (
        <DebugNotch
          onClick={() => {
            window.location.hash = debugHash(DEBUG_DEFAULT_ROUTE.id);
          }}
        />
      )}
    </div>
  );
}
