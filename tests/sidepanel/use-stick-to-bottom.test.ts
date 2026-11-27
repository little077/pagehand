import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStickToBottom } from '@/entrypoints/sidepanel/useStickToBottom';

type Connection = Parameters<typeof useStickToBottom>[0]['connection'];
type StickToBottom = ReturnType<typeof useStickToBottom>;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class ResizeObserverMock {
  static instances: ResizeObserverMock[] = [];

  readonly observed = new Set<Element>();
  readonly observe = vi.fn((target: Element) => {
    this.observed.add(target);
  });
  readonly unobserve = vi.fn((target: Element) => {
    this.observed.delete(target);
  });
  readonly disconnect = vi.fn(() => {
    this.observed.clear();
  });

  constructor(private readonly callback: ResizeObserverCallback) {
    ResizeObserverMock.instances.push(this);
  }

  trigger() {
    this.callback([], this as unknown as ResizeObserver);
  }
}

interface HarnessProps {
  connection: Connection;
  sessionId: string | null;
  busy: boolean;
}

interface Layout {
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
}

function HookHarness({
  connection,
  sessionId,
  busy,
  onRender,
}: HarnessProps & { onRender: (value: StickToBottom) => void }) {
  const viewportRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const value = useStickToBottom({ viewportRef, contentRef, connection, sessionId, busy });
  onRender(value);
  return createElement('main', { ref: viewportRef }, createElement('div', { ref: contentRef }));
}

let frames = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
let cleanups: Array<() => void> = [];

function flushFrames() {
  const pending = [...frames.values()];
  frames.clear();
  act(() => {
    for (const callback of pending) callback(performance.now());
  });
}

function advanceTime(milliseconds: number) {
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
}

async function renderHarness(initial: Partial<HarnessProps> = {}) {
  let props: HarnessProps = {
    connection: 'connecting',
    sessionId: null,
    busy: false,
    ...initial,
  };
  let value: StickToBottom | null = null;
  const render = () => {
    root.render(
      createElement(HookHarness, {
        ...props,
        onRender: (next) => {
          value = next;
        },
      }),
    );
  };

  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    render();
  });
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });

  const viewport = container.querySelector('main') as HTMLElement;
  const content = container.querySelector('main > div') as HTMLDivElement;
  const layout: Layout = { scrollHeight: 1000, clientHeight: 400, scrollTop: 600 };
  const instantWrites: number[] = [];
  const smoothCalls: Array<{ top: number; behavior: ScrollBehavior }> = [];

  Object.defineProperties(viewport, {
    scrollHeight: { configurable: true, get: () => layout.scrollHeight },
    clientHeight: { configurable: true, get: () => layout.clientHeight },
    scrollTop: {
      configurable: true,
      get: () => layout.scrollTop,
      set: (top: number) => {
        layout.scrollTop = top;
        instantWrites.push(top);
      },
    },
    scrollTo: {
      configurable: true,
      value: (options: ScrollToOptions) => {
        layout.scrollTop = options.top ?? 0;
        smoothCalls.push({
          top: options.top ?? 0,
          behavior: options.behavior ?? 'auto',
        });
      },
    },
  });

  return {
    viewport,
    content,
    layout,
    instantWrites,
    smoothCalls,
    get value() {
      if (!value) throw new Error('Hook 尚未渲染');
      return value;
    },
    async update(next: Partial<HarnessProps>) {
      props = { ...props, ...next };
      await act(async () => {
        render();
      });
    },
    resize() {
      const observer = ResizeObserverMock.instances.at(-1);
      if (!observer) throw new Error('ResizeObserver 尚未创建');
      act(() => observer.trigger());
    },
    scroll() {
      act(() => viewport.dispatchEvent(new Event('scroll')));
    },
    userScroll() {
      this.input('wheel');
      this.scroll();
    },
    input(type: 'wheel' | 'touchstart' | 'pointerdown' | 'keydown') {
      act(() => {
        viewport.dispatchEvent(
          type === 'keydown' ? new KeyboardEvent('keydown', { key: 'ArrowUp' }) : new Event(type),
        );
      });
    },
    scrollEnd() {
      act(() => viewport.dispatchEvent(new Event('scrollend')));
    },
    pointerUp() {
      act(() => window.dispatchEvent(new Event('pointerup')));
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  frames = new Map();
  nextFrameId = 1;
  cleanups = [];
  ResizeObserverMock.instances = [];
  vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = nextFrameId++;
    frames.set(id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });
});

afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('useStickToBottom', () => {
  it('ready 前不跟随，运行会话首次打开回底并合并同帧 resize', async () => {
    const harness = await renderHarness();
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);

    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    expect(harness.instantWrites).toEqual([600]);

    advanceTime(80);
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([800]);
    expect(harness.smoothCalls).toEqual([]);
  });

  it('历史会话只瞬时定位，后续内容增长不跟随', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'history', busy: false });
    flushFrames();
    expect(harness.instantWrites).toEqual([600]);

    advanceTime(80);
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
  });

  it('按 80px 解除、32px 恢复迟滞控制跟随', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);

    harness.layout.scrollTop = 520;
    harness.userScroll();
    harness.layout.scrollTop = 519;
    harness.userScroll();
    harness.instantWrites.length = 0;

    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);

    harness.layout.scrollTop = 768;
    harness.userScroll();
    harness.layout.scrollHeight = 1400;
    harness.resize();
    flushFrames();
    advanceTime(300);
    flushFrames();
    expect(harness.instantWrites).toEqual([1000]);
  });

  it('贴底阈值内的被动 scroll 不解除跟随', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);

    harness.layout.scrollHeight = 1032;
    harness.scroll();
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([600, 632]);
  });

  it('历史会话的被动贴底 scroll 不恢复跟随', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'history', busy: false });
    flushFrames();
    advanceTime(80);

    harness.scroll();
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
  });

  it('用户滚动意图消失后，被动 scroll 不改变 sticky', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'history', busy: false });
    flushFrames();
    advanceTime(80);

    harness.layout.scrollTop = 200;
    harness.userScroll();
    advanceTime(300);
    harness.layout.scrollTop = 568;
    harness.scroll();
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
  });

  it('锁内 resize 只记 pending，锁释放后补一帧', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();

    harness.layout.scrollHeight = 1400;
    harness.resize();
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([600]);

    advanceTime(79);
    expect(harness.instantWrites).toEqual([600]);
    advanceTime(1);
    expect(harness.instantWrites).toEqual([600]);
    flushFrames();
    expect(harness.instantWrites).toEqual([600, 1000]);
  });

  it('程序滚动锁内的 scroll 不修改 sticky', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();

    harness.layout.scrollTop = 0;
    harness.scroll();
    advanceTime(80);
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([800]);
  });

  it.each(['wheel', 'touchstart', 'pointerdown', 'keydown'] as const)(
    '%s 中断程序滚动，随后由 scroll 距离决定 sticky',
    async (type) => {
      const harness = await renderHarness();
      await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
      flushFrames();

      harness.layout.scrollHeight = 1400;
      harness.resize();
      flushFrames();
      harness.input(type);
      harness.layout.scrollTop = 0;
      harness.scroll();
      expect(harness.value.showButton).toBe(true);

      advanceTime(80);
      flushFrames();
      expect(harness.instantWrites).toEqual([600]);
    },
  );

  it('wheel 小幅上滚后，流式 resize 和停顿都不再抢滚动位置', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);

    harness.layout.scrollTop = 550;
    harness.userScroll();
    harness.instantWrites.length = 0;
    for (const scrollHeight of [1200, 1240, 1280]) {
      harness.layout.scrollHeight = scrollHeight;
      harness.resize();
      flushFrames();
      expect(harness.layout.scrollTop).toBe(550);
      expect(harness.instantWrites).toEqual([]);
    }

    advanceTime(300);
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
    expect(harness.layout.scrollTop).toBe(550);

    harness.layout.scrollHeight = 1320;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
    expect(harness.layout.scrollTop).toBe(550);
  });

  it('wheel 超过 80px 后，手势结束和持续输出都不恢复跟随', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);

    harness.layout.scrollTop = 519;
    harness.userScroll();
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    advanceTime(300);
    harness.layout.scrollHeight = 1400;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
    expect(harness.layout.scrollTop).toBe(519);
  });

  it('滚动条拖拽期间暂停跟随，pointerup 后按阈值恢复', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);

    harness.input('pointerdown');
    harness.layout.scrollTop = 550;
    harness.scroll();
    harness.instantWrites.length = 0;
    advanceTime(300);
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
    expect(harness.layout.scrollTop).toBe(550);

    harness.pointerUp();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
    expect(harness.layout.scrollTop).toBe(550);
  });

  it('滚动条拖拽超过 80px 后，pointerup 不恢复跟随', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);

    harness.input('pointerdown');
    harness.layout.scrollTop = 0;
    harness.scroll();
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    harness.pointerUp();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
    expect(harness.layout.scrollTop).toBe(0);
  });

  it('发送后的 forceFollow 瞬时回底并恢复自动跟随', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'history', busy: false });
    flushFrames();
    advanceTime(80);

    harness.layout.scrollTop = 200;
    harness.userScroll();
    expect(harness.value.showButton).toBe(true);
    harness.instantWrites.length = 0;

    act(() => harness.value.forceFollow());
    flushFrames();
    expect(harness.instantWrites).toEqual([600]);
    expect(harness.value.showButton).toBe(false);

    advanceTime(80);
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([600, 800]);
  });

  it('回底按钮只请求一次平滑滚动，增长在锁释放后补跟', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);

    harness.layout.scrollTop = 0;
    harness.userScroll();
    expect(harness.value.showButton).toBe(true);

    act(() => harness.value.scrollToBottom());
    expect(harness.value.showButton).toBe(false);
    flushFrames();
    expect(harness.smoothCalls).toEqual([{ top: 600, behavior: 'smooth' }]);

    harness.layout.scrollHeight = 1400;
    harness.resize();
    harness.resize();
    flushFrames();
    expect(harness.smoothCalls).toHaveLength(1);
    expect(harness.instantWrites).toEqual([600]);

    harness.scrollEnd();
    advanceTime(300);
    expect(harness.instantWrites).toEqual([600]);
    flushFrames();
    expect(harness.instantWrites).toEqual([600, 1000]);
    expect(harness.smoothCalls).toHaveLength(1);
  });

  it('平滑程序 scroll 直到 scrollend 都被忽略', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);
    harness.layout.scrollTop = 0;
    harness.userScroll();
    act(() => harness.value.scrollToBottom());
    flushFrames();
    advanceTime(300);

    harness.layout.scrollTop = 0;
    harness.scroll();
    expect(harness.value.showButton).toBe(false);

    harness.scrollEnd();
    harness.userScroll();
    expect(harness.value.showButton).toBe(true);
    expect(harness.instantWrites).toEqual([600]);
  });

  it('用户可以在平滑回底途中打断', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);
    harness.layout.scrollTop = 0;
    harness.userScroll();
    act(() => harness.value.scrollToBottom());
    flushFrames();

    harness.input('wheel');
    harness.layout.scrollTop = 0;
    harness.scroll();
    advanceTime(300);
    flushFrames();
    expect(harness.value.showButton).toBe(true);
    expect(harness.instantWrites).toEqual([600]);
  });

  it('viewport 变矮时也在下一帧贴底', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'running', busy: true });
    flushFrames();
    advanceTime(80);

    harness.layout.clientHeight = 300;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([600, 700]);
  });

  it('按钮按一屏阈值显示，并允许滚回 32px 内恢复', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'history', busy: false });
    flushFrames();
    advanceTime(80);

    harness.layout.scrollTop = 200;
    harness.userScroll();
    expect(harness.value.showButton).toBe(true);
    harness.layout.scrollTop = 201;
    harness.userScroll();
    expect(harness.value.showButton).toBe(false);
    harness.layout.scrollTop = 568;
    harness.userScroll();
    expect(harness.value.showButton).toBe(false);

    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    advanceTime(300);
    flushFrames();
    expect(harness.instantWrites).toEqual([800]);
  });

  it('同会话重连保持 sticky，不重新定位', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'same', busy: false });
    flushFrames();
    advanceTime(80);
    harness.layout.scrollTop = 568;
    harness.userScroll();
    harness.instantWrites.length = 0;

    await harness.update({ connection: 'lost' });
    await harness.update({ connection: 'ready' });
    flushFrames();
    expect(harness.instantWrites).toEqual([]);

    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    advanceTime(300);
    flushFrames();
    expect(harness.instantWrites).toEqual([800]);
  });

  it('同会话重连时的内容替换 scroll 不改变 sticky', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'same', busy: false });
    flushFrames();
    advanceTime(80);
    harness.layout.scrollTop = 200;
    harness.userScroll();

    await harness.update({ connection: 'lost' });
    await harness.update({ connection: 'ready' });
    harness.layout.scrollTop = 600;
    harness.scroll();
    advanceTime(80);
    harness.instantWrites.length = 0;

    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
  });

  it('同会话重连保护不阻挡真实用户滚动', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'same', busy: false });
    flushFrames();
    advanceTime(80);
    harness.layout.scrollTop = 200;
    harness.userScroll();

    await harness.update({ connection: 'lost' });
    await harness.update({ connection: 'ready' });
    harness.layout.scrollTop = 568;
    harness.userScroll();
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    advanceTime(300);
    flushFrames();
    expect(harness.instantWrites).toEqual([800]);
  });

  it('切换会话按 busy 初始化，并清理旧 rAF 回调', async () => {
    const harness = await renderHarness();
    await harness.update({ connection: 'ready', sessionId: 'history', busy: false });
    flushFrames();
    advanceTime(80);

    harness.resize();
    const staleFrame = [...frames.values()][0];
    await harness.update({ sessionId: 'running', busy: true });
    act(() => staleFrame?.(performance.now()));
    flushFrames();
    expect(harness.instantWrites).toEqual([600, 600]);

    advanceTime(80);
    harness.instantWrites.length = 0;
    await harness.update({ sessionId: 'next-history', busy: false });
    flushFrames();
    expect(harness.instantWrites).toEqual([600]);

    advanceTime(80);
    harness.instantWrites.length = 0;
    harness.layout.scrollHeight = 1200;
    harness.resize();
    flushFrames();
    expect(harness.instantWrites).toEqual([]);
  });
});
