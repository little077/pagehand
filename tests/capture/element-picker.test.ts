import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickElementOverlay } from '@/lib/page/element-picker';

function pickerRoot(): ShadowRoot {
  const host = document.getElementById('pagehand-element-picker');
  if (!host?.shadowRoot) throw new Error('picker not mounted');
  return host.shadowRoot;
}

function overlay(): HTMLElement {
  const node = pickerRoot().querySelector('.overlay');
  if (!(node instanceof HTMLElement)) throw new Error('overlay missing');
  return node;
}

function rect(x: number, y: number, width: number, height: number): DOMRect {
  return {
    x,
    y,
    width,
    height,
    top: y,
    left: x,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function stubElementFromPoint(target: Element): void {
  (
    document as unknown as { elementFromPoint: (x: number, y: number) => Element | null }
  ).elementFromPoint = () => target;
}

function hoverAndClick(x = 30, y = 40): void {
  overlay().dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
  overlay().dispatchEvent(
    new MouseEvent('click', { bubbles: true, button: 0, clientX: x, clientY: y }),
  );
}

beforeEach(() => {
  document.documentElement.innerHTML = '<body></body>';
});

afterEach(() => {
  vi.useRealTimers();
});

describe('选元素提示层', () => {
  it('悬停高亮并点击后返回元素快照，同时移除提示层', async () => {
    document.body.innerHTML =
      '<main><article class="card" data-id="42"><h3>周末徒步路线</h3><p>三条短线推荐</p></article></main>';
    const card = document.querySelector('article');
    if (!card) throw new Error('fixture missing');
    card.getBoundingClientRect = () => rect(10, 20, 120, 80);
    stubElementFromPoint(card);

    const pending = pickElementOverlay();
    expect(pickerRoot().textContent).toContain('选元素');
    hoverAndClick();

    const result = await pending;
    expect(result).toMatchObject({
      cancelled: false,
      element: {
        selector: 'body > main > article',
        tag: 'article',
        label: '周末徒步路线 三条短线推荐',
        attributes: { class: 'card', 'data-id': '42' },
        rect: { x: 10, y: 20, w: 120, h: 80 },
        inViewport: true,
      },
    });
    if (!result.cancelled) {
      expect(result.element.text).toContain('周末徒步路线');
    }
    expect(document.getElementById('pagehand-element-picker')).toBeNull();
  });

  it('优先用唯一 id，重复 id 不可作为锚点', async () => {
    document.body.innerHTML =
      '<section id="hero"><h2 id="title">限时活动</h2><div id="dup"></div><div id="dup"><span class="pick">目标</span></div></section>';
    const title = document.getElementById('title');
    if (!title) throw new Error('fixture missing');
    title.getBoundingClientRect = () => rect(0, 0, 50, 20);

    stubElementFromPoint(title);
    const pending = pickElementOverlay();
    hoverAndClick();
    const result = await pending;
    expect(result.cancelled).toBe(false);
    if (!result.cancelled) expect(result.element.selector).toBe('#title');
  });

  it('默认跳过纯文字行内节点，落在它所在的块级单元；↑↓ 在祖先链上调整范围', async () => {
    document.body.innerHTML =
      '<section id="hero"><h2>限时活动</h2><div class="card"><p><span class="pick">目标文案</span></p></div></section>';
    const pick = document.querySelector('.pick');
    if (!pick) throw new Error('fixture missing');
    for (const el of Array.from(document.querySelectorAll('#hero, #hero *'))) {
      el.getBoundingClientRect = () => rect(10, 10, 200, 60);
    }

    // 悬停行内 span：默认落到块级 <p>，而不是一小截文字。
    stubElementFromPoint(pick);
    const narrowed = pickElementOverlay();
    overlay().dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 20 }),
    );
    overlay().dispatchEvent(
      new MouseEvent('click', { bubbles: true, button: 0, clientX: 20, clientY: 20 }),
    );
    const narrowResult = await narrowed;
    expect(narrowResult.cancelled).toBe(false);
    if (!narrowResult.cancelled) {
      expect(narrowResult.element.tag).toBe('p');
      expect(narrowResult.element.selector).toBe('#hero > div > p');
    }

    // ↓ 缩小回原始 span；↑ 放大到卡片容器，一次选中整张卡片。
    const widen = pickElementOverlay();
    overlay().dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 20 }),
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    overlay().dispatchEvent(
      new MouseEvent('click', { bubbles: true, button: 0, clientX: 20, clientY: 20 }),
    );
    const wideResult = await widen;
    expect(wideResult.cancelled).toBe(false);
    if (!wideResult.cancelled) {
      expect(wideResult.element.tag).toBe('div');
      expect(wideResult.element.selector).toBe('#hero > div');
      expect(wideResult.element.text).toBe('目标文案');
    }
  });

  it('可点击控件里的文字默认选中整个控件', async () => {
    document.body.innerHTML = '<button type="button"><span class="label">提交</span></button>';
    const label = document.querySelector('.label');
    if (!label) throw new Error('fixture missing');
    for (const el of Array.from(document.querySelectorAll('button, button *'))) {
      el.getBoundingClientRect = () => rect(0, 0, 80, 32);
    }
    stubElementFromPoint(label);

    const pending = pickElementOverlay();
    hoverAndClick();
    const result = await pending;
    expect(result.cancelled).toBe(false);
    if (!result.cancelled) {
      expect(result.element.tag).toBe('button');
      expect(result.element.selector).toBe('body > button');
    }
  });

  it('Esc、取消按钮和超时都能退出', async () => {
    const first = pickElementOverlay();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await expect(first).resolves.toMatchObject({ cancelled: true, reason: 'escape' });
    expect(document.getElementById('pagehand-element-picker')).toBeNull();

    const second = pickElementOverlay();
    const cancel = pickerRoot().querySelector('.cancel');
    if (!(cancel instanceof HTMLButtonElement)) throw new Error('cancel missing');
    cancel.click();
    await expect(second).resolves.toMatchObject({ cancelled: true, reason: 'cancel' });

    vi.useFakeTimers();
    const third = pickElementOverlay();
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(third).resolves.toMatchObject({ cancelled: true, reason: 'timeout' });
    expect(document.getElementById('pagehand-element-picker')).toBeNull();
  });

  it('侧边栏转发的动作能调整范围或取消，收尾后清理动作钩子', async () => {
    document.body.innerHTML =
      '<section id="hero"><div class="card"><p><span class="pick">目标文案</span></p></div></section>';
    const pick = document.querySelector('.pick');
    if (!pick) throw new Error('fixture missing');
    for (const el of Array.from(document.querySelectorAll('#hero, #hero *'))) {
      el.getBoundingClientRect = () => rect(10, 10, 200, 60);
    }
    const holder = window as unknown as { __pagehandPickAction?: (action: string) => void };
    stubElementFromPoint(pick);

    const pending = pickElementOverlay();
    overlay().dispatchEvent(
      new MouseEvent('pointermove', { bubbles: true, clientX: 20, clientY: 20 }),
    );
    expect(typeof holder.__pagehandPickAction).toBe('function');
    holder.__pagehandPickAction?.('parent');
    overlay().dispatchEvent(
      new MouseEvent('click', { bubbles: true, button: 0, clientX: 20, clientY: 20 }),
    );
    const result = await pending;
    expect(result.cancelled).toBe(false);
    if (!result.cancelled) {
      expect(result.element.tag).toBe('div');
      expect(result.element.selector).toBe('#hero > div');
    }
    expect(holder.__pagehandPickAction).toBeUndefined();

    const second = pickElementOverlay();
    holder.__pagehandPickAction?.('cancel');
    await expect(second).resolves.toMatchObject({ cancelled: true, reason: 'cancel' });
    expect(holder.__pagehandPickAction).toBeUndefined();
  });

  it('重复注入时让上一次以取消收尾，只保留一层提示', async () => {
    const first = pickElementOverlay();
    const second = pickElementOverlay();
    await expect(first).resolves.toMatchObject({ cancelled: true, reason: 'cancel' });
    expect(document.querySelectorAll('#pagehand-element-picker')).toHaveLength(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await expect(second).resolves.toMatchObject({ cancelled: true, reason: 'escape' });
  });
});
