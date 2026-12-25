import { browser } from 'wxt/browser';
import type { ElementPickControl, ElementPickResult } from '@/lib/ipc/protocol';
import { type ElementPickOverlayResult, pickElementOverlay } from '@/lib/page/element-picker';

type InjectionDetails = {
  target: { tabId: number };
  func: (...args: unknown[]) => unknown;
  args?: unknown[];
};

type InjectionResult = { frameId: number; result?: unknown };

const injectScript = browser.scripting.executeScript as unknown as (
  details: InjectionDetails,
) => Promise<InjectionResult[]>;

/** 正在等待选元素结果的标签页；侧边栏的 Esc / ↑↓ 要转给这个页面，而不是当前碰巧激活的页。 */
let activePick: { tabId: number } | null = null;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 把侧边栏收到的键盘动作转给页面里的选元素提示层。
 * 点完「选元素」后焦点通常还留在侧边栏，页面收不到 Escape；不转这一下就取消不了。
 */
export async function controlPickElement(action: ElementPickControl): Promise<void> {
  const current = activePick;
  if (!current) return;
  try {
    await injectScript({
      target: { tabId: current.tabId },
      func: (act: unknown) => {
        const holder = window as unknown as { __pagehandPickAction?: (action: unknown) => void };
        if (typeof holder.__pagehandPickAction === 'function') holder.__pagehandPickAction(act);
      },
      args: [action],
    });
  } catch {
    // 页面已跳转或提示层已退出时无需处理；原请求会按超时或注入结果自行收尾。
  }
}

/** 输入框入口：后台注入选元素提示层，把页面返回的快照补上页面信息后交回侧边栏。 */
export async function pickElementForComposer(): Promise<ElementPickResult> {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) return { ok: false, error: '找不到当前标签页，请先打开一个网页。' };
  if (!tab.url || !/^https?:/i.test(tab.url)) {
    return { ok: false, error: '当前标签页不是普通网页，无法选择元素。' };
  }

  let picked: ElementPickOverlayResult | undefined;
  const token = { tabId: tab.id };
  activePick = token;
  try {
    const results = await injectScript({
      target: { tabId: tab.id },
      func: pickElementOverlay as unknown as (...args: unknown[]) => unknown,
    });
    picked = results[0]?.result as ElementPickOverlayResult | undefined;
  } catch (error) {
    return { ok: false, error: `无法在页面上选择元素：${messageOf(error)}` };
  } finally {
    if (activePick === token) activePick = null;
  }

  if (!picked) return { ok: false, error: '页面没有返回选元素结果，请重试。' };
  if (picked.cancelled) {
    return {
      ok: false,
      cancelled: true,
      reason: picked.reason,
      error: picked.reason === 'timeout' ? '选元素等待超时，请重试。' : '已取消选元素。',
    };
  }

  return {
    ok: true,
    element: {
      id: crypto.randomUUID(),
      ...picked.element,
      ...(tab.url ? { pageUrl: tab.url } : {}),
      ...(tab.title ? { pageTitle: tab.title } : {}),
      pickedAt: Date.now(),
    },
  };
}
