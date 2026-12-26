import { type Browser, browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { captureForComposer } from '@/lib/agent/capture';
import { loadGrants, parseGrantKeys, removeGrant } from '@/lib/agent/grants';
import { controlPickElement, pickElementForComposer } from '@/lib/agent/pick-element';
import { AgentSession } from '@/lib/agent/session';
import { handleBackupRequest, isBackupRequest } from '@/lib/backup/service';
import { resolveCustomHeaders } from '@/lib/config/custom-headers';
import { debugEnvConfig } from '@/lib/config/debug-env';
import { fetchOpenAIModels } from '@/lib/config/models';
import { loadConfig, saveConfig } from '@/lib/config/storage';
import { loadUiSettings, saveUiSettings } from '@/lib/config/ui-settings';
import { deleteFlowRun, listFlowRuns, readFlowRun } from '@/lib/flow/store';
import {
  type BgToUi,
  type MemoryView,
  PORT_NAME,
  type SkillView,
  type UiToBg,
  type VfsSessionView,
} from '@/lib/ipc/protocol';
import {
  clearMemories,
  deleteMemory,
  listMemories,
  listMemoryLogs,
  onMemoryLibraryChanged,
  saveMemory,
  setMemoryState,
} from '@/lib/memory/store';
import { MemoryError, type MemoryRecord } from '@/lib/memory/types';
import { listProfiles, readProfile, removeProfile } from '@/lib/profile/store';
import { clearAllSessions, listSessions } from '@/lib/sessions/store';
import {
  listSkills,
  onSkillLibraryChanged,
  readSkill,
  removeSkill,
  setSkillEnabled,
  writeSkill,
} from '@/lib/skills/store';
import { SKILL_TEMPLATES } from '@/lib/skills/templates';
import type { SkillDocument } from '@/lib/skills/types';
import { SkillError } from '@/lib/skills/types';
import { basename } from '@/lib/vfs/paths';
import {
  listDeletedPaths,
  listFiles,
  readBinaryFile,
  readTextFile,
  readTextRange,
  removeFile,
  statFile,
} from '@/lib/vfs/store';
import { isDeliverableFile } from '@/lib/vfs/types';

const PREVIEW_CHARS = 2_000;
const OTHERS_SESSION_LIMIT = 10;
const OTHERS_FILE_LIMIT = 20;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

/** 其他会话只在用户展开时查；每个会话最多带 20 个成果，避免一次扫全库。 */
async function collectOtherSessions(currentId: string | null): Promise<VfsSessionView[]> {
  const summaries = await listSessions();
  const groups: VfsSessionView[] = [];
  for (const summary of summaries) {
    if (summary.id === currentId) continue;
    if (groups.length >= OTHERS_SESSION_LIMIT) break;
    // 只看成果：抓取原文属于工作文件，翻别人的会话时更不该出现。
    const files = (await listFiles(summary.id, { limit: OTHERS_FILE_LIMIT })).filter(
      isDeliverableFile,
    );
    if (files.length === 0) continue;
    groups.push({
      sessionId: summary.id,
      title: summary.title,
      files: files.map((file) => ({
        path: file.path,
        mime: file.mime,
        bytes: file.bytes,
        updatedAt: file.updatedAt,
        source: file.source,
      })),
    });
  }
  return groups;
}

/**
 * 清理工作文件：只删 cache/ 下的东西，files/ 的成果一律保留。
 * listFiles 单次上限 200 条，按批循环（最多 5 批）直到没有可删的。
 */
async function clearWorkFiles(sessionId: string): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    const work = (await listFiles(sessionId, { limit: 200 })).filter(
      (file) => !isDeliverableFile(file),
    );
    if (work.length === 0) return;
    for (const file of work) await removeFile(sessionId, file.path);
  }
}

