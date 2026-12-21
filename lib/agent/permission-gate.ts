import type { BeforeToolCallResult } from '@earendil-works/pi-agent-core';
import { type Browser, browser } from 'wxt/browser';
import { shortenMemoryContent, validateMemoryDraft } from '@/lib/memory/retrieve';
import { findMemoryByContent, readMemory } from '@/lib/memory/store';
import type { InteractAction } from '@/lib/page/interact';
import { readProfile } from '@/lib/profile/store';
import { readSkill } from '@/lib/skills/store';
import { describeCall } from '@/lib/tools/chrome-api-format';
import {
  BATCH_METHOD,
  type ChromeNamespace,
  isChromeNamespace,
  isWriteCall,
  readOps,
} from '@/lib/tools/chrome-api-whitelist';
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
 * 记忆是跨会话持久化的提示词：write / delete 每次确认，不给「始终允许」。
 * 工具自己会拒绝的输入（空内容、超长、敏感信息、非法范围、重复但没带 overwrite）不弹卡片。
 */
const memoryGate: ToolGate = {
  toolName: 'memory',
  async resolve(args) {
    const record = args as {
      action?: unknown;
      id?: unknown;
      content?: unknown;
      kind?: unknown;
      scope?: unknown;
      pinned?: unknown;
      overwrite?: unknown;
    };
    if (record.action !== 'write' && record.action !== 'delete') return EMPTY_RESOLUTION;

    if (record.action === 'delete') {
      const id = typeof record.id === 'string' ? record.id.trim() : '';
      if (!id) return EMPTY_RESOLUTION;
      const existing = await readMemory(id);
      if (!existing) return EMPTY_RESOLUTION;
      return {
        requirement: {
          title: '要删除这条记忆吗？',
          reason: `内容：${shortenMemoryContent(existing.content, 120)}（范围 ${existing.scope}）。删除后不能恢复，以后的会话不会再看到它。`,
          grant: null,
        },
        target: null,
      };
    }

    let draft: ReturnType<typeof validateMemoryDraft>;
    try {
      draft = validateMemoryDraft(record);
    } catch {
      // 空内容、敏感信息、超长、非法范围都由工具自己返回可行动的错误。
      return EMPTY_RESOLUTION;
    }

    const overwrite = record.overwrite === true;
    let duplicate = null;
    try {
      duplicate = await findMemoryByContent(draft.content);
    } catch {
      duplicate = null;
    }
    if (duplicate && !overwrite) return EMPTY_RESOLUTION;

    const pinned =
      typeof record.pinned === 'boolean' ? record.pinned : (duplicate?.pinned ?? false);
    const scopeText =
      draft.scope === 'global' ? '所有网站' : `仅 ${draft.scope.slice('site:'.length)}`;
    const pinnedNote = pinned
      ? '会放进系统提示的常驻段。'
      : '不会常驻系统提示，需要时由 Agent 检索。';

    return {
      requirement: {
        title: overwrite ? '要更新这条记忆吗？' : '要记住这条信息吗？',
        reason: [
          `内容：${shortenMemoryContent(draft.content, 120)}。`,
          `范围：${scopeText}；${pinnedNote}`,
          '记忆保存在本机，以后会随请求发给你配置的模型；可以随时在设置页「记忆」里修改或删除。',
        ].join(' '),
        grant: null,
      },
      target: null,
    };
  },
};

/**
 * 档案是跨会话长期保存的用户资料：write / delete 每次确认，不给「始终允许」。
 * 工具自己会拒绝的输入（缺 name、非法名字）不弹卡片。
 */
const profileGate: ToolGate = {
  toolName: 'profile',
  async resolve(args) {
    const record = args as { action?: unknown; name?: unknown; content?: unknown };
    if (record.action !== 'write' && record.action !== 'delete') return EMPTY_RESOLUTION;
    const name = typeof record.name === 'string' ? record.name.trim() : '';
    if (!name) return EMPTY_RESOLUTION;

    if (record.action === 'delete') {
      const existing = await readProfile(name);
      if (!existing) return EMPTY_RESOLUTION;
      return {
        requirement: {
          title: `要删除档案「${name}」吗？`,
          reason: `这份档案有 ${existing.content.length} 字（更新于 ${new Date(existing.updatedAt).toLocaleString('zh-CN')}）。删除后不能恢复，以后的新会话读不到它。`,
          grant: null,
        },
        target: null,
      };
    }

    const content = typeof record.content === 'string' ? record.content.trim() : '';
    if (!content || [...content].length > 12_000) return EMPTY_RESOLUTION;
    const flat = content.replace(/\s+/g, ' ');
    const preview = flat.length > 120 ? `${flat.slice(0, 120)}…` : flat;
    const existed = (await readProfile(name)) !== null;
    return {
      requirement: {
        title: existed ? `要覆盖档案「${name}」吗？` : `要保存档案「${name}」吗？`,
        reason: `内容摘要：${preview}。档案保存在本机，以后的新会话可以读取；它会随请求发给你配置的模型，可以随时在设置页「档案」里查看或删除。`,
        grant: null,
      },
      target: null,
    };
  },
};

