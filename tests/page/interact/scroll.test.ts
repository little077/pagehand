import { beforeEach, describe, expect, it } from 'vitest';
import { cancelPageInteraction, runInteraction } from '@/lib/page/interact';
import { mount, resetPage, stubTopElement } from './support';

beforeEach(resetPage);

interface Metrics {
  height: number;
  client: number;
  top: number;
}

/** happy-dom 不排版，滚动尺寸手动打桩；growBy 模拟懒加载长出新内容。 */
function stubScroll(element: HTMLElement, initial: Metrics, growBy = 0): Metrics {
  const metrics = { ...initial };
  let grown = false;
  Object.defineProperty(element, 'clientHeight', { configurable: true, get: () => metrics.client });
  Object.defineProperty(element, 'scrollHeight', { configurable: true, get: () => metrics.height });
  Object.defineProperty(element, 'scrollTop', {
    configurable: true,
    get: () => metrics.top,
    set: (value: number) => {
      metrics.top = value;
      if (growBy > 0 && !grown) {
        grown = true;
        setTimeout(() => {
          metrics.height += growBy;
        }, 60);
      }
    },
  });
  return metrics;
}

describe('interact scroll 绝对定位', () => {
  it('to=bottom 直接滚到容器最底并报告位置', async () => {
    mount('<div id="list" style="overflow-y: auto">x</div>');
    const list = document.querySelector('#list') as HTMLElement;
    const metrics = stubScroll(list, { height: 1000, client: 200, top: 0 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#list',
      to: 'bottom',
      settleMs: 200,
    });

    expect(result.ok).toBe(true);
    expect(result.changed).toBe(true);
    expect(metrics.top).toBe(800);
    expect(result.details).toMatchObject({
      to: 'bottom',
      at_bottom: true,
      grew: false,
      scroll_top: 800,
      scroll_height: 1000,
      client_height: 200,
      distance_bottom: 0,
      container_from: 'self',
    });
  });

  it('目标是不可滚的外层时，自动选择内部真正的滚动区', async () => {
    mount('<div id="wrap"><div id="inner" style="overflow-y: auto">x</div></div>');
    const inner = document.querySelector('#inner') as HTMLElement;
    const metrics = stubScroll(inner, { height: 1000, client: 200, top: 0 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#wrap',
      to: 'bottom',
      settleMs: 200,
    });

    expect(metrics.top).toBe(800);
    expect(result.details).toMatchObject({
      at_bottom: true,
      container_from: 'descendant',
      container_selector: '#inner',
    });
  });

  it('delta 滚动也走同一套容器解析：外层目标会下沉到内层列表', async () => {
    mount('<div id="wrap"><div id="inner" style="overflow-y: auto">x</div></div>');
    const inner = document.querySelector('#inner') as HTMLElement;
    const metrics = stubScroll(inner, { height: 1000, client: 200, top: 0 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#wrap',
      deltaY: 300,
    });

    expect(metrics.top).toBe(300);
    expect(result.changed).toBe(true);
    expect(result.details).toMatchObject({
      container_from: 'descendant',
      container_selector: '#inner',
      scroll_top: 300,
    });
  });

  it('外层容器有多个可滚动区域且大小接近时，不猜，返回候选', async () => {
    mount(
      '<div id="wrap"><div id="first" style="overflow-y: auto">a</div><div id="second" style="overflow-y: auto">b</div></div>',
    );
    const first = document.querySelector('#first') as HTMLElement;
    const second = document.querySelector('#second') as HTMLElement;
    stubScroll(first, { height: 1000, client: 200, top: 0 });
    stubScroll(second, { height: 900, client: 200, top: 0 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#wrap',
      to: 'bottom',
      settleMs: 0,
    });

    expect(result.ok).toBe(false);
    expect(result.code).toBe('ambiguous_container');
    expect(result.message).toContain('#first');
    expect(result.message).toContain('#second');
  });

  it('多个可滚动区域里有一个明显更大时，自动选它', async () => {
    mount(
      '<div id="wrap"><div id="main" style="overflow-y: auto">a</div><div id="side" style="overflow-y: auto">b</div></div>',
    );
    const main = document.querySelector('#main') as HTMLElement;
    const side = document.querySelector('#side') as HTMLElement;
    stubScroll(main, { height: 1000, client: 200, top: 0 });
    stubScroll(side, { height: 300, client: 200, top: 0 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#wrap',
      to: 'bottom',
      settleMs: 0,
    });

    expect(result.ok).toBe(true);
    expect(result.details).toMatchObject({
      container_from: 'descendant',
      container_selector: '#main',
    });
  });

  it('滚到底后等懒加载变长，如实报告新高度', async () => {
    mount('<div id="list" style="overflow-y: auto">x</div>');
    const list = document.querySelector('#list') as HTMLElement;
    const metrics = stubScroll(list, { height: 1000, client: 200, top: 0 }, 400);

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#list',
      to: 'bottom',
      settleMs: 300,
    });

    expect(metrics.height).toBe(1400);
    expect(result.details).toMatchObject({
      before_height: 1000,
      scroll_height: 1400,
      grew: true,
      at_bottom: false,
      distance_bottom: 400,
    });
  });

  it('到底还在转圈时报告 loading，不冒充到底', async () => {
    mount(
      '<div id="list" style="overflow-y: auto">x<div class="loading-spinner">加载中</div></div>',
    );
    const list = document.querySelector('#list') as HTMLElement;
    stubScroll(list, { height: 1000, client: 200, top: 0 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#list',
      to: 'bottom',
      settleMs: 200,
    });

    expect(result.details).toMatchObject({
      at_bottom: true,
      grew: false,
      loading: true,
      loading_label: '加载中',
      end_marker: null,
    });
  });

  it('页面有“没有更多”时识别为结束标记', async () => {
    mount('<div id="list" style="overflow-y: auto">x 没有更多评论</div>');
    const list = document.querySelector('#list') as HTMLElement;
    stubScroll(list, { height: 1000, client: 200, top: 0 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#list',
      to: 'bottom',
      settleMs: 200,
    });

    expect(result.details).toMatchObject({ at_bottom: true, end_marker: '没有更多评论' });
  });

  it('to=top 回到顶部并报告位置', async () => {
    mount('<div id="list" style="overflow-y: auto">x</div>');
    const list = document.querySelector('#list') as HTMLElement;
    const metrics = stubScroll(list, { height: 1000, client: 200, top: 500 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#list',
      to: 'top',
    });

    expect(metrics.top).toBe(0);
    expect(result.changed).toBe(true);
    expect(result.details).toMatchObject({ to: 'top', scroll_top: 0, at_bottom: false });
  });

  it('相对滚动仍按 delta 执行，并补充滚动位置', async () => {
    mount('<div id="list" style="overflow-y: auto">x</div>');
    const list = document.querySelector('#list') as HTMLElement;
    const metrics = stubScroll(list, { height: 1000, client: 200, top: 0 });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#list',
      deltaY: 300,
    });

    expect(metrics.top).toBe(300);
    expect(result.changed).toBe(true);
    expect(result.details).toMatchObject({ scroll_top: 300, scroll_height: 1000 });
  });

  it('不指定目标时，按视口中心自动选中内层滚动容器', async () => {
    mount('<div id="list" style="overflow-y: auto"><p id="hit">x</p></div>');
    const list = document.querySelector('#list') as HTMLElement;
    const hit = document.querySelector('#hit') as HTMLElement;
    const metrics = stubScroll(list, { height: 1000, client: 200, top: 0 });
    stubTopElement(hit);

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      to: 'bottom',
      settleMs: 20,
    });

    expect(metrics.top).toBe(800);
    expect(result.details).toMatchObject({
      container_from: 'center',
      container_selector: '#list',
      scrollable: true,
      at_bottom: true,
    });
  });

  it('不指定目标时，delta 滚动也落在内层容器上', async () => {
    mount('<div id="list" style="overflow-y: auto"><p id="hit">x</p></div>');
    const list = document.querySelector('#list') as HTMLElement;
    const hit = document.querySelector('#hit') as HTMLElement;
    const metrics = stubScroll(list, { height: 1000, client: 200, top: 0 });
    stubTopElement(hit);

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      deltaY: 300,
    });

    expect(metrics.top).toBe(300);
    expect(result.details).toMatchObject({
      container_from: 'center',
      scroll_top: 300,
      scrollable: true,
    });
  });

  it('不指定目标时，auto 会把滚动范围收窄到浮层内的列表', async () => {
    mount(`
      <div id="page">背景</div>
      <div id="overlay" data-width="1200" data-height="900" style="position: fixed; z-index: 10">
        <div id="comments" style="overflow-y: auto">评论</div>
      </div>
    `);
    const comments = document.querySelector('#comments') as HTMLElement;
    const metrics = stubScroll(comments, { height: 1000, client: 200, top: 0 });
    stubTopElement(comments);

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      to: 'bottom',
      settleMs: 20,
    });

    expect(metrics.top).toBe(800);
    expect(result.details).toMatchObject({
      container_from: 'overlay',
      container_selector: '#comments',
      at_bottom: true,
    });
  });

  it('浮层内没有可滚动区域时，不滚背景，明确报 overlay_no_scroll', async () => {
    mount(`
      <div id="page">背景</div>
      <div id="overlay" data-width="1200" data-height="900" style="position: fixed; z-index: 10">
        <p id="hit">静态</p>
      </div>
    `);
    const hit = document.querySelector('#hit') as HTMLElement;
    stubTopElement(hit);

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      to: 'bottom',
      settleMs: 20,
    });

    expect(result.ok).toBe(false);
    expect(result.code).toBe('overlay_no_scroll');
  });

  it('浮层内有多个接近的可滚动区域时，返回候选而不是猜', async () => {
    mount(`
      <div id="overlay" data-width="1200" data-height="900" style="position: fixed; z-index: 10">
        <div id="first" style="overflow-y: auto">a</div>
        <div id="second" style="overflow-y: auto">b</div>
      </div>
    `);
    const first = document.querySelector('#first') as HTMLElement;
    const second = document.querySelector('#second') as HTMLElement;
    stubScroll(first, { height: 1000, client: 200, top: 0 });
    stubScroll(second, { height: 900, client: 200, top: 0 });
    stubTopElement(first);

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      to: 'bottom',
      settleMs: 20,
    });

    expect(result.ok).toBe(false);
    expect(result.code).toBe('ambiguous_container');
    expect(result.message).toContain('#first');
    expect(result.message).toContain('#second');
  });

  it('页面没有可滚动区域时，不谎报到底', async () => {
    mount('<div>静态内容</div>');
    Object.defineProperty(window, 'scrollTo', { value: () => undefined, configurable: true });

    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      to: 'bottom',
      settleMs: 20,
    });

    expect(result.details).toMatchObject({ scrollable: false, at_bottom: false });
    expect(result.message).toContain('没有可垂直滚动');
  });

  it('等待懒加载期间收到停止信号，立即结束剩余等待', async () => {
    mount('<div id="list" style="overflow-y: auto">x</div>');
    const list = document.querySelector('#list') as HTMLElement;
    stubScroll(list, { height: 1000, client: 200, top: 0 });
    setTimeout(() => cancelPageInteraction(), 100);

    const started = Date.now();
    const result = await runInteraction({
      phase: 'act',
      action: 'scroll',
      selector: '#list',
      to: 'bottom',
      settleMs: 2500,
    });

    expect(Date.now() - started).toBeLessThan(1500);
    expect(result.ok).toBe(true);
    expect(Number((result.details as { waited_ms?: number }).waited_ms)).toBeLessThan(1500);
  });
});
