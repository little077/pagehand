import { describe, expect, it } from 'vitest';
import {
  applyAppearanceToDocument,
  DEFAULT_APPEARANCE,
  fontStackFor,
  normalizeChatFontScale,
  normalizeCustomFontName,
  resolveTheme,
  toCssFontName,
} from '@/lib/config/appearance';
import { collectFontFamilies } from '@/lib/config/local-fonts';

describe('appearance helpers', () => {
  it('主题解析：system 跟随系统，显式选择不被系统覆盖', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
  });

  it('字体栈：默认返回 null，预设与自定义给出可用的 font-family', () => {
    expect(fontStackFor('default', '')).toBeNull();
    expect(fontStackFor('serif', '')).toContain('serif');
    expect(fontStackFor('mono', '')).toContain('monospace');
    expect(fontStackFor('custom', '')).toBeNull();
    const stack = fontStackFor('custom', 'KaiTi');
    expect(stack).not.toBeNull();
    expect(stack?.startsWith('"KaiTi", ')).toBe(true);
    expect(stack).toContain('sans-serif');
  });

  it('字体名转 CSS 字符串：转义反斜杠与引号，丢掉控制字符', () => {
    expect(toCssFontName('KaiTi')).toBe('"KaiTi"');
    expect(toCssFontName('A"B\\C')).toBe('"A\\"B\\\\C"');
    expect(toCssFontName('X\nY\tZ')).toBe('"XYZ"');
  });

  it('自定义字体名截断到 64 字符并去尾部空白', () => {
    const long = `${'a'.repeat(64)}tail`;
    expect(normalizeCustomFontName(long)).toBe('a'.repeat(64));
    expect(normalizeCustomFontName(`  ${'b'.repeat(63)} c  `)).toBe('b'.repeat(63));
    expect(normalizeCustomFontName(null)).toBe('');
  });

  it('字号归一化：夹取到 80–150 并对齐 5 的倍数', () => {
    expect(normalizeChatFontScale(undefined)).toBe(100);
    expect(normalizeChatFontScale(79)).toBe(80);
    expect(normalizeChatFontScale(151)).toBe(150);
    expect(normalizeChatFontScale(102)).toBe(100);
    expect(normalizeChatFontScale(103)).toBe(105);
    expect(normalizeChatFontScale('110')).toBe(100);
  });

  it('写根节点：data-theme、color-scheme、字体变量与对话字号变量', () => {
    const root = document.documentElement;
    applyAppearanceToDocument({
      ...DEFAULT_APPEARANCE,
      theme: 'dark',
      fontPreset: 'custom',
      customFontName: 'KaiTi',
      chatFontScale: 120,
    });
    expect(root.dataset.theme).toBe('dark');
    expect(root.style.colorScheme).toBe('dark');
    expect(root.style.getPropertyValue('--ph-ui-font')).toContain('"KaiTi"');
    expect(root.style.getPropertyValue('--ph-chat-scale')).toBe('1.2');

    applyAppearanceToDocument(DEFAULT_APPEARANCE, { chatScale: false });
    expect(root.dataset.theme).toBe('light');
    expect(root.style.getPropertyValue('--ph-ui-font')).toBe('');
    expect(root.style.getPropertyValue('--ph-chat-scale')).toBe('1.2');
  });
});

describe('collectFontFamilies', () => {
  it('按族名去重、裁空白、丢掉空名与超长名，并按 locale 排序', () => {
    const long = 'x'.repeat(65);
    const fonts = [
      { family: 'SimSun' },
      { family: 'KaiTi' },
      { family: 'SimSun' },
      { family: '  ' },
      { family: long },
      { family: '  Microsoft YaHei ' },
    ];
    expect(collectFontFamilies(fonts)).toEqual(['KaiTi', 'Microsoft YaHei', 'SimSun']);
  });
});
