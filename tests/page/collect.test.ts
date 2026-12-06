import { beforeEach, describe, expect, it } from 'vitest';
import {
  type CollectOutcome,
  type CollectSuccess,
  collectInPage,
  scrollCollectContainer,
} from '@/lib/page/collect';
import { collectInteractiveElements } from '@/lib/page/inspect';
import { resetRefStore } from '@/lib/page/ref-store';

function mount(html: string, title = '测试列表'): void {
  document.title = title;
  document.body.innerHTML = html;
}

function expectSuccess(result: CollectOutcome): CollectSuccess {
  if (!result.ok) throw new Error(`预期成功，实际 ${result.code}: ${result.message}`);
  return result;
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.title = '';
  resetRefStore();
});

function refOf(snapshot: ReturnType<typeof collectInteractiveElements>): string {
  const target = snapshot.elements.find((element) => element.relation === 'target');
  if (!target) throw new Error('inspect 没有返回 target ref');
  return target.ref;
}

describe('collectInPage 默认字段', () => {
  it('返回条数、文字和绝对链接', () => {
    mount(`
      <div class="item"><a href="/p/1">第一条</a></div>
      <div class="item"><a href="https://example.com/p/2">第二条</a></div>
    `);

    const result = expectSuccess(collectInPage({ selector: '.item' }));

    expect(result.count).toBe(2);
    expect(result.unique).toBe(2);
    expect(result.returned).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.items[0]?.text).toBe('第一条');
    expect(result.items[0]?.href).toBe(new URL('/p/1', location.href).href);
    expect(result.items[1]?.href).toBe('https://example.com/p/2');
  });

  it('折叠空白并截断过长文本', () => {
    mount(`<div class="item">  第一   行  ${'长'.repeat(350)}</div>`);

    const result = expectSuccess(collectInPage({ selector: '.item' }));
    const text = result.items[0]?.text ?? '';

    expect(text.startsWith('第一 行')).toBe(true);
    expect(text.length).toBe(300);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('collectInPage 自定义字段', () => {
  it('按字段选择器和属性取值', () => {
    mount(`
      <article class="card">
        <h3 class="title">商品 A</h3>
        <a class="link" href="/p/a">详情</a>
        <span class="price">¥10</span>
      </article>
      <article class="card">
        <h3 class="title">商品 B</h3>
        <a class="link" href="https://example.com/p/b">详情</a>
        <span class="price">¥20</span>
      </article>
    `);

    const result = expectSuccess(
      collectInPage({
        selector: '.card',
        fields: {
          title: { selector: '.title' },
          link: { selector: '.link', attr: 'href' },
          price: { selector: '.price' },
        },
      }),
    );

    expect(result.items[0]).toEqual({
      title: '商品 A',
      link: new URL('/p/a', location.href).href,
      price: '¥10',
    });
    expect(result.items[1]?.link).toBe('https://example.com/p/b');
  });

  it('字段选择器语法错误时明确报错', () => {
    mount('<div class="item">内容</div>');

    const result = collectInPage({
      selector: '.item',
      fields: { title: { selector: '.title[' } },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('selector_invalid');
      expect(result.message).toContain('字段「title」');
    }
  });

  it('javascript: 链接返回 null，不把可执行地址交给模型', () => {
    mount('<div class="item"><a class="link" href="javascript:alert(1)">点我</a></div>');

    const result = expectSuccess(
      collectInPage({
        selector: '.item',
        fields: {
          text: {},
          link: { selector: '.link', attr: 'href' },
        },
      }),
    );

    expect(result.items[0]?.text).toBe('点我');
    expect(result.items[0]?.link).toBeNull();
  });

  it('不返回 value、on* 这类敏感属性', () => {
    mount('<div class="item" value="secret" onclick="x()">可见</div>');

    const result = expectSuccess(
      collectInPage({
        selector: '.item',
        fields: {
          text: {},
          value: { attr: 'value' },
          click: { attr: 'onclick' },
        },
      }),
    );

    expect(result.items[0]?.text).toBe('可见');
    expect(result.items[0]?.value).toBeNull();
    expect(result.items[0]?.click).toBeNull();
  });
});

describe('collectInPage 去重和限额', () => {
  it('默认按文本去重，可以关闭', () => {
    mount(`
      <div class="item">重复</div>
      <div class="item">重复</div>
      <div class="item">唯一</div>
    `);

    const deduped = expectSuccess(collectInPage({ selector: '.item' }));
    expect(deduped.count).toBe(3);
    expect(deduped.unique).toBe(2);
    expect(deduped.returned).toBe(2);

    const all = expectSuccess(collectInPage({ selector: '.item', dedupe: false }));
    expect(all.unique).toBe(3);
    expect(all.returned).toBe(3);
  });

  it('limit 只截断返回项，不改变总数', () => {
    mount(Array.from({ length: 5 }, (_, i) => `<div class="item">第 ${i} 条</div>`).join(''));

    const result = expectSuccess(collectInPage({ selector: '.item', limit: 2 }));

    expect(result.count).toBe(5);
    expect(result.unique).toBe(5);
    expect(result.returned).toBe(2);
    expect(result.truncated).toBe(true);
  });
});

describe('collectInPage 失败模式', () => {
  it('选择器语法无效', () => {
    mount('<div class="item">内容</div>');

    const result = collectInPage({ selector: 'div[' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('selector_invalid');
  });

  it('没有匹配项', () => {
    mount('<div class="item">内容</div>');

    const result = collectInPage({ selector: '.missing' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('not_found');
  });

  it('匹配范围太宽', () => {
    mount('<div class="item">x</div>'.repeat(2001));

    const result = collectInPage({ selector: '.item' });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('too_broad');
      expect(result.count).toBe(2001);
    }
  });

  it('匹配到元素但没有可读文本', () => {
    mount('<div class="item"><img src="https://example.com/x.png"></div>');

    const result = collectInPage({ selector: '.item' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('empty_text');
  });
});

describe('collectInPage ref 目标', () => {
  it('只传 ref 时取同一组兄弟项', () => {
    mount(`
      <div id="list">
        <div class="card" tabindex="0">A</div>
        <div class="card" tabindex="0">B</div>
        <div class="card" tabindex="0">C</div>
      </div>
    `);
    const ref = refOf(
      collectInteractiveElements({ selector: '.card:nth-child(2)', includeHidden: true }),
    );

    const result = expectSuccess(collectInPage({ ref }));

    expect(result.count).toBe(3);
    expect(result.returned).toBe(3);
    expect(result.items.map((item) => item.text)).toEqual(['A', 'B', 'C']);
    expect(result.selector).toContain('同组兄弟');
  });

  it('ref 指向卡片内部元素时，上溯到同组卡片', () => {
    mount(`
      <div id="list">
        <div class="card"><span class="title">A</span></div>
        <div class="card"><span class="title">B</span></div>
        <div class="card"><span class="title">C</span></div>
      </div>
    `);
    const ref = refOf(
      collectInteractiveElements({ selector: '.card:nth-child(1) .title', includeHidden: true }),
    );

    const result = expectSuccess(collectInPage({ ref }));

    expect(result.count).toBe(3);
    expect(result.items.map((item) => item.text)).toEqual(['A', 'B', 'C']);
  });

  it('ref + selector 时在 ref 容器内取重复项', () => {
    mount(`
      <div id="list">
        <div class="item">A</div>
        <div class="item">B</div>
        <div class="item">C</div>
      </div>
    `);
    const ref = refOf(collectInteractiveElements({ selector: '#list', includeHidden: true }));

    const result = expectSuccess(collectInPage({ ref, selector: '.item' }));

    expect(result.count).toBe(3);
    expect(result.items.map((item) => item.text)).toEqual(['A', 'B', 'C']);
  });

  it('ref 失效时明确报错', () => {
    mount('<div class="item">A</div>');

    const result = collectInPage({ ref: 'e999' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ref_stale');
  });

  it('selector 和 ref 都没有时明确报错', () => {
    const result = collectInPage({});

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('selector_invalid');
  });
});

describe('scrollCollectContainer', () => {
  function scrollableList(html = '<div id="list">评论<div>暂时没有更多评论</div></div>') {
    mount(html);
    const list = document.querySelector('#list') as HTMLElement;
    let top = 0;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1000 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 500 });
    Object.defineProperty(list, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = value;
      },
    });
    return list;
  }

  it('滚到底并识别结束标记', async () => {
    scrollableList();

    const result = await scrollCollectContainer({
      container: '#list',
      maxRounds: 3,
      settleMs: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.rounds).toBe(1);
      expect(result.at_bottom).toBe(true);
      expect(result.end_marker).toContain('暂时没有更多评论');
      expect(result.stopped_by).toBe('end');
    }
  });

  it('容器不可滚动时明确报 no_scroll', async () => {
    mount('<div id="list">x</div>');
    const list = document.querySelector('#list') as HTMLElement;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 500 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 500 });

    const result = await scrollCollectContainer({ container: '#list', settleMs: 0 });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('no_scroll');
  });

  it('出现结束标记时，即使离底还有距离也算到底', async () => {
    const list = scrollableList(
      '<div id="list">评论<div>暂时没有更多评论</div><div class="footer">占位</div></div>',
    );
    let top = 0;
    Object.defineProperty(list, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(value, 300);
      },
    });

    const result = await scrollCollectContainer({
      container: '#list',
      maxRounds: 3,
      settleMs: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.end_marker).toContain('暂时没有更多评论');
      expect(result.stopped_by).toBe('end');
      expect(result.at_bottom).toBe(true);
    }
  });
});
