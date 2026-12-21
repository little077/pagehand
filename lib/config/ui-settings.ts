import { browser } from 'wxt/browser';
import {
  type AppearanceSettings,
  DEFAULT_APPEARANCE,
  normalizeChatFontScale,
  normalizeCustomFontName,
  normalizeFontPreset,
  normalizeTheme,
} from './appearance';

/** 打开侧边栏时默认展示什么：继续上次会话、新对话，或历史列表。 */
export type StartupView = 'resume' | 'new' | 'history';

/** 界面语言偏好：auto 跟随浏览器 UI 语言，其余为强制指定。 */
export type LanguagePref = 'auto' | 'zh-CN' | 'en';

export const ITERATION_LIMIT_MIN = 5;
export const ITERATION_LIMIT_MAX = 1000;
export const DEFAULT_MAX_ITERATIONS = 150;

export interface UiSettings extends AppearanceSettings {
  startupView: StartupView;
  /** 界面语言偏好，只影响 UI 文案；模型侧提示词与数据不受影响。 */
  language: LanguagePref;
  /** 跨会话记忆总开关；关闭后系统提示不挂常驻段，工具表里也没有 memory。 */
  memoryEnabled: boolean;
  /** 跨会话记忆自动提炼与整理；默认关闭，打开后任务结束自动提炼并写入。 */
  memoryAutoExtract: boolean;
  /** 单轮模型请求上限开关；默认开启。关闭后退回只有 stuck / 超时 / 上下文护栏的状态。 */
  iterationLimitEnabled: boolean;
  /** 单轮最多模型请求次数（一条 assistant 回复算 1 次，不管带几个工具调用）。 */
  maxIterations: number;
}

export const UI_SETTINGS_STORAGE_KEY = 'pagehand.ui.v1';

export const DEFAULT_UI_SETTINGS: UiSettings = {
  startupView: 'resume',
  language: 'auto',
  memoryEnabled: true,
  memoryAutoExtract: false,
  iterationLimitEnabled: true,
  maxIterations: DEFAULT_MAX_ITERATIONS,
  ...DEFAULT_APPEARANCE,
};

const STARTUP_VIEWS: readonly StartupView[] = ['resume', 'new', 'history'];

const LANGUAGE_PREFS: readonly LanguagePref[] = ['auto', 'zh-CN', 'en'];

function normalizeMaxIterations(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_ITERATIONS;
  const rounded = Math.floor(value);
  if (rounded < ITERATION_LIMIT_MIN || rounded > ITERATION_LIMIT_MAX) {
    return Math.min(ITERATION_LIMIT_MAX, Math.max(ITERATION_LIMIT_MIN, rounded));
  }
  return rounded;
}

export function normalizeUiSettings(value: unknown): UiSettings {
  if (!value || typeof value !== 'object') return { ...DEFAULT_UI_SETTINGS };
  const record = value as Record<string, unknown>;
  const view = record.startupView as StartupView;
  return {
    startupView: STARTUP_VIEWS.includes(view) ? view : DEFAULT_UI_SETTINGS.startupView,
    language: LANGUAGE_PREFS.includes(record.language as LanguagePref)
      ? (record.language as LanguagePref)
      : DEFAULT_UI_SETTINGS.language,
    memoryEnabled:
      typeof record.memoryEnabled === 'boolean'
        ? record.memoryEnabled
        : DEFAULT_UI_SETTINGS.memoryEnabled,
    memoryAutoExtract:
      typeof record.memoryAutoExtract === 'boolean'
        ? record.memoryAutoExtract
        : DEFAULT_UI_SETTINGS.memoryAutoExtract,
    iterationLimitEnabled:
      typeof record.iterationLimitEnabled === 'boolean'
        ? record.iterationLimitEnabled
        : DEFAULT_UI_SETTINGS.iterationLimitEnabled,
    maxIterations: normalizeMaxIterations(record.maxIterations),
    theme: normalizeTheme(record.theme),
    fontPreset: normalizeFontPreset(record.fontPreset),
    customFontName: normalizeCustomFontName(record.customFontName),
    chatFontScale: normalizeChatFontScale(record.chatFontScale),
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
