import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  DEFAULT_UI_SETTINGS,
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
    expect(normalizeUiSettings({ startupView: 'history' })).toEqual({ startupView: 'history' });
  });

  it('saves and reloads a startup view', async () => {
    expect(await loadUiSettings()).toEqual(DEFAULT_UI_SETTINGS);

    const saved = await saveUiSettings({ startupView: 'history' });
    expect(saved).toEqual({ startupView: 'history' });
    expect(await loadUiSettings()).toEqual({ startupView: 'history' });
    expect(await fakeBrowser.storage.local.get(UI_SETTINGS_STORAGE_KEY)).toHaveProperty(
      UI_SETTINGS_STORAGE_KEY,
    );
  });
});
