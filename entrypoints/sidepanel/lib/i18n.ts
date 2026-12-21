import { useCallback, useSyncExternalStore } from 'react';
import { browser } from 'wxt/browser';
import type { LanguagePref } from '@/lib/config/ui-settings';
import enMessages from '@/public/_locales/en/messages.json';
import zhMessages from '@/public/_locales/zh_CN/messages.json';

/** 目录里已实现的语言；与 _locales 下的文件夹一一对应。 */
export type AppLanguage = 'zh-CN' | 'en';

/** 消息键以 zh_CN 目录为准；新文案先写这里，编译期强制登记。 */
export type MessageKey = keyof typeof zhMessages;

interface MessageEntry {
  message: string;
  placeholders?: Record<string, { content: string }>;
}

type Catalog = Record<string, MessageEntry>;

const catalogs: Record<AppLanguage, Catalog> = {
  'zh-CN': zhMessages as unknown as Catalog,
  en: enMessages as unknown as Catalog,
};

/** 回退链：目标语言 → zh_CN → 缺失（返回 undefined）。 */
function lookup(language: AppLanguage, key: string): MessageEntry | undefined {
  return catalogs[language][key] ?? catalogs['zh-CN'][key];
}

let resolved: AppLanguage = 'zh-CN';

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getResolvedLanguage(): AppLanguage {
  return resolved;
}

/**
 * 把用户在设置里选的语言偏好解析成实际语言并生效：auto 跟随浏览器 UI 语言，
 * 其余为强制指定。解析结果变化时通知订阅方重渲染。
 */
export function applyLanguage(pref: LanguagePref): void {
  let uiLang = 'zh';
  try {
    uiLang = browser.i18n.getUILanguage().toLowerCase();
  } catch {
    // 测试环境的 fake-browser 可能没有 i18n；auto 时按默认中文处理。
  }
  const next: AppLanguage =
    pref === 'auto' ? (uiLang.startsWith('zh') ? 'zh-CN' : 'en') : pref === 'en' ? 'en' : 'zh-CN';
  if (next !== resolved) {
    resolved = next;
    notify();
  }
}

/**
 * 占位符替换：按 Chrome 约定，目录用 $NAME$ 标注插入位置，placeholders 把名字映射到 $1–$9；
 * 同时兼容模板里直接写 $1 的写法。
 */
function applySubstitutions(entry: MessageEntry, substitutions: string[]): string {
  let out = entry.message;
  for (const [name, def] of Object.entries(entry.placeholders ?? {})) {
    const index = /^\$(\d+)$/.exec(def.content.trim());
    if (!index) continue;
    const value = substitutions[Number(index[1]) - 1] ?? '';
    out = out.replace(new RegExp(`\\$${name}\\$`, 'gi'), () => value);
  }
  for (let i = 0; i < substitutions.length; i += 1) {
    out = out.replaceAll(`$${i + 1}`, substitutions[i] ?? '');
  }
  return out;
}

/** 取当前语言的文案。语言切换后组件需订阅（useI18n 或在根上 applyLanguage）才会重渲染。 */
export function t(key: MessageKey, substitutions?: string | string[]): string {
  const entry = lookup(resolved, key);
  if (!entry) return key;
  if (!substitutions) return entry.message;
  return applySubstitutions(entry, Array.isArray(substitutions) ? substitutions : [substitutions]);
}

/** 订阅当前语言并返回 t；语言切换时组件重渲染。 */
export function useI18n(): typeof t {
  useSyncExternalStore(subscribeLanguage, getResolvedLanguage, getResolvedLanguage);
  return useCallback(t, []);
}
