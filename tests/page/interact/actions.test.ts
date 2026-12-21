import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runInteraction } from '@/lib/page/interact';
import { mount, resetPage, stubTopElement } from './support';

beforeEach(resetPage);

describe('交互的最小滚动', () => {
  it('已部分可见可以命中时不移动，显式坐标也不改变', async () => {
    mount('<button data-y="-14">按钮</button>');
    const button = document.querySelector('button') as HTMLButtonElement;
    button.scrollIntoView = vi.fn();
    stubTopElement(button);
    const points: number[] = [];
    button.addEventListener('mouseover', (event) => points.push(event.clientY));
    await runInteraction({ phase: 'act', action: 'hover', selector: 'button' });
    await runInteraction({ phase: 'act', action: 'hover', x: 3, y: 7 });
    expect(points).toEqual([5, 7]);
    expect(button.scrollIntoView).not.toHaveBeenCalled();
  });

  it('被内层容器裁掉时使用 nearest，重新定位后再执行', async () => {
    mount('<div style="overflow:auto"><button data-y="80">按钮</button></div>');
    const button = document.querySelector('button') as HTMLButtonElement;
    button.scrollIntoView = vi.fn(() => {
      button.dataset.y = '0';
    });
    stubTopElement(button);
    const result = await runInteraction({ phase: 'act', action: 'hover', selector: 'button' });
    expect(result.ok).toBe(true);
    expect(button.scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'nearest', inline: 'nearest' }),
    );
  });

  it('固定导航遮住整个按钮时只滚动到导航下方', async () => {
    mount('<nav style="position:fixed" data-height="50"></nav><button data-y="10">操作</button>');
    const button = document.querySelector('button') as HTMLButtonElement;
    const nav = document.querySelector('nav');
    document.elementFromPoint = (_x, y) => (y < 50 ? nav : button);
    const move = vi.fn((options: ScrollToOptions) => {
      button.dataset.y = String(10 - (options.top ?? 0));
    });
    Object.defineProperty(window, 'scrollBy', { configurable: true, value: move });
    expect((await runInteraction({ phase: 'act', action: 'hover', selector: 'button' })).ok).toBe(
      true,
    );
    expect(move).toHaveBeenCalledWith(expect.objectContaining({ top: -41 }));
  });

  it('内层吸顶导航遮挡时只调整对应列表', async () => {
    mount(
      '<section style="overflow-y:auto" data-y="100" data-height="300"><nav style="position:sticky" data-y="100" data-height="50"></nav><button data-y="110">操作</button></section>',
    );
    const list = document.querySelector('section') as HTMLElement;
    const button = document.querySelector('button') as HTMLButtonElement;
    Object.defineProperties(list, { clientHeight: { value: 300 }, scrollHeight: { value: 1200 } });
    document.elementFromPoint = (_x, y) => (y < 150 ? document.querySelector('nav') : button);
    const move = vi.fn((options: ScrollToOptions) => {
      button.dataset.y = String(110 - (options.top ?? 0));
    });
    Object.defineProperty(list, 'scrollBy', { value: move });
    expect((await runInteraction({ phase: 'act', action: 'hover', selector: 'button' })).ok).toBe(
      true,
    );
    expect(move).toHaveBeenCalledWith(expect.objectContaining({ top: -41 }));
  });

  it('最小滚动期间目标已被替换则停止', async () => {
    mount('<button data-y="9999">按钮</button>');
    const button = document.querySelector('button') as HTMLButtonElement;
    button.scrollIntoView = () => button.replaceWith(document.createElement('button'));
    const result = await runInteraction({ phase: 'act', action: 'click', selector: 'button' });
    expect(result.code).toBe('ref_stale');
  });
});

