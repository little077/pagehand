import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_UI_SETTINGS,
  ITERATION_LIMIT_MAX,
  ITERATION_LIMIT_MIN,
  loadUiSettings,
  normalizeUiSettings,
  saveUiSettings,
  UI_SETTINGS_STORAGE_KEY,
} from '@/lib/config/ui-settings';

beforeEach(() => {
  fakeBrowser.reset();
});

describe('ui settings', () => {
  it('falls back to defaults for missing or malformed values', () => {
    expect(normalizeUiSettings(undefined)).toEqual(DEFAULT_UI_SETTINGS);
    expect(normalizeUiSettings({ startupView: 'bogus' })).toEqual(DEFAULT_UI_SETTINGS);
    expect(normalizeUiSettings({ startupView: 'history' })).toEqual({
      ...DEFAULT_UI_SETTINGS,
      startupView: 'history',
    });
    expect(normalizeUiSettings({ startupView: 'history', memoryEnabled: false })).toEqual({
      ...DEFAULT_UI_SETTINGS,
      startupView: 'history',
      memoryEnabled: false,
    });
  });

  it('默认开启迭代上限且为 150 次，自动提炼默认关闭', () => {
    expect(DEFAULT_UI_SETTINGS.iterationLimitEnabled).toBe(true);
    expect(DEFAULT_UI_SETTINGS.maxIterations).toBe(DEFAULT_MAX_ITERATIONS);
    expect(DEFAULT_UI_SETTINGS.maxIterations).toBe(150);
    expect(DEFAULT_UI_SETTINGS.memoryAutoExtract).toBe(false);
  });

  it('迭代上限收敛到合法区间，非法值回退默认', () => {
    expect(normalizeUiSettings({ maxIterations: 10 }).maxIterations).toBe(10);
    expect(normalizeUiSettings({ maxIterations: 150.8 }).maxIterations).toBe(150);
    expect(normalizeUiSettings({ maxIterations: 1 }).maxIterations).toBe(ITERATION_LIMIT_MIN);
    expect(normalizeUiSettings({ maxIterations: 99999 }).maxIterations).toBe(ITERATION_LIMIT_MAX);
    expect(normalizeUiSettings({ maxIterations: '150' }).maxIterations).toBe(
      DEFAULT_MAX_ITERATIONS,
    );
    expect(normalizeUiSettings({ maxIterations: Number.NaN }).maxIterations).toBe(
      DEFAULT_MAX_ITERATIONS,
    );
    expect(normalizeUiSettings({ iterationLimitEnabled: false }).iterationLimitEnabled).toBe(false);
    expect(normalizeUiSettings({ memoryAutoExtract: true }).memoryAutoExtract).toBe(true);
  });

  it('saves and reloads a startup view and new switches', async () => {
    expect(await loadUiSettings()).toEqual(DEFAULT_UI_SETTINGS);

    const next = {
      startupView: 'history' as const,
      language: 'en' as const,
      memoryEnabled: false,
      memoryAutoExtract: true,
      iterationLimitEnabled: false,
      maxIterations: 80,
      theme: 'dark' as const,
      fontPreset: 'serif' as const,
      customFontName: 'KaiTi',
      chatFontScale: 120,
    };
    const saved = await saveUiSettings(next);
    expect(saved).toEqual(next);
    expect(await loadUiSettings()).toEqual(next);
    expect(await fakeBrowser.storage.local.get(UI_SETTINGS_STORAGE_KEY)).toHaveProperty(
      UI_SETTINGS_STORAGE_KEY,
    );
  });

  it('外观字段：非法值回退默认，字号收敛到 80–150 且对齐 5 的倍数', () => {
    expect(normalizeUiSettings({}).theme).toBe('system');
    expect(normalizeUiSettings({ theme: 'blue' }).theme).toBe('system');
    expect(normalizeUiSettings({ theme: 'dark' }).theme).toBe('dark');
    expect(normalizeUiSettings({ fontPreset: 'comic' }).fontPreset).toBe('default');
    expect(normalizeUiSettings({ fontPreset: 'mono' }).fontPreset).toBe('mono');
    expect(normalizeUiSettings({ customFontName: '  KaiTi  ' }).customFontName).toBe('KaiTi');
    expect(normalizeUiSettings({ customFontName: 42 }).customFontName).toBe('');
    expect(normalizeUiSettings({ chatFontScale: 10 }).chatFontScale).toBe(80);
    expect(normalizeUiSettings({ chatFontScale: 300 }).chatFontScale).toBe(150);
    expect(normalizeUiSettings({ chatFontScale: 112 }).chatFontScale).toBe(110);
    expect(normalizeUiSettings({ chatFontScale: 113 }).chatFontScale).toBe(115);
    expect(normalizeUiSettings({ chatFontScale: '120' }).chatFontScale).toBe(100);
    expect(normalizeUiSettings({ chatFontScale: Number.NaN }).chatFontScale).toBe(100);
  });
});
