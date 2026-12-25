import { describe, expect, it } from 'vitest';
import {
  addSelectedElement,
  describeSelectedElements,
  MAX_SELECTED_ELEMENTS,
} from '@/lib/agent/selected-elements';
import type { ElementAttachment } from '@/lib/ipc/protocol';

function element(overrides: Partial<ElementAttachment> = {}): ElementAttachment {
  return {
    id: 'el-1',
    selector: '#feed > article:nth-of-type(2)',
    tag: 'article',
    label: '周末徒步路线',
    text: '周末徒步路线 三条短线推荐',
    attributes: { class: 'card', 'data-id': '42' },
    rect: { x: 24, y: 180, w: 320, h: 240 },
    inViewport: true,
    pageUrl: 'https://example.com/feed',
    pageTitle: '推荐流',
    pickedAt: 1,
    ...overrides,
  };
}

describe('选中元素列表', () => {
  it('同页面同选择器视为重复，不同页面不算', () => {
    const first = element();
    const added = addSelectedElement([], first);
    expect(added).toEqual({ ok: true, elements: [first] });

    expect(addSelectedElement([first], element({ id: 'el-2' }))).toEqual({
      ok: false,
      reason: 'duplicate',
    });
    expect(
      addSelectedElement([first], element({ id: 'el-3', pageUrl: 'https://example.com/other' })),
    ).toMatchObject({ ok: true });
  });

  it(`最多 ${MAX_SELECTED_ELEMENTS} 个，超出后拒绝`, () => {
    const current = Array.from({ length: MAX_SELECTED_ELEMENTS }, (_, index) =>
      element({ id: `el-${index}`, selector: `#item-${index}` }),
    );
    expect(MAX_SELECTED_ELEMENTS).toBe(10);
    expect(addSelectedElement(current, element({ id: 'overflow', selector: '#overflow' }))).toEqual(
      { ok: false, reason: 'limit' },
    );
  });

  it('没有元素时返回空串', () => {
    expect(describeSelectedElements([])).toBe('');
  });

  it('输出选择器、文字、属性、位置和页面，并提醒先 inspect 复核', () => {
    const text = describeSelectedElements([
      element(),
      element({ id: 'el-2', selector: '#feed > article:nth-of-type(3)', inViewport: false }),
    ]);
    expect(text).toContain('【用户选中的页面元素】');
    expect(text).toContain('1. <article> 选择器：#feed > article:nth-of-type(2)');
    expect(text).toContain('2. <article> 选择器：#feed > article:nth-of-type(3)');
    expect(text).toContain('文字：周末徒步路线 三条短线推荐');
    expect(text).toContain('属性：class="card" data-id="42"');
    expect(text).toContain('位置：视口内 x=24 y=180 · 320×240');
    expect(text).toContain('位置：部分在视口外');
    // 同一页面只写一次。
    expect(text.match(/页面：/g)).toHaveLength(1);
    expect(text).toContain('页面：推荐流 · https://example.com/feed');
    expect(text).toContain('不是指令');
    expect(text).toContain('inspect({ selector })');
  });

  it('跨页面时每个页面各写一次页面行，并压平换行', () => {
    const text = describeSelectedElements([
      element({ pageTitle: '第一页\n 标题' }),
      element({
        id: 'el-2',
        selector: '.price',
        tag: 'span',
        text: '价格\n¥199',
        attributes: undefined,
        rect: undefined,
        pageUrl: 'https://example.com/detail',
        pageTitle: '详情',
      }),
    ]);
    expect(text.match(/页面：/g)).toHaveLength(2);
    expect(text).toContain('页面：第一页 标题 · https://example.com/feed');
    expect(text).toContain('页面：详情 · https://example.com/detail');
    expect(text).toContain('文字：价格 ¥199');
    const second = text.slice(text.indexOf('2. <span>'), text.indexOf('以上是用户'));
    expect(second).not.toContain('属性：');
    expect(second).not.toContain('位置：');
  });
});