describe('interact 授权目标复核', () => {
  it('注入前发现网站已变化就停止操作', async () => {
    mount('<button id="go">继续</button>');
    const button = document.querySelector('#go') as HTMLButtonElement;
    let clicks = 0;
    button.addEventListener('click', () => {
      clicks += 1;
    });
    stubTopElement(button);

    const result = await runInteraction({
      phase: 'act',
      action: 'click',
      selector: '#go',
      expectedOrigin: 'https://other.example',
    });

    expect(result).toMatchObject({ ok: false, code: 'permission_target_mismatch' });
    expect(clicks).toBe(0);
  });

  it('确认后同一选择器指向新元素时停止操作', async () => {
    mount('<button id="target">删除项目 A</button>');
    const probe = await runInteraction({
      phase: 'probe',
      action: 'click',
      selector: '#target',
    });
    expect(probe.ok).toBe(true);

    const replacement = document.createElement('button');
    replacement.id = 'target';
    replacement.textContent = '删除项目 B';
    document.querySelector('#target')?.replaceWith(replacement);
    let clicks = 0;
    replacement.addEventListener('click', () => {
      clicks += 1;
    });
    stubTopElement(replacement);

    const result = await runInteraction({
      phase: 'act',
      action: 'click',
      selector: '#target',
      expectedTargetRef: probe.target?.ref ?? undefined,
    });

    expect(result).toMatchObject({ ok: false, code: 'permission_target_mismatch' });
    expect(clicks).toBe(0);
  });
});

describe('interact 动作语义', () => {
  it('fill 替换输入并触发 input 事件', async () => {
    mount('<input id="q" />');
    const input = document.querySelector('#q') as HTMLInputElement;
    let inputEvents = 0;
    input.addEventListener('input', () => {
      inputEvents += 1;
    });
    input.value = '旧内容';

    const result = await runInteraction({
      phase: 'act',
      action: 'fill',
      selector: '#q',
      text: '机械键盘',
    });

    expect(result.ok).toBe(true);
    expect(result.changed).toBe(true);
    expect(input.value).toBe('机械键盘');
    expect(inputEvents).toBeGreaterThan(0);
    expect(result.state?.value).toBe('机械键盘');
  });

  it('type 追加内容，不覆盖原值', async () => {
    mount('<input id="q" value="机械" />');
    const input = document.querySelector('#q') as HTMLInputElement;

    const result = await runInteraction({
      phase: 'act',
      action: 'type',
      selector: '#q',
      text: '键盘',
    });

    expect(result.ok).toBe(true);
    expect(input.value).toBe('机械键盘');
  });

  it('contenteditable 富文本没有 execCommand 时回退写入', async () => {
    mount('<div id="editor" contenteditable="true"></div>');
    const editor = document.querySelector('#editor') as HTMLElement;

    const result = await runInteraction({
      phase: 'act',
      action: 'fill',
      selector: '#editor',
      text: '你好',
    });

    expect(result.ok).toBe(true);
    expect(editor.textContent).toContain('你好');
  });

  it('click 派发点击并观察到页面变化', async () => {
    mount('<button id="go">搜索</button><p id="status">未点击</p>');
    const button = document.querySelector('#go') as HTMLButtonElement;
    const status = document.querySelector('#status') as HTMLParagraphElement;
    button.addEventListener('click', () => {
      status.textContent = '已点击';
    });
    stubTopElement(button);

    const result = await runInteraction({ phase: 'act', action: 'click', selector: '#go' });

    expect(result.ok).toBe(true);
    expect(result.changed).toBe(true);
    expect(result.mutated).toBeGreaterThan(0);
    expect(status.textContent).toBe('已点击');
  });

  it('click 没有变化时如实返回，不假装成功', async () => {
    mount('<button id="go">没反应</button>');
    const button = document.querySelector('#go') as HTMLButtonElement;
    stubTopElement(button);

    const result = await runInteraction({ phase: 'act', action: 'click', selector: '#go' });

    expect(result.ok).toBe(true);
    expect(result.changed).toBe(false);
    expect(result.message).toContain('没有看到页面变化');
  });

  it('select 按可见文字选择原生下拉', async () => {
    mount(
      '<select id="city"><option value="bj">北京</option><option value="xa">西安</option></select>',
    );

    const result = await runInteraction({
      phase: 'act',
      action: 'select',
      selector: '#city',
      option: '西安',
    });

    expect(result.ok).toBe(true);
    expect((document.querySelector('#city') as HTMLSelectElement).value).toBe('xa');
  });

  it('check 幂等：第二次不再点击', async () => {
    mount('<input id="agree" type="checkbox" />');
    const checkbox = document.querySelector('#agree') as HTMLInputElement;
    stubTopElement(checkbox);

    const first = await runInteraction({
      phase: 'act',
      action: 'check',
      selector: '#agree',
    });
    const second = await runInteraction({
      phase: 'act',
      action: 'check',
      selector: '#agree',
    });

    expect(first.ok).toBe(true);
    expect(checkbox.checked).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.changed).toBe(false);
    expect(second.details.already).toBe(true);
  });

  it('press 只在目标获得焦点后派发按键', async () => {
    mount('<input id="q" />');
    const input = document.querySelector('#q') as HTMLInputElement;
    let keys: string[] = [];
    input.addEventListener('keydown', (event) => {
      keys = [...keys, event.key];
    });

    const result = await runInteraction({
      phase: 'act',
      action: 'press',
      selector: '#q',
      key: 'Enter',
    });

    expect(result.ok).toBe(true);
    expect(keys).toContain('Enter');
  });

  it('press 不要求鼠标命中，遮罩存在时 Escape 仍能发给当前焦点', async () => {
    mount('<div id="mask"></div><p id="status">关闭</p>');
    const mask = document.querySelector('#mask') as HTMLDivElement;
    stubTopElement(mask);

    const result = await runInteraction({
      phase: 'act',
      action: 'press',
      key: 'Escape',
    });

    expect(result.ok).toBe(true);
  });

  it('hover 派发悬停事件，同时提示 CSS :hover 限制', async () => {
    mount('<div id="menu">菜单</div><p id="status">关闭</p>');
    const menu = document.querySelector('#menu') as HTMLDivElement;
    const status = document.querySelector('#status') as HTMLParagraphElement;
    menu.addEventListener('mouseover', () => {
      status.textContent = '打开';
    });
    stubTopElement(menu);

    const result = await runInteraction({ phase: 'act', action: 'hover', selector: '#menu' });

    expect(result.ok).toBe(true);
    expect(status.textContent).toBe('打开');
    expect(result.warnings.join('')).toContain('CSS :hover');
  });
});

