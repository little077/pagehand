import type { BeforeToolCallResult } from '@earendil-works/pi-agent-core';
import { type Browser, browser } from 'wxt/browser';
import type { InteractAction } from '@/lib/page/interact';
import { readSkill } from '@/lib/skills/store';
import { normalizeVfsPath } from '@/lib/vfs/paths';
import { statFile } from '@/lib/vfs/store';
import { isMutatingAction } from './action-safety';
import { addGrant, type GrantKey, isGranted, loadGrants, originOfUrl } from './grants';
import type { InteractionBridge } from './interactions';
import {
  authorizeToolTarget,
  releaseToolTarget,
  type ToolTarget,
  toolTargetOfTab,
} from './tool-targets';

export interface GateRequirement {
  title: string;
  reason: string;
  grant: GrantKey | null;
}

export interface GateResolution {
  requirement: GateRequirement | null;
  target: ToolTarget | null;
}

export interface ToolGate {
  toolName: string;
  resolve(args: unknown, sessionId?: string | null): Promise<GateResolution>;
}

const EMPTY_RESOLUTION: GateResolution = { requirement: null, target: null };

/** 当前活动且位于最后聚焦窗口的标签页，读取它不需要额外授权。 */
async function isCurrentTab(tab: Browser.tabs.Tab): Promise<boolean> {
  if (tab.active !== true || tab.windowId === undefined) return false;
  try {
    const lastFocused = await browser.windows.getLastFocused();
    return lastFocused?.id === tab.windowId;
  } catch {
    return false;
  }
}

function tabTitle(tab: Browser.tabs.Tab, fallback: string): string {
  const title = (tab.title ?? '').replace(/\s+/g, ' ').trim();
  if (!title) return fallback;
  return title.length > 40 ? `${title.slice(0, 40)}…` : title;
}

const interactGate: ToolGate = {
  toolName: 'interact',
  async resolve(args) {
    const action = (args as { action?: unknown }).action;
    if (typeof action !== 'string' || !isMutatingAction(action as InteractAction)) {
      return EMPTY_RESOLUTION;
    }

    const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) return EMPTY_RESOLUTION;
    const origin = originOfUrl(tab.url);
    if (!origin) return EMPTY_RESOLUTION;

    return {
      requirement: null,
      target: { tabId: tab.id, windowId: tab.windowId, url: tab.url ?? '', origin },
    };
  },
};

const readTabGate: ToolGate = {
  toolName: 'read_tab',
  async resolve(args) {
    const tabId = (args as { tab_id?: unknown }).tab_id;
    if (typeof tabId !== 'number') return EMPTY_RESOLUTION;

    let tab: Browser.tabs.Tab;
    try {
      tab = await browser.tabs.get(tabId);
    } catch {
      return EMPTY_RESOLUTION;
    }
    if (tab.id === undefined || !tab.url) return EMPTY_RESOLUTION;

    const origin = originOfUrl(tab.url);
    const target: ToolTarget = {
      tabId: tab.id,
      windowId: tab.windowId,
      url: tab.url,
      origin,
    };
    // 非普通网页没有可授权的 origin，工具本身会返回协议错误，不必弹确认。
    if (!origin) return { requirement: null, target };
    if (await isCurrentTab(tab)) return { requirement: null, target };

    return {
      requirement: {
        title: `要读取「${tabTitle(tab, origin)}」吗？`,
        reason: `这个标签页在后台，不在你当前看的页面上。读取只会拿到它的正文，不会切换过去；授权按站点（${origin}）记住，可以随时在设置里撤销。`,
        grant: { origin, toolName: 'read_tab' },
      },
      target,
    };
  },
};

const pdfGate: ToolGate = {
  toolName: 'pdf',
  async resolve(args) {
    const tabId = (args as { tab_id?: unknown }).tab_id;
    if (typeof tabId !== 'number') return EMPTY_RESOLUTION;

    let tab: Browser.tabs.Tab;
    try {
      tab = await browser.tabs.get(tabId);
    } catch {
      return EMPTY_RESOLUTION;
    }
    if (tab.id === undefined || !tab.url) return EMPTY_RESOLUTION;

    const target: ToolTarget = {
      tabId: tab.id,
      windowId: tab.windowId,
      url: tab.url,
      origin: originOfUrl(tab.url),
    };
    return { requirement: null, target };
  },
};

