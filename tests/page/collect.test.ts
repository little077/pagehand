import { beforeEach, describe, expect, it } from 'vitest';
import {
  type CollectOutcome,
  type CollectSuccess,
  cancelCollectScrollInPage,
  collectInPage,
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
  it('返回条数、文字和绝对链接', async () => {
    mount(`
      <div class="item"><a href="/p/1">第一条</a></div>
      <div class="item"><a href="https://example.com/p/2">第二条</a></div>
    `);

    const result = expectSuccess(await collectInPage({ selector: '.item' }));

    expect(result.count).toBe(2);
    expect(result.unique).toBe(2);
    expect(result.returned).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.items[0]?.text).toBe('第一条');
    expect(result.items[0]?.href).toBe(new URL('/p/1', location.href).href);
    expect(result.items[1]?.href).toBe('https://example.com/p/2');
  });

  it('折叠空白并截断过长文本', async () => {
    mount(`<div class="item">  第一   行  ${'长'.repeat(350)}</div>`);

    const result = expectSuccess(await collectInPage({ selector: '.item' }));
    const text = result.items[0]?.text ?? '';

    expect(text.startsWith('第一 行')).toBe(true);
    expect(text.length).toBe(300);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('collectInPage 自定义字段', () => {
  it('按字段选择器和属性取值', async () => {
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
      await collectInPage({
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

  it('字段选择器语法错误时明确报错', async () => {
    mount('<div class="item">内容</div>');

    const result = await collectInPage({
      selector: '.item',
      fields: { title: { selector: '.title[' } },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('selector_invalid');
      expect(result.message).toContain('字段「title」');
    }
  });

  it('javascript: 链接返回 null，不把可执行地址交给模型', async () => {
    mount('<div class="item"><a class="link" href="javascript:alert(1)">点我</a></div>');

    const result = expectSuccess(
      await collectInPage({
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

  it('不返回 value、on* 这类敏感属性', async () => {
    mount('<div class="item" value="secret" onclick="x()">可见</div>');

    const result = expectSuccess(
      await collectInPage({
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
  it('默认按文本去重，可以关闭', async () => {
    mount(`
      <div class="item">重复</div>
      <div class="item">重复</div>
      <div class="item">唯一</div>
    `);

    const deduped = expectSuccess(await collectInPage({ selector: '.item' }));
    expect(deduped.count).toBe(3);
    expect(deduped.unique).toBe(2);
    expect(deduped.returned).toBe(2);

    const all = expectSuccess(await collectInPage({ selector: '.item', dedupe: false }));
    expect(all.unique).toBe(3);
    expect(all.returned).toBe(3);
  });

  it('limit 只截断返回项，不改变总数', async () => {
    mount(Array.from({ length: 5 }, (_, i) => `<div class="item">第 ${i} 条</div>`).join(''));

    const result = expectSuccess(await collectInPage({ selector: '.item', limit: 2 }));

    expect(result.count).toBe(5);
    expect(result.unique).toBe(5);
    expect(result.returned).toBe(2);
    expect(result.truncated).toBe(true);
  });
});

describe('collectInPage 失败模式', () => {
  it('选择器语法无效', async () => {
    mount('<div class="item">内容</div>');

    const result = await collectInPage({ selector: 'div[' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('selector_invalid');
  });

  it('没有匹配项', async () => {
    mount('<div class="item">内容</div>');

    const result = await collectInPage({ selector: '.missing' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('not_found');
  });

  it('匹配范围太宽', async () => {
    mount('<div class="item">x</div>'.repeat(2001));

    const result = await collectInPage({ selector: '.item' });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('too_broad');
      expect(result.count).toBe(2001);
    }
  });

  it('匹配到元素但没有可读文本', async () => {
    mount('<div class="item"><img src="https://example.com/x.png"></div>');

    const result = await collectInPage({ selector: '.item' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('empty_text');
  });
});

describe('collectInPage ref 目标', () => {
  it('只传 ref 时取同一组兄弟项', async () => {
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

    const result = expectSuccess(await collectInPage({ ref }));

    expect(result.count).toBe(3);
    expect(result.returned).toBe(3);
    expect(result.items.map((item) => item.text)).toEqual(['A', 'B', 'C']);
    expect(result.selector).toContain('同组兄弟');
  });

  it('ref 指向卡片内部元素时，上溯到同组卡片', async () => {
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

    const result = expectSuccess(await collectInPage({ ref }));

    expect(result.count).toBe(3);
    expect(result.items.map((item) => item.text)).toEqual(['A', 'B', 'C']);
  });

  it('ref + selector 时在 ref 容器内取重复项', async () => {
    mount(`
      <div id="list">
        <div class="item">A</div>
        <div class="item">B</div>
        <div class="item">C</div>
      </div>
    `);
    const ref = refOf(collectInteractiveElements({ selector: '#list', includeHidden: true }));

    const result = expectSuccess(await collectInPage({ ref, selector: '.item' }));

    expect(result.count).toBe(3);
    expect(result.items.map((item) => item.text)).toEqual(['A', 'B', 'C']);
  });

  it('ref 失效时明确报错', async () => {
    mount('<div class="item">A</div>');

    const result = await collectInPage({ ref: 'e999' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('ref_stale');
  });

  it('selector 和 ref 都没有时明确报错', async () => {
    const result = await collectInPage({});

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('selector_invalid');
  });
});

describe('collectInPage 滚动采集', () => {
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

  it('首屏排除隐藏、滚出容器或被遮住的卡片，保留部分可见项', async () => {
    const list = scrollableList(
      '<div id="list"><p>A</p><p>B</p><p>C</p><p style="opacity:0">D</p><p>E</p></div>',
    );
    list.style.overflow = 'auto';
    list.getBoundingClientRect = () => new DOMRect(0, 80, 300, 500);
    const rows = list.querySelectorAll('p');
    rows.forEach((el, i) => {
      el.getBoundingClientRect = () => new DOMRect(0, [0, 60, 580, 160, 240][i], 250, 50);
    });
    const hit = document.elementFromPoint;
    document.elementFromPoint = (_x, y) =>
      y >= 240 ? document.createElement('nav') : rows.item(1);
    try {
      const result = expectSuccess(await collectInPage({ selector: 'p', viewportOnly: true }));
      expect(result.items.map((item) => item.text)).toEqual(['B']);
      expect(result.count).toBe(1);
      expect(list.scrollTop).toBe(0);
    } finally {
      document.elementFromPoint = hit;
    }
  });

  it('next 只返回滚动后的一屏，区分重叠和新行', async () => {
    const list = scrollableList('<div id="list"><p>A</p><p>B</p><p>C</p><p>D</p></div>');
    list.style.overflow = 'auto';
    list.getBoundingClientRect = () => new DOMRect(0, 0, 300, 500);
    list.querySelectorAll('p').forEach((el, i) => {
      el.getBoundingClientRect = () => new DOMRect(0, i * 320 - list.scrollTop, 250, 250);
    });
    const request = {
      selector: 'p',
      scroll: { to: 'next' as const, container: '#list', settleMs: 0 },
    };
    const result = expectSuccess(await collectInPage(request));
    expect(list.scrollTop).toBe(425);
    expect(result.items.map((item) => item.text)).toEqual(['B', 'C']);
    expect(result.scroll).toMatchObject({
      rounds: 1,
      stopped_by: 'next',
      moved: true,
      new_items: 1,
      at_bottom: false,
    });
    expect(result.scan_truncated).toBe(false);
    const second = expectSuccess(await collectInPage(request));
    expect(second.scroll).toMatchObject({ rounds: 1, at_bottom: true });
    const third = expectSuccess(await collectInPage(request));
    expect(third.scroll).toMatchObject({ moved: false, new_items: 0 });
  });

  it('容器只露出 200 像素时连续两屏不会跳过中间行', async () => {
    const list = scrollableList('<div id="list"><p>A</p><p>B</p><p>C</p><p>D</p></div>');
    list.style.overflow = 'auto';
    const top = window.innerHeight - 200;
    list.getBoundingClientRect = () => new DOMRect(0, top, 300, 500);
    list.querySelectorAll('p').forEach((el, i) => {
      el.getBoundingClientRect = () => new DOMRect(0, top + i * 150 - list.scrollTop, 200, 90);
    });
    const request = {
      selector: 'p',
      scroll: { to: 'next' as const, container: '#list', settleMs: 0 },
    };
    expect(expectSuccess(await collectInPage(request)).items.map((item) => item.text)).toEqual([
      'B',
      'C',
    ]);
    expect(list.scrollTop).toBe(170);
    expect(expectSuccess(await collectInPage(request)).items.map((item) => item.text)).toEqual([
      'C',
      'D',
    ]);
    list.getBoundingClientRect = () => new DOMRect(0, window.innerHeight + 5, 300, 500);
    expect(await collectInPage(request)).toMatchObject({ code: 'no_scroll' });
    expect(list.scrollTop).toBe(340);
  });

  it('右侧固定详情面板不阻止左侧列表前进', async () => {
    const list = scrollableList(
      '<div id="list"><p>A</p></div><aside style="position:fixed"></aside>',
    );
    const aside = document.querySelector('aside') as HTMLElement;
    list.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
    aside.getBoundingClientRect = () => new DOMRect(300, 0, 300, 500);
    const hit = document.elementFromPoint;
    document.elementFromPoint = (x) => (x > 300 ? aside : null);
    try {
      const result = expectSuccess(
        await collectInPage({
          selector: 'p',
          scroll: { to: 'next', container: '#list', settleMs: 0 },
        }),
      );
      expect(result.scroll?.moved).toBe(true);
      expect(list.scrollTop).toBe(425);
    } finally {
      document.elementFromPoint = hit;
    }
  });

  it('达到本次去重目标即停，保留最后一屏', async () => {
    const list = scrollableList('<div id="list"><p>A</p><p>A</p></div>');
    const request = { selector: 'p', scroll: { container: '#list', settleMs: 0 } };
    const initial = expectSuccess(await collectInPage({ ...request, maxNewItems: 1 }));
    expect(initial.scroll).toMatchObject({ rounds: 0, stopped_by: 'items' });
    expect(list.scrollTop).toBe(0);
    Object.defineProperty(list, 'scrollTop', {
      get: () => 0,
      set: () => {
        list.innerHTML = '<p>B</p><p>C</p>';
      },
    });
    const next = expectSuccess(await collectInPage({ ...request, maxNewItems: 2 }));
    expect(next.scroll).toMatchObject({ rounds: 1, stopped_by: 'items' });
    expect(next.unique).toBe(3);
  });

  it('滚到底并识别结束标记', async () => {
    scrollableList();

    const result = await collectInPage({
      selector: '#list',
      scroll: {
        container: '#list',
        maxRounds: 3,
        settleMs: 0,
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.scroll?.rounds).toBe(1);
      expect(result.scroll?.at_bottom).toBe(true);
      expect(result.scroll?.end_marker).toContain('暂时没有更多评论');
      expect(result.scroll?.stopped_by).toBe('end');
    }
  });

  it('虚拟列表复用两行节点，累计首屏、中间和尾屏，limit 只限制返回样本', async () => {
    const list = scrollableList(
      '<div id="list"><div class="item">第1条</div><div class="item">第2条</div></div>',
    );
    const rows = list.querySelectorAll('.item');
    let top = 0;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(list, 'scrollTop', {
      get: () => top,
      set: (next: number) => {
        top = Math.min(1500, next);
        rows.forEach((row, i) => {
          row.textContent = `第${Math.floor(top / 250) + i + 1}条`;
        });
      },
    });
    const result = expectSuccess(
      await collectInPage({
        selector: '.item',
        limit: 5,
        scroll: { container: '#list', settleMs: 0 },
      }),
    );
    expect(result.items.map((item) => item.text)).toEqual([
      '第1条',
      '第2条',
      '第3条',
      '第4条',
      '第5条',
    ]);
    expect(result).toMatchObject({
      count: 8,
      unique: 8,
      returned: 5,
      truncated: true,
      scan_truncated: false,
      scroll: { at_bottom: true, stopped_by: 'stable' },
    });
  });

  it('关闭去重保留同屏重复项，重复观察同一行不累加，跨屏同文按行标识区分', async () => {
    const list = scrollableList(
      '<div id="list"><div class="item" data-id="1">相同</div><div class="item" data-id="2">相同</div></div>',
    );
    const rows = list.querySelectorAll('.item');
    let top = 0;
    Object.defineProperty(list, 'scrollTop', {
      get: () => top,
      set: (next: number) => {
        top = Math.min(500, next);
        rows.forEach((row, i) => {
          row.setAttribute('data-id', String(i + 2));
        });
      },
    });
    const result = expectSuccess(
      await collectInPage({
        selector: '.item',
        dedupe: false,
        scroll: { container: '#list', settleMs: 0 },
      }),
    );
    expect(result).toMatchObject({ count: 3, unique: 3, returned: 3, truncated: false });
  });

  it('没滚到末尾遇到轮数上限，不能因为预先渲染的页脚而声称已采全', async () => {
    const list = scrollableList(
      '<div id="list"><div class="item">一</div><footer>已经到底</footer></div>',
    );
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 9000 });
    const result = expectSuccess(
      await collectInPage({
        selector: '.item',
        scroll: { container: '#list', maxRounds: 1, settleMs: 0 },
      }),
    );
    expect(result).toMatchObject({
      count: 1,
      unique: 1,
      truncated: true,
      scan_truncated: true,
      scroll: { at_bottom: false, end_marker: null, stopped_by: 'rounds' },
    });
  });

  it('同一行的内容变化时更新原样本，不重复计数', async () => {
    const list = scrollableList('<div id="list"><div class="item" data-id="A">加载中</div></div>');
    Object.defineProperty(list, 'scrollTop', {
      get: () => 500,
      set: () => {
        list.innerHTML = '<div class="item" data-id="A">已加载</div>';
      },
    });
    const result = expectSuccess(
      await collectInPage({ selector: '.item', scroll: { container: '#list', settleMs: 0 } }),
    );
    expect(result).toMatchObject({ count: 1, unique: 1, items: [{ text: '已加载' }] });
  });

  it('后续一屏超出扫描上限时，保留已采集的内容并标记截断', async () => {
    const list = scrollableList('<div id="list"><div class="item">首条</div></div>');
    Object.defineProperty(list, 'scrollTop', {
      get: () => 0,
      set: () => {
        list.innerHTML = '<div class="item">新条目</div>'.repeat(2001);
      },
    });
    const result = expectSuccess(
      await collectInPage({ selector: '.item', scroll: { container: '#list', settleMs: 0 } }),
    );
    expect(result).toMatchObject({
      count: 1,
      items: [{ text: '首条' }],
      scan_truncated: true,
      scroll: { stopped_by: 'budget' },
    });
  });

  it('用尽轮次且尚无匹配项时报告未扫描完', async () => {
    scrollableList('<div id="list">加载中</div>');
    const result = await collectInPage({
      selector: '.item',
      scroll: { container: '#list', maxRounds: 1, settleMs: 0 },
    });
    expect(result).toMatchObject({ ok: false, code: 'budget_exhausted', count: 0 });
  });

  it('容器不可滚动时明确报 no_scroll', async () => {
    mount('<div id="list">x</div>');
    const list = document.querySelector('#list') as HTMLElement;
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 500 });
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 500 });

    const result = await collectInPage({
      selector: '#list',
      scroll: { container: '#list', settleMs: 0 },
    });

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

    const result = await collectInPage({
      selector: '#list',
      scroll: {
        container: '#list',
        maxRounds: 3,
        settleMs: 0,
      },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.scroll?.end_marker).toContain('暂时没有更多评论');
      expect(result.scroll?.stopped_by).toBe('end');
      expect(result.scroll?.at_bottom).toBe(true);
    }
  });

  it('停止令牌命中时滚动循环立即退出，已经采到的条目仍返回', async () => {
    scrollableList('<div id="list"><div class="item">一</div><div class="item">二</div></div>');
    cancelCollectScrollInPage('stop-1');
    try {
      const result = expectSuccess(
        await collectInPage({
          selector: '.item',
          abortToken: 'stop-1',
          scroll: { container: '#list', maxRounds: 10, settleMs: 0 },
        }),
      );
      expect(result.scroll?.rounds).toBe(0);
      expect(result.items).toHaveLength(2);
    } finally {
      delete (globalThis as unknown as Record<string, unknown>).__pagehandCollectAbortToken;
    }
  });
});
