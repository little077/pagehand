import 'fake-indexeddb/auto';
import { Agent } from '@earendil-works/pi-agent-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { AgentSession } from '@/lib/agent/session';
import type { BgToUi, ElementAttachment } from '@/lib/ipc/protocol';

function element(index: number): ElementAttachment {
  return {
    id: `el-${index}`,
    selector: `#feed > article:nth-of-type(${index})`,
    tag: 'article',
    label: `卡片 ${index}`,
    text: `卡片标题 ${index}`,
    attributes: { class: 'card' },
    rect: { x: 10, y: 20, w: 320, h: 240 },
    inViewport: true,
    pageUrl: 'https://example.com/feed',
    pageTitle: '推荐流',
    pickedAt: 1,
  };
}

function setup() {
  const events: BgToUi[] = [];
  const session = new AgentSession((message) => events.push(message));
  session.applyConfig({
    presetId: 'custom',
    baseUrl: 'https://example.com',
    apiKey: 'test-key',
    modelId: 'test',
  });
  return { session, events };
}

beforeEach(() => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
});

describe('发送选中元素', () => {
  it('只发元素也能起会话：prompt 带上元素块，消息里留下 elements，标题兜底', async () => {
    const prompt = vi.spyOn(Agent.prototype, 'prompt').mockResolvedValue(undefined);
    const { session, events } = setup();

    await session.send('', [], [], [], [element(2)]);

    expect(prompt).toHaveBeenCalledTimes(1);
    const promptText = String(prompt.mock.calls[0]?.[0] ?? '');
    expect(promptText).toContain('【用户选中的页面元素】');
    expect(promptText).toContain('选择器：#feed > article:nth-of-type(2)');
    expect(promptText).toContain('先用 inspect({ selector }) 复核');

    const userMessage = events.find((event) => event.type === 'user_message');
    expect(userMessage).toMatchObject({ text: '', elements: [element(2)] });

    const snapshot = session.snapshot();
    const item = snapshot.items.find((entry) => entry.kind === 'user');
    expect(item).toMatchObject({ kind: 'user', text: '', elements: [element(2)] });
    expect(snapshot.title.fromPrompt).toBe('选中 1 个元素');
  });

  it('文字和元素一起发：元素块跟在用户文字后面', async () => {
    const prompt = vi.spyOn(Agent.prototype, 'prompt').mockResolvedValue(undefined);
    const { session } = setup();

    await session.send('看看这个卡片', [], [], [], [element(1)]);

    const promptText = String(prompt.mock.calls[0]?.[0] ?? '');
    expect(promptText.startsWith('看看这个卡片')).toBe(true);
    expect(promptText.indexOf('【用户选中的页面元素】')).toBeGreaterThan(0);
  });

  it('超过 10 个只保留前 10 个', async () => {
    const prompt = vi.spyOn(Agent.prototype, 'prompt').mockResolvedValue(undefined);
    const { session, events } = setup();

    await session.send(
      '一起看看',
      [],
      [],
      [],
      Array.from({ length: 12 }, (_, index) => element(index + 1)),
    );

    const promptText = String(prompt.mock.calls[0]?.[0] ?? '');
    expect(promptText).toContain('article:nth-of-type(10)');
    expect(promptText).not.toContain('article:nth-of-type(11)');
    const userMessage = events.find((event) => event.type === 'user_message');
    if (userMessage?.type !== 'user_message') throw new Error('user_message missing');
    expect(userMessage.elements).toHaveLength(10);
  });
});
