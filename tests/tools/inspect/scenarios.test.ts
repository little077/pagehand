import { beforeEach, describe, expect, it } from 'vitest';
import { collectInteractiveElements } from '@/lib/page/inspect';
import { formatInspectForModel } from '@/lib/tools/inspect-format';
import { mount, resetPage, stubTopElement } from './support';

beforeEach(resetPage);

describe('inspect 用户场景', () => {
  it('填表前先找字段：密码框不会泄露给模型', () => {
    mount(`
      <form id="login-form">
        <label for="email">邮箱</label>
        <input id="email" type="email" placeholder="请输入邮箱" />
        <label for="pwd">密码</label>
        <input id="pwd" type="password" placeholder="请输入密码" />
        <button type="submit">登录</button>
      </form>
    `);

    const snapshot = collectInteractiveElements({ selector: '#login-form' });
    const text = formatInspectForModel(snapshot);

    expect(snapshot.elements.map((element) => element.label)).toEqual(['邮箱', '登录']);
    expect(text).not.toContain('请输入密码');
    expect(text).toContain('密码框不会出现');
  });

  it('银行卡和验证码的值不会出现在快照里', () => {
    mount(`
      <input id="card" name="card" autocomplete="cc-number" value="4111111111111111" />
      <input id="otp" autocomplete="one-time-code" value="123456" />
    `);

    const snapshot = collectInteractiveElements({ includeHidden: true });

    expect(snapshot.elements.every((element) => element.value === null)).toBe(true);
  });

  it('商品列表里按文字找到所有“加入购物车”，再按顺序选第二个', () => {
    mount(`
      <ul>
        <li><span>键盘 A</span><button>加入购物车</button></li>
        <li><span>键盘 B</span><button>加入购物车</button></li>
        <li><span>键盘 C</span><button>加入购物车</button></li>
      </ul>
    `);

    const snapshot = collectInteractiveElements({ text: '加入购物车' });

    expect(snapshot.total).toBe(3);
    expect(snapshot.elements.map((element) => element.ref)).toEqual(['e1', 'e2', 'e3']);
    expect(snapshot.elements.every((element) => element.label === '加入购物车')).toBe(true);

    const second = snapshot.elements[1];
    if (!second) throw new Error('missing second button');
    expect(second.ref).toBe('e2');
    expect(second.selector).toContain('li:nth-of-type(2)');
  });

  it('用户问“为什么点不动”时，说明被遮挡和鼠标穿透', () => {
    mount(`
      <button>提交订单</button>
      <button id="ghost" style="pointer-events:none">幽灵按钮</button>
      <div id="mask" aria-label="登录弹窗遮罩"></div>
    `);
    const mask = document.getElementById('mask');
    if (!mask) throw new Error('missing mask');
    stubTopElement(mask);

    const snapshot = collectInteractiveElements({});
    const text = formatInspectForModel(snapshot);

    expect(text).toContain('被遮挡（覆盖它的是 登录弹窗遮罩）');
    expect(text).toContain('鼠标穿透');
  });

  it('只看弹窗里的按钮，避免把整页按钮都列出来', () => {
    mount(`
      <button>页头登录</button>
      <div id="modal">
        <button>同意</button>
        <button>拒绝</button>
      </div>
      <button>页脚按钮</button>
    `);

    const snapshot = collectInteractiveElements({ selector: '#modal' });

    expect(snapshot.elements.map((element) => element.label)).toEqual(['同意', '拒绝']);
  });

  it('排查隐藏菜单时，开启 include_hidden 才能看到被祖先藏起来的条目', () => {
    mount(`
      <nav id="menu" style="display:none">
        <button>退出登录</button>
      </nav>
    `);

    expect(collectInteractiveElements({}).elements).toHaveLength(0);

    const snapshot = collectInteractiveElements({ includeHidden: true });
    expect(snapshot.elements[0]).toMatchObject({
      label: '退出登录',
      visible: false,
      hidden_reason: 'ancestor_hidden',
    });
    expect(formatInspectForModel(snapshot)).toContain('不可见（被祖先元素隐藏）');
  });

  it('卡片这类非语义容器会被识别，并带上可见文字', () => {
    mount(`
      <div id="card" onclick="void 0">
        <h3>Agent 是什么</h3>
        <span>作者：张三</span>
      </div>
    `);

    const snapshot = collectInteractiveElements({});
    const card = snapshot.elements.find((element) => element.tag === 'div');

    expect(snapshot.elements).toHaveLength(1);
    expect(card).toMatchObject({ kind: 'container' });
    expect(card?.label).toContain('Agent 是什么');
    expect(formatInspectForModel(snapshot)).toContain('Agent 是什么');
  });

  it('容器内部已经有按钮或链接时，不再重复列外层容器', () => {
    mount(`
      <div id="card" onclick="void 0">
        <span>Agent 入门</span>
        <a href="/detail">查看详情</a>
      </div>
    `);

    const snapshot = collectInteractiveElements({});

    expect(snapshot.elements.map((element) => element.tag)).toEqual(['a']);
  });

  it('显式 selector 指向非语义容器时，把目标本身返回成 ref', () => {
    mount(`
      <div id="comment" data-e2e="comment">
        <span role="img">💬</span>
        <span>120</span>
      </div>
    `);

    const snapshot = collectInteractiveElements({ selector: '#comment' });
    const target = snapshot.elements.find((element) => element.relation === 'target');

    expect(target).toMatchObject({ tag: 'div', relation: 'target' });
    expect(target?.ref).toMatch(/^e\d+$/);
    expect(formatInspectForModel(snapshot)).toContain('目标元素');
  });

  it('显式 selector 指向图标时，同时给出最近的可点击父级', () => {
    mount(`
      <div id="card" tabindex="0">
        <span id="icon">★</span>
        <span>120</span>
      </div>
    `);

    const snapshot = collectInteractiveElements({ selector: '#icon' });
    const relations = snapshot.elements.map((element) => element.relation);

    expect(relations).toContain('target');
    expect(relations).toContain('ancestor');
    expect(formatInspectForModel(snapshot)).toContain('可点击父级');
  });

  it('all=true 一次返回多个同名元素，并带 selector_hint 和 data-e2e', () => {
    mount(`
      <div data-e2e="comment-icon">120</div>
      <div data-e2e="comment-icon">237</div>
    `);

    const snapshot = collectInteractiveElements({
      selector: '[data-e2e="comment-icon"]',
      all: true,
    });
    const text = formatInspectForModel(snapshot);

    expect(snapshot.elements).toHaveLength(2);
    expect(snapshot.elements.every((element) => element.relation === 'target')).toBe(true);
    expect(snapshot.elements[0]).toMatchObject({
      data_e2e: 'comment-icon',
      selector_hint: '[data-e2e="comment-icon"]',
    });
    expect(text).toContain('全部匹配');
    expect(text).toContain('selector=[data-e2e="comment-icon"]');
  });
});