/** 通用脚本可能用登录态写入站点，不能复用站点授权或依赖模型自报只读。 */
const executeJsGate: ToolGate = {
  toolName: 'execute_js',
  async resolve(args) {
    const record = args as { tab_id?: unknown; code?: unknown; label?: unknown };
    if (typeof record.code !== 'string' || !record.code.trim()) return EMPTY_RESOLUTION;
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
    const label = shortTitle(record.label);
    return {
      requirement: {
        title: '允许本次运行页面脚本吗？',
        reason: `目标站点 ${target.origin}（标签页 ${target.tabId}）。脚本可读写网页、使用你的登录身份发起请求。仅本次有效，可在工具步骤的参数中查看代码。${label ? `模型说明「${label}」` : ''}`,
        grant: null,
      },
      target: { ...target, script: record.code },
    };
  },
};
function asStringList(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string');
  return [];
}

function shortTitle(value: unknown): string {
  const raw = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return raw.length > 32 ? `${raw.slice(0, 32)}…` : raw;
}

async function bookmarkTitles(ids: readonly string[]): Promise<string[]> {
  const api = (
    browser as unknown as {
      bookmarks?: { get(ids: string[]): Promise<Array<{ title?: string }>> };
    }
  ).bookmarks;
  if (!api) return [];
  const titles: string[] = [];
  for (const id of ids.slice(0, 3)) {
    try {
      const nodes = await api.get([id]);
      const title = shortTitle(nodes[0]?.title);
      if (title) titles.push(title);
    } catch {
      // 目标不存在时工具自己会报 not_found，不必先为一个不存在的 id 弹卡片。
    }
  }
  return titles;
}

async function downloadFilename(id: number): Promise<string> {
  const api = (
    browser as unknown as {
      downloads?: {
        search(query: { id: number }): Promise<Array<{ filename?: string; url?: string }>>;
      };
    }
  ).downloads;
  if (!api) return '';
  try {
    const items = await api.search({ id });
    return shortTitle(items[0]?.filename) || shortTitle(items[0]?.url);
  } catch {
    return '';
  }
}

async function windowTabCount(windowId: number): Promise<number | null> {
  try {
    const win = (await browser.windows.get(windowId, { populate: true })) as { tabs?: unknown[] };
    return Array.isArray(win.tabs) ? win.tabs.length : null;
  } catch {
    return null;
  }
}

interface WritePrompt {
  title: string;
  reason: string;
}

/**
 * 写操作的确认文案：尽量写出「具体对象」，让用户在卡片上就能判断。
 * 拿不到对象（目标已不存在）时返回 null，交给工具报 not_found，不为没发生的事弹卡片。
 */
