import { browser } from 'wxt/browser';

/** 打开侧边栏时默认展示什么：继续上次会话、新对话，或历史列表。 */
export type StartupView = 'resume' | 'new' | 'history';

export interface UiSettings {
  startupView: StartupView;
  /** 跨会话记忆总开关；关闭后系统提示不挂常驻段，工具表里也没有 memory。 */
  memoryEnabled: boolean;
}

export const UI_SETTINGS_STORAGE_KEY = 'pagehand.ui.v1';

export const DEFAULT_UI_SETTINGS: UiSettings = { startupView: 'resume', memoryEnabled: true };

const STARTUP_VIEWS: readonly StartupView[] = ['resume', 'new', 'history'];

export function normalizeUiSettings(value: unknown): UiSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_UI_SETTINGS };
  const record = value as Record<string, unknown>;
  const view = record.startupView as StartupView;
  return {
    startupView: STARTUP_VIEWS.includes(view) ? view : DEFAULT_UI_SETTINGS.startupView,
    memoryEnabled:
      typeof record.memoryEnabled === 'boolean'
        ? record.memoryEnabled
        : DEFAULT_UI_SETTINGS.memoryEnabled,
  };
}

export async function loadUiSettings(): Promise<UiSettings> {
  const stored = await browser.storage.local.get(UI_SETTINGS_STORAGE_KEY);
  return normalizeUiSettings(stored[UI_SETTINGS_STORAGE_KEY]);
}

export async function saveUiSettings(settings: UiSettings): Promise<UiSettings> {
  const normalized = normalizeUiSettings(settings);
  await browser.storage.local.set({ [UI_SETTINGS_STORAGE_KEY]: normalized });
  return normalized;
}
