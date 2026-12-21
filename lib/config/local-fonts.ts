// Local Font Access API（Chromium 桌面版 103+）的最小封装：设置页的字体选择器与授权页共用。
// TS 的 DOM 类型尚未收录该 API，这里只声明用到的部分。

import { MAX_CUSTOM_FONT_NAME_LENGTH } from './appearance';

/** queryLocalFonts 返回的单个字形（每个字重 / 样式一条），这里只关心 family。 */
interface LocalFontData {
  family: string;
}

export type QueryLocalFonts = () => Promise<LocalFontData[]>;

/** 浏览器对读取本机字体的授权状态；不支持查询时返回 unknown。 */
export type LocalFontsAccess = 'granted' | 'denied' | 'prompt' | 'unknown';

export type LocalFontsRequestOutcome =
  | 'granted'
  | 'denied'
  | 'dismissed'
  | 'unsupported'
  | 'failed';

function getQueryLocalFonts(): QueryLocalFonts | undefined {
  const fn = (window as { queryLocalFonts?: QueryLocalFonts }).queryLocalFonts;
  return typeof fn === 'function' ? fn.bind(window) : undefined;
}

/** 当前浏览器能否列出本机字体；不能则设置页不提供「自定义」字体。 */
export function isLocalFontAccessSupported(): boolean {
  return getQueryLocalFonts() !== undefined;
}

export async function queryLocalFontsAccess(): Promise<LocalFontsAccess> {
  try {
    const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
    if (!perms?.query) return 'unknown';
    const status = await perms.query({ name: 'local-fonts' as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/** 字体族去重、清理并排序；空名与超过存储上限的族名直接丢掉（截断后会对不上字体）。 */
export function collectFontFamilies(fonts: LocalFontData[]): string[] {
  const families = new Set<string>();
  for (const font of fonts) {
    const family = typeof font?.family === 'string' ? font.family.trim() : '';
    if (family && family.length <= MAX_CUSTOM_FONT_NAME_LENGTH) families.add(family);
  }
  return [...families].sort((a, b) => a.localeCompare(b));
}

/** 读取本机字体族列表；API 不存在或未授权时抛出，由调用方决定提示。 */
export async function loadLocalFontFamilies(): Promise<string[]> {
  const query = getQueryLocalFonts();
  if (!query) throw new Error('unsupported');
  return collectFontFamilies(await query());
}

/** 在普通标签页里调用 queryLocalFonts 触发浏览器授权弹窗（侧边栏弹不出来）。 */
export async function requestLocalFontsAccess(): Promise<LocalFontsRequestOutcome> {
  const query = getQueryLocalFonts();
  if (!query) return 'unsupported';
  try {
    await query();
    return 'granted';
  } catch (err) {
    const error = err as { name?: string; message?: string };
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
      return /dismiss/i.test(error.message ?? '') ? 'dismissed' : 'denied';
    }
    return 'failed';
  }
}