describe('interact 目标标签', () => {
  it('非语义卡片的文字会作为目标标签返回', async () => {
    mount('<div id="card" onclick="void 0">Agent 是什么 · 作者：张三</div>');
    const card = document.querySelector('#card') as HTMLElement;
    let clicks = 0;
    card.addEventListener('click', () => {
      clicks += 1;
    });
    stubTopElement(card);

    const result = await runInteraction({ phase: 'act', action: 'click', selector: '#card' });

    expect(result.ok).toBe(true);
    expect(result.target?.label).toContain('Agent');
    expect(clicks).toBe(1);
  });
});

describe('interact 可点击祖先', () => {
  it('目标是图标或子元素时，改用最近的可点击父级', async () => {
    mount(`
      <div id="card" tabindex="0">
        <span id="icon" style="pointer-events:none">★</span>
        <span>120</span>
      </div>
    `);
    const card = document.querySelector('#card') as HTMLElement;
    let clicks = 0;
    card.addEventListener('click', () => {
      clicks += 1;
    });
    stubTopElement(card);

    const result = await runInteraction({ phase: 'act', action: 'click', selector: '#icon' });

    expect(result.ok).toBe(true);
    expect(result.warnings.join('')).toContain('可点击父级');
    expect(clicks).toBe(1);
  });
});