function skillView(skill: SkillDocument): SkillView {
  const template = SKILL_TEMPLATES.find((t) => t.name === skill.name);
  const templateCurrent =
    template &&
    template.title === skill.title &&
    template.description === skill.description &&
    template.flow === skill.flow &&
    template.body.replace(/\r\n/g, '\n').trim() === skill.body.replace(/\r\n/g, '\n').trim();
  return {
    templateCurrent,
    name: skill.name,
    title: skill.title,
    description: skill.description,
    ...(skill.flow ? { flow: skill.flow } : {}),
    enabled: skill.enabled,
    origin: skill.origin,
    updatedAt: skill.updatedAt,
  };
}

async function skillViews(): Promise<SkillView[]> {
  return (await listSkills()).map(skillView);
}

/** 技能写入的校验错误本身就是给用户看的文案，直接透传。 */
function skillFailure(error: unknown): string {
  if (error instanceof SkillError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

/** 记忆写入的校验错误同样直接展示给用户；其余错误原样透传。 */
function memoryFailure(error: unknown): string {
  if (error instanceof MemoryError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function memoryView(record: MemoryRecord): MemoryView {
  return {
    id: record.id,
    content: record.content,
    kind: record.kind,
    scope: record.scope,
    pinned: record.pinned,
    enabled: record.enabled,
    origin: record.origin,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastUsedAt: record.lastUsedAt,
    useCount: record.useCount,
    ...(record.auto ? { auto: record.auto } : {}),
    ...(record.disabledReason ? { disabledReason: record.disabledReason } : {}),
  };
}

async function memoryViews(): Promise<MemoryView[]> {
  return (await listMemories()).map(memoryView);
}

export default defineBackground(() => {
  const workerStartedAt = Date.now();
  let port: Browser.runtime.Port | null = null;

  const session = new AgentSession((message: BgToUi) => {
    if (!port) return;
    try {
      port.postMessage(message);
    } catch {
      port = null;
    }
  });

  // 技能库是全局面板资源：模型用 skill 工具、界面保存、以后的导入或同步都从 store 写入，
  // 统一在这里转成一次「重拉列表」。否则 `/` 菜单会停在打开面板时的旧快照上。
  onSkillLibraryChanged(() => {
    if (!port) return;
    try {
      port.postMessage({ type: 'skills_changed' } satisfies BgToUi);
    } catch {
      port = null;
    }
  });

  // 记忆库同理：模型用 memory 工具写入、界面保存/删除都从 store 走，统一转成一次重拉。
  onMemoryLibraryChanged(() => {
    if (!port) return;
    try {
      port.postMessage({ type: 'memories_changed' } satisfies BgToUi);
    } catch {
      port = null;
    }
  });

  const envConfig = debugEnvConfig();
  const configReady = loadConfig()
    .then((stored) => {
      // Debug 模式下 ENV 三要素齐全时优先；否则回退到页面保存的配置。
      const config = envConfig ?? stored;
      if (config) session.applyConfig(config);
    })
    .catch((error: unknown) => {
      console.error('[pagehand] failed to load config', error);
    });

  // 界面设置里的记忆开关、自动提炼与迭代上限：启动时同步一次，保存设置时再同步。
  function syncUiSettings(settings: Awaited<ReturnType<typeof loadUiSettings>>): void {
    session.setMemoryEnabled(settings.memoryEnabled);
    session.setMemoryAutoExtract(settings.memoryAutoExtract);
    session.setRunLimits({
      enabled: settings.iterationLimitEnabled,
      maxIterations: settings.maxIterations,
    });
  }

  loadUiSettings()
    .then((settings) => syncUiSettings(settings))
    .catch((error: unknown) => {
      console.error('[pagehand] failed to load ui settings', error);
    });

  function postToUi(message: BgToUi): void {
    if (!port) return;
    try {
      port.postMessage(message);
    } catch {
      port = null;
    }
  }

  async function refreshAfterRestore(): Promise<void> {
    await configReady;
    const stored = await loadConfig();
    const config = envConfig ?? stored;
    if (config) session.applyConfig(config);
    postToUi({ type: 'config', config });
    const settings = await loadUiSettings();
    syncUiSettings(settings);
    postToUi({ type: 'ui_settings', settings });
    postToUi({ type: 'sessions', sessions: await listSessions() });
  }

  const backupDeps = {
    emit: postToUi,
    beforeRestore: () => session.newSession(),
    afterRestore: refreshAfterRestore,
  };

  browser.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error: unknown) => console.error('[pagehand] failed to set panel behavior', error));

  async function handleMessage(message: UiToBg): Promise<void> {
    if (isBackupRequest(message)) {
      await handleBackupRequest(message, backupDeps);
      return;
    }
    switch (message.type) {
      case 'hello': {
        await configReady;
        try {
          await session.restore();
        } catch (error) {
          // 读历史失败不影响继续对话，降级成内存会话。
          const detail = error instanceof Error ? error.message : String(error);
          console.error('[pagehand] failed to restore session', detail);
        }
        port?.postMessage({
          type: 'ready',
          workerStartedAt,
          ...session.snapshot(),
        } satisfies BgToUi);
        return;
      }
      case 'send': {
        await session.send(
          message.text,
          message.images ?? [],
          message.files ?? [],
          message.skills ?? [],
          message.elements ?? [],
        );
        return;
      }
      case 'pick_element': {
        let result: Awaited<ReturnType<typeof pickElementForComposer>>;
        try {
          result = await pickElementForComposer();
        } catch (error) {
          result = {
            ok: false,
            error: `选元素失败：${error instanceof Error ? error.message : String(error)}`,
          };
        }
        if (port) {
          port.postMessage({
            type: 'element_picked',
            requestId: message.requestId,
            result,
          } satisfies BgToUi);
        }
        return;
      }
      case 'control_pick_element': {
        await controlPickElement(message.action);
        return;
      }
      case 'capture_screenshot': {
        let result: Awaited<ReturnType<typeof captureForComposer>>;
        try {
          result = await captureForComposer();
        } catch (error) {
          result = {
            ok: false,
            error: `截图失败：${error instanceof Error ? error.message : String(error)}`,
          };
        }
        if (port) {
          port.postMessage({
            type: 'screenshot_captured',
            requestId: message.requestId,
            result,
          } satisfies BgToUi);
        }
        return;
      }
      case 'recover_run':
        await session.recover(message.id, message.action);
        return;
      case 'abort': {
        session.abort();
        return;
      }
      case 'compact_context': {
        await session.compactContext();
        return;
      }
      case 'new_thread': {
        await session.newSession();
        return;
      }
      case 'list_sessions': {
        try {
          port?.postMessage({ type: 'sessions', sessions: await listSessions() } satisfies BgToUi);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({
            type: 'error',
            message: `读取历史会话失败：${detail}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'open_session': {
        await session.openSession(message.id);
        return;
      }
      case 'fork_session': {
        await session.forkSession(message.atItemId, message.include);
        return;
      }
      case 'rename_session': {
        await session.renameSession(message.id, message.title);
        return;
      }
      case 'delete_session': {
        await session.deleteSession(message.id);
        return;
      }
      case 'list_grants': {
        port?.postMessage({
          type: 'grants',
          grants: parseGrantKeys(await loadGrants()),
        } satisfies BgToUi);
        return;
      }
      case 'revoke_grant': {
        await removeGrant({ origin: message.origin, toolName: message.toolName });
        port?.postMessage({
          type: 'grants',
          grants: parseGrantKeys(await loadGrants()),
        } satisfies BgToUi);
        return;
      }
      case 'list_vfs': {
        try {
          const files = message.sessionId
            ? (await listFiles(message.sessionId, { limit: 200 })).map((file) => ({
                path: file.path,
                mime: file.mime,
                bytes: file.bytes,
                updatedAt: file.updatedAt,
                source: file.source,
                ...(file.previousPaths?.length ? { previousPaths: file.previousPaths } : {}),
              }))
            : [];
          const deleted = message.sessionId ? await listDeletedPaths(message.sessionId) : [];
          const others = message.withOthers
            ? await collectOtherSessions(message.sessionId)
            : undefined;
          port?.postMessage({
            type: 'vfs_files',
            sessionId: message.sessionId,
            files,
            ...(deleted.length > 0 ? { deleted } : {}),
            ...(others ? { others } : {}),
          } satisfies BgToUi);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({
            type: 'error',
            message: `读取会话文件失败：${detail}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'preview_vfs': {
        try {
          const range = await readTextRange(message.sessionId, message.path, 0, PREVIEW_CHARS);
          if (!range) {
            port?.postMessage({
              type: 'vfs_preview_error',
              sessionId: message.sessionId,
              path: message.path,
              message: '这个文件已经不在了，可能刚被删除。',
            } satisfies BgToUi);
            return;
          }
          port?.postMessage({
            type: 'vfs_preview',
            sessionId: message.sessionId,
            path: message.path,
            text: range.text,
            truncated: range.hasMore,
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'vfs_preview_error',
            sessionId: message.sessionId,
            path: message.path,
            message: error instanceof Error ? error.message : String(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'read_vfs_text': {
        try {
          const file = await readTextFile(message.sessionId, message.path);
          if (!file) {
            port?.postMessage({
              type: 'vfs_text_error',
              sessionId: message.sessionId,
              path: message.path,
              message: '这个文件已经不在了，可能刚被删除。',
            } satisfies BgToUi);
            return;
          }
          port?.postMessage({
            type: 'vfs_text',
            sessionId: message.sessionId,
            path: message.path,
            text: file.text,
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'vfs_text_error',
            sessionId: message.sessionId,
            path: message.path,
            message: error instanceof Error ? error.message : String(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'clear_vfs_work': {
        try {
          await clearWorkFiles(message.sessionId);
          port?.postMessage({
            type: 'vfs_changed',
            sessionId: message.sessionId,
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'error',
            message: `清理工作文件失败：${error instanceof Error ? error.message : String(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'download_vfs': {
        try {
          const info = await statFile(message.sessionId, message.path);
          if (!info) {
            port?.postMessage({
              type: 'vfs_download_error',
              message: '这个文件已经不在了，可能刚被删除。',
            } satisfies BgToUi);
            return;
          }
          if (info.kind === 'binary') {
            const binary = await readBinaryFile(message.sessionId, message.path);
            if (!binary) {
              port?.postMessage({
                type: 'vfs_download_error',
                message: '这个文件已经不在了，可能刚被删除。',
              } satisfies BgToUi);
              return;
            }
            port?.postMessage({
              type: 'vfs_download',
              name: basename(message.path),
              mime: info.mime,
              base64: binary.data,
            } satisfies BgToUi);
            return;
          }
          const text = await readTextFile(message.sessionId, message.path);
          if (!text) {
            port?.postMessage({
              type: 'vfs_download_error',
              message: '这个文件已经不在了，可能刚被删除。',
            } satisfies BgToUi);
            return;
          }
          port?.postMessage({
            type: 'vfs_download',
            name: basename(message.path),
            mime: info.mime,
            base64: bytesToBase64(new TextEncoder().encode(text.text)),
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'vfs_download_error',
            message: error instanceof Error ? error.message : String(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'delete_vfs': {
        try {
          const removed = await removeFile(message.sessionId, message.path);
          port?.postMessage({
            type: 'vfs_deleted',
            sessionId: message.sessionId,
            path: message.path,
            ok: removed,
            ...(removed ? {} : { message: '这个文件已经不在了。' }),
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'vfs_deleted',
            sessionId: message.sessionId,
            path: message.path,
            ok: false,
            message: error instanceof Error ? error.message : String(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'list_skills': {
        try {
          port?.postMessage({ type: 'skills', skills: await skillViews() } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'skill_error',
            action: 'list',
            message: `读取技能失败：${skillFailure(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'read_skill': {
        try {
          const skill = await readSkill(message.name);
          if (!skill) {
            port?.postMessage({
              type: 'skill_error',
              action: 'read',
              message: '这个技能已经不在了，可能刚被删除。',
            } satisfies BgToUi);
            return;
          }
          port?.postMessage({
            type: 'skill_text',
            skill: { ...skillView(skill), body: skill.body },
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'skill_error',
            action: 'read',
            message: `读取技能失败：${skillFailure(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'save_skill': {
        try {
          const existing = await readSkill(message.name);
          if (existing && message.overwrite !== true) {
            port?.postMessage({
              type: 'skill_error',
              action: 'save',
              message: `已经有同名技能「${existing.title}」。要覆盖请在编辑里确认，或换一个名字。`,
            } satisfies BgToUi);
            return;
          }
          const result = await writeSkill({
            name: message.name,
            title: message.title,
            description: message.description,
            body: message.body,
            flow: message.flow,
            origin: 'user',
            session: '',
          });
          port?.postMessage({
            type: 'skill_saved',
            name: message.name,
            created: result.created,
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'skill_error',
            action: 'save',
            message: skillFailure(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'toggle_skill': {
        try {
          await setSkillEnabled(message.name, message.enabled);
        } catch (error) {
          port?.postMessage({
            type: 'skill_error',
            action: 'toggle',
            message: skillFailure(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'delete_skill': {
        try {
          const removed = await removeSkill(message.name);
          if (!removed) {
            port?.postMessage({
              type: 'skill_error',
              action: 'delete',
              message: '这个技能已经不在了，可能刚被删除。',
            } satisfies BgToUi);
            return;
          }
        } catch (error) {
          port?.postMessage({
            type: 'skill_error',
            action: 'delete',
            message: skillFailure(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'list_flows': {
        try {
          port?.postMessage({
            type: 'flows',
            flows: await listFlowRuns(),
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'flow_error',
            message: `读取流程记录失败：${error instanceof Error ? error.message : String(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'read_flow': {
        try {
          port?.postMessage({
            type: 'flow_detail',
            flow: await readFlowRun(message.id),
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'flow_error',
            message: `读取流程详情失败：${error instanceof Error ? error.message : String(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'delete_flow': {
        try {
          await deleteFlowRun(message.id);
          session.flowRunDeleted(message.id);
          port?.postMessage({
            type: 'flows',
            flows: await listFlowRuns(),
          } satisfies BgToUi);
          port?.postMessage({ type: 'flow_detail', flow: null } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'flow_error',
            message: `删除流程记录失败：${error instanceof Error ? error.message : String(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'list_profiles': {
        try {
          port?.postMessage({
            type: 'profiles',
            profiles: await listProfiles(),
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'profile_error',
            message: `读取档案失败：${error instanceof Error ? error.message : String(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'read_profile': {
        try {
          port?.postMessage({
            type: 'profile_text',
            profile: await readProfile(message.name),
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'profile_error',
            message: `读取档案失败：${error instanceof Error ? error.message : String(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'delete_profile': {
        try {
          const removed = await removeProfile(message.name);
          if (!removed) {
            port?.postMessage({
              type: 'profile_error',
              message: '这份档案已经不在了，可能刚被删除。',
            } satisfies BgToUi);
          }
          port?.postMessage({
            type: 'profiles',
            profiles: await listProfiles(),
          } satisfies BgToUi);
          port?.postMessage({ type: 'profile_text', profile: null } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'profile_error',
            message: `删除档案失败：${error instanceof Error ? error.message : String(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'list_memories': {
        try {
          port?.postMessage({ type: 'memories', memories: await memoryViews() } satisfies BgToUi);
          port?.postMessage({
            type: 'memory_logs',
            logs: await listMemoryLogs(5),
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'memory_error',
            action: 'list',
            message: `读取记忆失败：${memoryFailure(error)}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'organize_memories': {
        const result = await session.organizeMemories();
        if (result.ok) {
          port?.postMessage({
            type: 'memory_organize_result',
            message: result.message,
            log: result.log,
          } satisfies BgToUi);
        } else {
          port?.postMessage({
            type: 'memory_error',
            action: 'organize',
            message: result.message,
          } satisfies BgToUi);
        }
        return;
      }
      case 'save_memory': {
        try {
          const result = await saveMemory({
            ...(message.id ? { id: message.id } : {}),
            content: message.content,
            ...(message.kind ? { kind: message.kind } : {}),
            ...(message.scope ? { scope: message.scope } : {}),
            ...(message.pinned !== undefined ? { pinned: message.pinned } : {}),
            origin: 'user',
            source: null,
          });
          port?.postMessage({
            type: 'memory_saved',
            id: result.record.id,
            created: result.created,
          } satisfies BgToUi);
        } catch (error) {
          port?.postMessage({
            type: 'memory_error',
            action: 'save',
            message: memoryFailure(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'delete_memory': {
        try {
          const removed = await deleteMemory(message.id);
          if (!removed) {
            port?.postMessage({
              type: 'memory_error',
              action: 'delete',
              message: '这条记忆已经不在了，可能刚被删除。',
            } satisfies BgToUi);
          }
        } catch (error) {
          port?.postMessage({
            type: 'memory_error',
            action: 'delete',
            message: memoryFailure(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'toggle_memory': {
        try {
          await setMemoryState(message.id, {
            ...(message.pinned !== undefined ? { pinned: message.pinned } : {}),
            ...(message.enabled !== undefined ? { enabled: message.enabled } : {}),
          });
        } catch (error) {
          port?.postMessage({
            type: 'memory_error',
            action: 'toggle',
            message: memoryFailure(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'clear_memories': {
        try {
          await clearMemories();
        } catch (error) {
          port?.postMessage({
            type: 'memory_error',
            action: 'clear',
            message: memoryFailure(error),
          } satisfies BgToUi);
        }
        return;
      }
      case 'load_ui_settings': {
        port?.postMessage({
          type: 'ui_settings',
          settings: await loadUiSettings(),
        } satisfies BgToUi);
        return;
      }
      case 'save_ui_settings': {
        const settings = await saveUiSettings(message.settings);
        syncUiSettings(settings);
        port?.postMessage({
          type: 'ui_settings',
          settings,
        } satisfies BgToUi);
        return;
      }
      case 'clear_local_data': {
        try {
          // 先停下当前轮再清库：运行中的一轮收尾时还会落盘，反过来会把刚删掉的会话写回来。
          await session.newSession();
          await clearAllSessions();
          port?.postMessage({ type: 'local_data_cleared' } satisfies BgToUi);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({
            type: 'error',
            message: `清除本地数据失败：${detail}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'respond_interaction': {
        session.respondInteraction(message);
        return;
      }
      case 'list_models': {
        try {
          const customHeaders = resolveCustomHeaders(message.headers);
          const models = await fetchOpenAIModels(message.baseUrl, message.apiKey, customHeaders);
          port?.postMessage({
            type: 'models',
            requestId: message.requestId,
            models,
          } satisfies BgToUi);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({
            type: 'models_error',
            requestId: message.requestId,
            message: detail,
          } satisfies BgToUi);
        }
        return;
      }
      case 'save_config': {
        try {
          const saved = await saveConfig(message.config);
          await session.newSession();
          session.applyConfig(saved);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({ type: 'error', message: `保存配置失败：${detail}` } satisfies BgToUi);
        }
        return;
      }
    }
  }

  // 独立文件页（vfs.html）改名 / 删除后走这条消息，让侧边栏重新拉清单：
  // 回答里的文件链接是按「当前清单」渲染的，不刷新就会指回旧路径。
  browser.runtime.onMessage.addListener((message: unknown) => {
    if (!message || typeof message !== 'object') return;
    const record = message as { type?: unknown; sessionId?: unknown };
    if (record.type !== 'vfs_mutated') return;
    port?.postMessage({
      type: 'vfs_changed',
      sessionId: typeof record.sessionId === 'string' ? record.sessionId : null,
    } satisfies BgToUi);
  });

  browser.runtime.onConnect.addListener((incoming) => {
    if (incoming.name !== PORT_NAME) return;

    port = incoming;
    incoming.onMessage.addListener((raw: unknown) => {
      void handleMessage(raw as UiToBg);
    });
    incoming.onDisconnect.addListener(() => {
      if (port === incoming) port = null;
    });
  });
});
