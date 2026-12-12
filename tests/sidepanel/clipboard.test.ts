import { beforeEach, describe, expect, it, vi } from 'vitest';
import { copyToClipboard } from '@/entrypoints/sidepanel/lib/clipboard';

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
}

describe('复制到剪贴板', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('优先使用 Clipboard API', async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);

    await expect(copyToClipboard('你好')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('你好');
  });

  it('空文本不写剪贴板', async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);

    await expect(copyToClipboard('')).resolves.toBe(false);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('Clipboard API 被拒时退回选区复制', async () => {
    stubClipboard(async () => {
      throw new Error('denied');
    });
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });

    await expect(copyToClipboard('正文')).resolves.toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('两条路都失败时返回 false，交给调用方决定是否提示', async () => {
    stubClipboard(async () => {
      throw new Error('denied');
    });
    Object.defineProperty(document, 'execCommand', {
      value: vi.fn(() => false),
      configurable: true,
    });

    await expect(copyToClipboard('正文')).resolves.toBe(false);
  });
});