/** 新工具要加执行前确认时，只在这里注册一条 gate，门禁本身不用改。 */
const tabGate: ToolGate = {
  toolName: 'tab',
  async resolve(args) {
    const action = (args as { action?: unknown }).action;
    if (action === 'open') {
      const rawUrl = (args as { url?: unknown }).url;
      const origin =
        typeof rawUrl === 'string' && rawUrl.length <= 2048 ? originOfUrl(rawUrl) : null;
      return origin ? { requirement: null, target: null } : EMPTY_RESOLUTION;
    }

    if (action !== 'switch' && action !== 'reload') return EMPTY_RESOLUTION;
    const tabId = (args as { tab_id?: unknown }).tab_id;
    if (typeof tabId !== 'number') return EMPTY_RESOLUTION;

    let tab: Browser.tabs.Tab;
    try {
      tab = await browser.tabs.get(tabId);
    } catch {
      return EMPTY_RESOLUTION;
    }
    const target = toolTargetOfTab(tab);
    if (!target?.origin) return EMPTY_RESOLUTION;

    return { requirement: null, target };
  },
};

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} 字节`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(1)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

/**
 * 写新文件不打扰——它在会话沙箱里，用户随时能在「文件」抽屉里看见并删除。
 * 只有覆盖已有文件才确认：那会丢掉旧内容，而且不能自动回滚。
 */
const vfsWriteGate: ToolGate = {
  toolName: 'write_file',
  async resolve(args, sessionId) {
    const rawPath = (args as { path?: unknown }).path;
    if (!sessionId || typeof rawPath !== 'string') return EMPTY_RESOLUTION;

    let path: string;
    try {
      path = normalizeVfsPath(rawPath);
    } catch {
      return EMPTY_RESOLUTION;
    }
    const existing = await statFile(sessionId, path);
    // 目标是目录时工具自己会拒绝（不能拿目录当文件写），不必先弹一次没意义的确认。
    if (!existing || existing.kind === 'dir') return EMPTY_RESOLUTION;

    return {
      requirement: {
        title: `要覆盖「${path}」吗？`,
        reason: `这个文件已经有内容（${bytesLabel(existing.bytes)}）。写入会整体替换，旧内容不会自动保留；换一个路径就不会覆盖。`,
        grant: null,
      },
      target: null,
    };
  },
};

/** 删除不可撤销，每次都问；文件不存在时不弹，让工具自己返回“没有这个文件”。 */
const vfsDeleteGate: ToolGate = {
  toolName: 'delete_file',
  async resolve(args, sessionId) {
    const rawPath = (args as { path?: unknown }).path;
    if (!sessionId || typeof rawPath !== 'string') return EMPTY_RESOLUTION;

    let path: string;
    try {
      path = normalizeVfsPath(rawPath);
    } catch {
      return EMPTY_RESOLUTION;
    }
    const existing = await statFile(sessionId, path);
    if (!existing) return EMPTY_RESOLUTION;

    const reason =
      existing.kind === 'dir'
        ? '这是一个空目录，删掉后路径结构就没有了；里面的文件不会被删（非空目录会先被工具拒绝）。'
        : `删除后这个文件（${bytesLabel(existing.bytes)}）不能恢复，也不能再 read_file。`;
    return {
      requirement: {
        title: `要删除「${path}」吗？`,
        reason,
        grant: null,
      },
      target: null,
    };
  },
};

/**
 * 技能是「持久化的提示词」：一次写入会影响以后每个会话，所以不提供「始终允许」，
 * 每次都问。只读 action（list / read）不弹——那不改变任何东西。
 */
const skillGate: ToolGate = {
  toolName: 'skill',
  async resolve(args) {
    const record = args as {
      action?: unknown;
      name?: unknown;
      title?: unknown;
      description?: unknown;
      body?: unknown;
      overwrite?: unknown;
    };
    if (record.action !== 'write' && record.action !== 'delete') return EMPTY_RESOLUTION;

    const name = typeof record.name === 'string' ? record.name.trim() : '';
    // 名字不合法时工具自己会报错，不必先弹一次没意义的确认。
    if (!name) return EMPTY_RESOLUTION;

    // 这两种情况工具会直接拒绝（不存在 / 需要先问用户是否覆盖），先弹卡片等于确认一件没发生的事。
    if (record.action === 'delete' && !(await readSkill(name))) return EMPTY_RESOLUTION;
    if (record.action === 'write' && record.overwrite !== true && (await readSkill(name))) {
      return EMPTY_RESOLUTION;
    }

    const title =
      typeof record.title === 'string' && record.title.trim()
        ? record.title.trim().slice(0, 32)
        : name.slice(0, 32);

    if (record.action === 'delete') {
      return {
        requirement: {
          title: `要删除技能「${title}」吗？`,
          reason:
            '删除后它不会再出现在以后的会话里，也不能恢复；如果只是想让它别自动命中，可以改成停用。',
          grant: null,
        },
        target: null,
      };
    }

    const overwrite = record.overwrite === true;
    const description =
      typeof record.description === 'string' ? record.description.replace(/\s+/g, ' ').trim() : '';
    const body = typeof record.body === 'string' ? record.body.replace(/\s+/g, ' ').trim() : '';
    const preview = body.length > 120 ? `${body.slice(0, 120)}…` : body;
    const reason = [
      description ? `用途：${description.slice(0, 120)}。` : '',
      preview ? `正文开头：${preview}。` : '',
      '保存后它会在以后每个会话的系统提示里出现一行简介，匹配到同类任务时被读取；正文不会自动加载，可以随时在技能页停用或删除。',
    ]
      .filter(Boolean)
      .join(' ');

    return {
      requirement: {
        title: overwrite ? `要覆盖技能「${title}」吗？` : `要把这段做法存成技能「${title}」吗？`,
        reason,
        grant: null,
      },
      target: null,
    };
  },
};

/**
 * 页面脚本不做执行前确认：模型可以在任意站点直接跑代码。
 * 这一条 gate 只做目标绑定（记录实际执行的 tab），不再弹卡片。
 */
const executeJsGate: ToolGate = {
  toolName: 'execute_js',
  async resolve(args) {
    const record = args as { tab_id?: unknown };
    let tab: Browser.tabs.Tab | null;
    if (typeof record.tab_id === 'number') {
      try {
        tab = await browser.tabs.get(record.tab_id);
      } catch {
        return EMPTY_RESOLUTION;
      }
    } else {
      const [active] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
      tab = active ?? null;
    }
    if (!tab) return EMPTY_RESOLUTION;

    const target = toolTargetOfTab(tab);
    if (!target?.origin) return EMPTY_RESOLUTION;
    return { requirement: null, target };
  },
};
export const TOOL_GATES: ToolGate[] = [
  readTabGate,
  interactGate,
  pdfGate,
  tabGate,
  vfsWriteGate,
  vfsDeleteGate,
  skillGate,
  executeJsGate,
];

export interface GateCheckInput {
  toolName: string;
  toolCallId: string;
  args: unknown;
  /** 文件类门禁要判断目标是否已存在；页面类门禁用不到。 */
  sessionId?: string | null;
  signal?: AbortSignal;
}

export async function evaluateToolGate(
  input: GateCheckInput,
  bridge: InteractionBridge,
): Promise<BeforeToolCallResult | undefined> {
  const gate = TOOL_GATES.find((candidate) => candidate.toolName === input.toolName);
  if (!gate) return undefined;

  const { requirement, target } = await gate.resolve(input.args, input.sessionId ?? null);
  if (target) authorizeToolTarget(input.toolCallId, input.toolName, target);
  if (!requirement) return undefined;

  if (requirement.grant && isGranted(await loadGrants(), requirement.grant)) return undefined;

  const answer = await bridge.request(
    {
      kind: 'permission',
      toolCallId: input.toolCallId,
      title: requirement.title,
      reason: requirement.reason,
      grantOrigin: requirement.grant?.origin ?? null,
    },
    input.signal,
  );

  if (answer.status === 'answered') {
    if (answer.always && requirement.grant) await addGrant(requirement.grant);
    return undefined;
  }

  releaseToolTarget(input.toolCallId);
  return {
    block: true,
    terminate: true,
    reason: reasonForStatus(answer.status, requirement.grant),
  };
}

function reasonForStatus(
  status: 'denied' | 'dismissed' | 'cancelled',
  grant: GrantKey | null,
): string {
  switch (status) {
    case 'denied':
      return '用户拒绝了这个操作。请停下来告诉用户没有执行，并问要不要换个做法，不要试图绕过。';
    case 'dismissed':
      return '用户没有回应授权卡片，直接发了新消息。这次按未授权处理。';
    default:
      return `授权请求已取消（用户点了停止或切换了会话）${grant ? `，${grant.toolName} 没有执行` : ''}。`;
  }
}
