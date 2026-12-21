// 外观设置的纯逻辑：主题、字体栈、对话字号。DOM 应用入口也放这里，侧边栏与文件页共用。
// 颜色 token 在 entrypoints/sidepanel/styles.css 里定义，这里只产出 CSS 变量值。

export type ThemePreference = 'system' | 'light' | 'dark';
export type FontPreset = 'default' | 'serif' | 'mono' | 'custom';

export interface AppearanceSettings {
  theme: ThemePreference;
  /** 全局字体：设置页与对话一起换字族；默认回到 styles.css 的 sans 栈。 */
  fontPreset: FontPreset;
  /** 自定义本机字体族名；为空时回退默认 sans。 */
  customFontName: string;
  /** 对话字号百分比：只缩放对话正文、气泡和输入框，设置页等微排版保持原样。 */
  chatFontScale: number;
}

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];
export const FONT_PRESETS: readonly FontPreset[] = ['default', 'serif', 'mono', 'custom'];

export const CHAT_FONT_SCALE_MIN = 80;
export const CHAT_FONT_SCALE_MAX = 150;
export const CHAT_FONT_SCALE_STEP = 5;
export const DEFAULT_CHAT_FONT_SCALE = 100;
export const MAX_CUSTOM_FONT_NAME_LENGTH = 64;

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  theme: 'system',
  fontPreset: 'default',
  customFontName: '',
  chatFontScale: DEFAULT_CHAT_FONT_SCALE,
};

// 与 styles.css 的字体栈对齐；自定义字体的兜底要一份具体的 sans 栈（不能自引用 --font-sans）。
const FALLBACK_SANS_STACK =
  '"Aptos", "Segoe UI", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const SERIF_STACK =
  '"Iowan Old Style", "Palatino Linotype", "Noto Serif SC", "Songti SC", "SimSun", serif';
const MONO_STACK = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';

export function normalizeTheme(value: unknown): ThemePreference {
  return THEME_PREFERENCES.includes(value as ThemePreference)
    ? (value as ThemePreference)
    : DEFAULT_APPEARANCE.theme;
}

export function normalizeFontPreset(value: unknown): FontPreset {
  return FONT_PRESETS.includes(value as FontPreset)
    ? (value as FontPreset)
    : DEFAULT_APPEARANCE.fontPreset;
}

export function normalizeCustomFontName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, MAX_CUSTOM_FONT_NAME_LENGTH).trimEnd();
}

export function normalizeChatFontScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_CHAT_FONT_SCALE;
  const clamped = Math.min(CHAT_FONT_SCALE_MAX, Math.max(CHAT_FONT_SCALE_MIN, value));
  const stepped = Math.round(clamped / CHAT_FONT_SCALE_STEP) * CHAT_FONT_SCALE_STEP;
  return Math.min(CHAT_FONT_SCALE_MAX, Math.max(CHAT_FONT_SCALE_MIN, stepped));
}

export function resolveTheme(theme: ThemePreference, prefersDark: boolean): 'light' | 'dark' {
  if (theme === 'system') return prefersDark ? 'dark' : 'light';
  return theme;
}

/** 把字体名编码成 CSS 字符串（双引号包裹，转义反斜杠与引号，丢掉控制字符）。 */
export function toCssFontName(name: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 字体名里不该有控制字符，直接丢掉
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '');
  return `"${cleaned.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** 预设 → 写入 --ph-ui-font 的值；默认返回 null（删除变量，回到默认 sans 栈）。 */
export function fontStackFor(preset: FontPreset, customFontName: string): string | null {
  switch (preset) {
    case 'serif':
      return SERIF_STACK;
    case 'mono':
      return MONO_STACK;
    case 'custom': {
      const name = normalizeCustomFontName(customFontName);
      return name ? `${toCssFontName(name)}, ${FALLBACK_SANS_STACK}` : null;
    }
    default:
      return null;
  }
}

export interface ApplyAppearanceOptions {
  /** 是否同时写入对话字号变量；文件页等非聊天界面传 false。默认 true。 */
  chatScale?: boolean;
}

/** 把外观设置写到根节点（data-theme、color-scheme、--ph-ui-font、--ph-chat-scale）。 */
export function applyAppearanceToDocument(
  settings: AppearanceSettings,
  options: ApplyAppearanceOptions = {},
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const prefersDark =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false;
  const resolved = resolveTheme(settings.theme, prefersDark);
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  const stack = fontStackFor(settings.fontPreset, settings.customFontName);
  if (stack) root.style.setProperty('--ph-ui-font', stack);
  else root.style.removeProperty('--ph-ui-font');
  if (options.chatScale !== false) {
    root.style.setProperty('--ph-chat-scale', String(settings.chatFontScale / 100));
  }
}
