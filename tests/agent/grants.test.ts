import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { GRANTS_STORAGE_KEY } from '@/lib/agent/grants';

beforeEach(() => {
  fakeBrowser.reset();
  // grants.ts 有模块级缓存，重置模块才能读到新的存储状态。
  vi.resetModules();
});

describe('grants', () => {
  it('parses stored keys and drops malformed entries', async () => {
    const { parseGrantKeys } = await import('@/lib/agent/grants');
    expect(parseGrantKeys(['https://a.com::read_tab', 'broken', '::x', 'https://b.com::'])).toEqual(
      [{ origin: 'https://a.com', toolName: 'read_tab' }],
    );
  });

  it('removes a single grant and keeps the rest', async () => {
    await fakeBrowser.storage.local.set({
      [GRANTS_STORAGE_KEY]: ['https://a.com::read_tab', 'https://b.com::interact'],
    });

    const { removeGrant } = await import('@/lib/agent/grants');
    const left = await removeGrant({ origin: 'https://a.com', toolName: 'read_tab' });

    expect(left).toEqual(['https://b.com::interact']);
    expect((await fakeBrowser.storage.local.get(GRANTS_STORAGE_KEY))[GRANTS_STORAGE_KEY]).toEqual([
      'https://b.com::interact',
    ]);
  });
});
