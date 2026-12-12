import { describe, expect, it } from 'vitest';
import { describeEmptyPage, type PageSignals } from '@/lib/page/empty-page';

function signals(overrides: Partial<PageSignals> = {}): PageSignals {
  return {
    readyState: 'complete',
    textChars: 0,
    elementCount: 0,
    scrollHeight: 0,
    iframeCount: 0,
    shadowRoots: 0,
    ...overrides,
  };
}

describe('空页面解释', () => {
  it('还在加载时先说没渲染完', () => {
    const verdict = describeEmptyPage({
      signals: signals({ readyState: 'loading', elementCount: 400 }),
      frameCount: 0,
    });
    expect(verdict.reason).toBe('loading');
    expect(verdict.text).toContain('readyState=loading');
    expect(verdict.text).toContain('等 1–2 秒');
  });

  it('几乎没有元素时判断为空文档', () => {
    const verdict = describeEmptyPage({ signals: signals({ elementCount: 2 }), frameCount: 0 });
    expect(verdict.reason).toBe('blank');
  });

  it('有子框架时指向 frame_id', () => {
    const verdict = describeEmptyPage({
      signals: signals({ elementCount: 300, iframeCount: 2 }),
      frameCount: 2,
    });
    expect(verdict.reason).toBe('iframe_only');
    expect(verdict.text).toContain('frame_id');
  });

  it('只有 shadow DOM 时说明读不到', () => {
    const verdict = describeEmptyPage({
      signals: signals({ elementCount: 300, shadowRoots: 3 }),
      frameCount: 0,
    });
    expect(verdict.reason).toBe('shadow_only');
    expect(verdict.text).toContain('shadow DOM');
  });

  it('渲染了但没有可见文字时建议截图', () => {
    const verdict = describeEmptyPage({
      signals: signals({ elementCount: 800, scrollHeight: 4_200 }),
      frameCount: 0,
    });
    expect(verdict.reason).toBe('no_visible_text');
    expect(verdict.text).toContain('screenshot');
    expect(verdict.text).toContain('元素 800 个');
  });

  it('普通空区域给出换选择器的建议', () => {
    const verdict = describeEmptyPage({
      signals: signals({ elementCount: 20 }),
      frameCount: 0,
    });
    expect(verdict.reason).toBe('no_text');
    expect(verdict.text).toContain('selector');
  });
});