async function describeChromeWrite(
  namespace: ChromeNamespace,
  method: string,
  args: readonly unknown[],
): Promise<WritePrompt | null> {
  const first = args[0];

  if (namespace === 'bookmarks') {
    const ids = asStringList(first);
    if (method === 'remove') {
      if (ids.length === 0) return null;
      const titles = await bookmarkTitles(ids);
      if (titles.length === 0) return null;
      const label = `「${titles.join('」「')}」`;
      return {
        title: ids.length > 1 ? `要删除这 ${ids.length} 项书签吗？` : `要删除书签${label}吗？`,
        reason: `删除后不能恢复${ids.length > 3 ? `（含前 3 项：${label}）` : ''}；如果是文件夹，里面的书签会一起删掉。`,
      };
    }
    if (method === 'move') {
      if (ids.length === 0) return null;
      const titles = await bookmarkTitles(ids);
      if (titles.length === 0) return null;
      return {
        title:
          ids.length > 1 ? `要移动这 ${ids.length} 项书签吗？` : `要移动书签「${titles[0]}」吗？`,
        reason: '只是换一个文件夹，标题和链接都不变；位置变了之后旧的父目录里就找不到了。',
      };
    }
    if (method === 'update') {
      if (ids.length === 0) return null;
      const titles = await bookmarkTitles(ids);
      if (titles.length === 0) return null;
      const changes = args[1] as { title?: unknown; url?: unknown } | undefined;
      const renaming = typeof changes?.title === 'string';
      const relinking = typeof changes?.url === 'string';
      return {
        title: `${renaming ? '要重命名' : relinking ? '要修改链接' : '要更新'}书签「${titles[0]}」吗？`,
        reason: renaming
          ? `标题会改成「${shortTitle(changes?.title)}」，链接和所在文件夹不变。`
          : '只改这一项，位置不变。',
      };
    }
    if (method === 'create') {
      const bookmark = first as { title?: unknown; url?: unknown } | undefined;
      const label = shortTitle(bookmark?.title);
      const isFolder = typeof bookmark?.url !== 'string';
      return {
        title: `要新建${isFolder ? '文件夹' : '书签'}${label ? `「${label}」` : ''}吗？`,
        reason: isFolder
          ? '会在书签树里多一个空文件夹，之后可以把书签移进去；不需要时可以删掉。'
          : '会保存到书签栏或其他书签里，之后可以改标题或删除。',
      };
    }
  }

  if (namespace === 'windows') {
    if (method === 'remove') {
      if (typeof first !== 'number') return null;
      const tabs = await windowTabCount(first);
      return {
        title: '要关闭这个窗口吗？',
        reason: `${
          tabs === null ? '这个窗口' : `窗口里有 ${tabs} 个标签页`
        }，关闭后页面状态和未保存的输入都会丢，不能恢复。`,
      };
    }
    if (method === 'create') {
      return {
        title: '要新建一个窗口吗？',
        reason: '会在浏览器里多开一个窗口并打开指定地址；不需要时可以再关掉。',
      };
    }
    if (method === 'update') {
      return {
        title: '要调整这个窗口吗？',
        reason: '会改变窗口的聚焦状态或大小，不影响页面内容。',
      };
    }
  }

  if (namespace === 'downloads') {
    if (method === 'download') {
      const url =
        typeof (first as { url?: unknown })?.url === 'string' ? (first as { url: string }).url : '';
      return {
        title: '要开始这个下载吗？',
        reason: `文件会保存到浏览器默认下载目录${url ? `：${shortTitle(url)}` : ''}。`,
      };
    }
    if (method === 'cancel' || method === 'pause' || method === 'resume') {
      if (typeof first !== 'number') return null;
      const filename = await downloadFilename(first);
      const action = method === 'cancel' ? '取消' : method === 'pause' ? '暂停' : '继续';
      return {
        title: `要${action}下载${filename ? `「${filename}」` : '这一项'}吗？`,
        reason:
          method === 'cancel'
            ? '已下载的部分会被丢弃，之后要重新下载，不能续传。'
            : '只改变这一项的传输状态，文件位置不变。',
      };
    }
  }

  if (namespace === 'sessions' && method === 'restore') {
    return {
      title: '要恢复关闭的会话吗？',
      reason: '会重新打开之前关掉的标签页或窗口；恢复之前先确认这就是你要找的那一组。',
    };
  }

  return null;
}

/**
 * 浏览器数据是「页面之外」的状态：读取不干扰用户，直接放行；
 * 写入会改浏览器数据，一律每次确认，不给「始终允许」——删除、关闭、取消都不能恢复。
 */
const chromeApiGate: ToolGate = {
  toolName: 'chrome_api',
  async resolve(args) {
    const record = args as { namespace?: unknown; method?: unknown; args?: unknown };
    const rawNamespace = typeof record.namespace === 'string' ? record.namespace : '';
    const method = typeof record.method === 'string' ? record.method : '';
    if (!isChromeNamespace(rawNamespace)) return EMPTY_RESOLUTION;

    const namespace = rawNamespace;
    const callArgs = Array.isArray(record.args) ? record.args : [];

    if (method === BATCH_METHOD) {
      const ops = readOps(callArgs);
      if (!ops || ops.length === 0) return EMPTY_RESOLUTION;
      const counts = new Map<string, number>();
      for (const op of ops) counts.set(op.method, (counts.get(op.method) ?? 0) + 1);
      const breakdown = [...counts]
        .map(([name, count]) => `${describeCall(namespace, name)} ${count} 项`)
        .join('、');
      return {
        requirement: {
          title: `要执行这 ${ops.length} 个写操作吗？`,
          reason: `${breakdown}。会按顺序一次做完，中途不再逐个确认；删除书签、关闭窗口、取消下载都不能恢复。`,
          grant: null,
        },
        target: null,
      };
    }

    if (!isWriteCall(namespace, method)) return EMPTY_RESOLUTION;

    const prompt = await describeChromeWrite(namespace, method, callArgs);
    if (!prompt) return EMPTY_RESOLUTION;

    return {
      requirement: { title: prompt.title, reason: prompt.reason, grant: null },
      target: null,
    };
  },
};

export const TOOL_GATES: ToolGate[] = [
  readTabGate,
  interactGate,
  pdfGate,
  tabGate,
  vfsWriteGate,
  // 与文件写入串行。仅新建或增量更新同一工具的报告，事务内拒绝覆盖其他文件。
  {
    toolName: 'job_report',
    async resolve() {
      return EMPTY_RESOLUTION;
    },
  },
  vfsDeleteGate,
  skillGate,
  memoryGate,
  profileGate,
  executeJsGate,
  chromeApiGate,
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
  // 等用户确认期间，工具调用不能提前取得目标的执行权限。
  if (!requirement || (requirement.grant && isGranted(await loadGrants(), requirement.grant))) {
    if (target) authorizeToolTarget(input.toolCallId, input.toolName, target);
    return undefined;
  }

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
    if (target) authorizeToolTarget(input.toolCallId, input.toolName, target);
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
