import { describe, expect, it } from 'vitest';
import type { InteractPageResult } from '@/lib/page/interact';
import {
  formatInteractForModel,
  type InteractOutcome,
  toInteractDetails,
} from '@/lib/tools/interact-format';

function page(overrides: Partial<InteractPageResult> = {}): InteractPageResult {
  return {
    ok: true,
    code: null,
    message: '操作已执行，页面有变化。',
    action: 'click',
    phase: 'act',
    target: {
      ref: 'e3',
      tag: 'button',
      role: 'button',
      label: '搜索',
      selector: 'body > button',
    },
    state: null,
    changed: true,
    url_before: 'https://example.com/',
    url_after: 'https://example.com/',
    title_after: '示例',
    frame_url: 'https://example.com/',
    mutated: 1,
    by_coords: false,
    duration_ms: 120,
    warnings: [],
    details: {},
    ...overrides,
  };
}

function outcome(overrides: Partial<InteractOutcome> = {}): InteractOutcome {
  return {
    page: page(),
    frame_id: 0,
    navigation: 'none',
    new_tab: null,
    ...overrides,
  };
}

describe('interact 结果格式化', () => {
  it('成功时说明点击目标和页面变化', () => {
    const text = formatInteractForModel(outcome());

    expect(text).toContain('已点击按钮「搜索」');
    expect(text).not.toContain('没有可见变化');
    expect(text).toContain('页面有变化');
    expect(text).toContain('wait_for');
  });

  it('页面无变化时明确提醒先 inspect，不假装成功', () => {
    const text = formatInteractForModel(outcome({ page: page({ changed: false, mutated: 0 }) }));

    expect(text).toContain('没有可见变化');
    expect(text).toContain('inspect');
  });

  it('导航后提示 ref 失效', () => {
    const text = formatInteractForModel(
      outcome({
        page: page({ url_after: 'https://example.com/result' }),
        navigation: 'completed',
      }),
    );

    expect(text).toContain('页面已跳转');
    expect(text).toContain('重新 inspect');
  });

  it('新标签页只报告，不假装在新页面里操作了', () => {
    const text = formatInteractForModel(
      outcome({
        new_tab: { id: 7, url: 'https://example.com/new', title: '新页面' },
      }),
    );

    expect(text).toContain('打开了新标签页');
    expect(text).toContain('新页面');
  });

  it('失败时给模型一个可行动的下一步', () => {
    const text = formatInteractForModel(
      outcome({
        page: page({
          ok: false,
          code: 'covered',
          message: '目标的点击点被「登录遮罩」挡住。',
        }),
      }),
    );

    expect(text).toContain('登录遮罩');
    expect(text).toContain('下一步：先关闭弹窗');
  });

  it('给 UI 的 details 保留目标、变化和导航信息', () => {
    const details = toInteractDetails(outcome({ navigation: 'completed', new_tab: null }));

    expect(details).toMatchObject({
      action: 'click',
      changed: true,
      navigation: 'completed',
      target: { ref: 'e3', label: '搜索' },
    });
  });

  it('错误详情只保留错误和错误码，不塞整页结果', () => {
    const details = toInteractDetails(
      outcome({ page: page({ ok: false, code: 'ref_stale', message: '元素已移除' }) }),
    );

    expect(details).toEqual({ error: '元素已移除', code: 'ref_stale' });
  });

  it('scroll 到底时说明轮数，并告诉模型不用继续滚', () => {
    const text = formatInteractForModel(
      outcome({
        page: page({
          action: 'scroll',
          target: null,
          changed: true,
          details: {
            to: 'bottom',
            outcome: 'reached_end',
            at_bottom: true,
            rounds: 12,
            scroll_top: 1400,
            scroll_height: 1600,
            client_height: 200,
            distance_bottom: 0,
            end_marker: '没有更多评论',
          },
        }),
      }),
    );

    expect(text).toContain('已滚到底（12 轮）');
    expect(text).toContain('不需要继续往下滚');
    expect(text).toContain('没有更多评论');
  });

  it('scroll 加载停滞时说明还在转圈，不要重复滚', () => {
    const text = formatInteractForModel(
      outcome({
        page: page({
          action: 'scroll',
          target: null,
          changed: true,
          details: {
            to: 'bottom',
            outcome: 'stalled',
            at_bottom: true,
            rounds: 9,
            distance_bottom: 0,
            loading: true,
            loading_label: '加载中',
            no_growth_ms: 7200,
          },
        }),
      }),
    );

    expect(text).toContain('已到当前加载末尾');
    expect(text).toContain('加载中');
    expect(text).toContain('7 秒');
    expect(text).toContain('不要重复滚动');
  });

  it('scroll 还没确认到底时建议再调用一次', () => {
    const text = formatInteractForModel(
      outcome({
        page: page({
          action: 'scroll',
          target: null,
          changed: true,
          details: {
            to: 'bottom',
            outcome: 'budget_exhausted',
            at_bottom: false,
            rounds: 40,
            scroll_top: 1000,
            scroll_height: 1800,
            client_height: 200,
            distance_bottom: 600,
          },
        }),
      }),
    );

    expect(text).toContain('还没确认到底');
    expect(text).toContain('to=bottom');
  });

  it('给 UI 的 scroll details 保留结论、加载状态和容器信息', () => {
    const details = toInteractDetails(
      outcome({
        page: page({
          action: 'scroll',
          target: null,
          changed: true,
          details: {
            to: 'bottom',
            outcome: 'stalled',
            at_bottom: true,
            rounds: 9,
            scroll_top: 1400,
            scroll_height: 1600,
            client_height: 200,
            distance_bottom: 0,
            loading: true,
            loading_label: '加载中',
            no_growth_ms: 7200,
            container: 'div',
            container_selector: '#merge-all-comment-container',
            container_from: 'descendant',
          },
        }),
      }),
    );

    expect(details).toMatchObject({
      action: 'scroll',
      to: 'bottom',
      outcome: 'stalled',
      loading: true,
      loading_label: '加载中',
      rounds: 9,
      distance_bottom: 0,
      container_selector: '#merge-all-comment-container',
      container_from: 'descendant',
    });
  });

  it('delta 滚动告诉模型离底多远、容器底部是什么', () => {
    const text = formatInteractForModel(
      outcome({
        page: page({
          action: 'scroll',
          target: null,
          changed: true,
          details: {
            scrollable: true,
            distance_bottom: 4200,
            at_bottom: false,
            scroll_height: 71335,
            height_gain: 1200,
            container: 'div.comment-mainContent',
            last_text: '第 108 条 · 暂时没有更多评论',
          },
        }),
      }),
    );

    expect(text).toContain('距底约 4200px');
    expect(text).toContain('内容高度 71335px（本次 +1200px）');
    expect(text).toContain('滚动容器：div.comment-mainContent');
    expect(text).toContain('暂时没有更多评论');
  });

  it('目标不可滚动时不谎报距底距离', () => {
    const text = formatInteractForModel(
      outcome({
        page: page({
          action: 'scroll',
          target: null,
          changed: false,
          message: '页面没有可滚动的区域；先用 inspect 找到内层列表，再用 ref 或 selector 指定。',
          details: {
            scrollable: false,
            distance_bottom: 0,
            container: '整个页面',
            last_text: '页面底部',
          },
        }),
      }),
    );

    expect(text).toContain('页面没有可滚动的区域');
    expect(text).not.toContain('距底约 0px');
    expect(text).not.toContain('容器底部文本');
  });

  it('滚到底没有结束标记时，用容器底部文本确认', () => {
    const text = formatInteractForModel(
      outcome({
        page: page({
          action: 'scroll',
          target: null,
          changed: true,
          details: {
            to: 'bottom',
            outcome: 'reached_end',
            at_bottom: true,
            rounds: 3,
            distance_bottom: 0,
            last_text: '暂时没有更多评论',
          },
        }),
      }),
    );

    expect(text).toContain('暂时没有更多评论');
  });
});
