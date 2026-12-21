import type { ImageContent, TextContent } from '@earendil-works/pi-ai';
import { describe, expect, it } from 'vitest';
import { RepeatGuard } from '@/lib/agent/repeat-guard';

function text(value: string): TextContent {
  return { type: 'text', text: value };
}

function image(data: string): ImageContent {
  return { type: 'image', data, mimeType: 'image/jpeg' };
}

function guard(readOnly: (tool: string) => boolean = (tool) => tool === 'read_page') {
  return new RepeatGuard({ isReadOnly: readOnly });
}

describe('重复调用护栏', () => {
  it('长参数只有末尾不同时不省略正文，也不因相同结果误停', () => {
    const repeated = guard(() => true);
    const fields = { title: { selector: '.a'.repeat(180) }, body: { selector: '.b'.repeat(180) } };
    const blocks = [text('相同内容'.repeat(125))];
    for (let i = 1; i <= 5; i++) {
      const outcome = repeated.apply({
        tool: 'collect',
        args: { fields, selector: `.row-${i}` },
        blocks,
      });
      expect(outcome).toMatchObject({ repeat: 1, action: 'none', stuck: false, blocks });
    }
    for (let i = 2; i <= 5; i++) {
      const outcome = repeated.apply({
        tool: 'collect',
        args: { selector: '.row-5', fields },
        blocks,
      });
      expect(outcome).toMatchObject({ repeat: i, consecutive: i, stuck: i === 5 });
    }
  });

  it('无法序列化的参数不会合并到同一个空指纹', () => {
    const repeated = guard();
    for (let i = 1; i <= 5; i++) {
      const result = repeated.apply({
        tool: 'read_page',
        args: { index: BigInt(i) },
        blocks: [text('内容')],
      });
      expect(result.repeat).toBe(1);
    }
  });

  it('第一次调用不提示', () => {
    const outcome = guard().apply({
      tool: 'read_page',
      args: { mode: 'text' },
      blocks: [text('正文')],
    });
    expect(outcome.action).toBe('none');
    expect(outcome.repeat).toBe(1);
  });

  it('第二次相同调用附提示，并给出第一次出现的步号', () => {
    const repeated = guard();
    repeated.apply({ tool: 'collect', args: { selector: '.item' }, blocks: [text('列表')] });
    const outcome = repeated.apply({
      tool: 'collect',
      args: { selector: '.item' },
      blocks: [text('列表')],
    });
    expect(outcome.action).toBe('notice');
    expect(outcome.repeat).toBe(2);
    expect(outcome.firstStep).toBe(1);
    expect(outcome.blocks.at(-1)?.type).toBe('text');
    expect((outcome.blocks.at(-1) as TextContent).text).toContain('重复调用');
  });

  it('参数顺序不同算同一次调用', () => {
    const repeated = guard();
    repeated.apply({ tool: 'read_page', args: { a: 1, b: 2 }, blocks: [text('x')] });
    const outcome = repeated.apply({
      tool: 'read_page',
      args: { b: 2, a: 1 },
      blocks: [text('y')],
    });
    expect(outcome.repeat).toBe(2);
  });

  it('只读工具逐字相同且够长时省略正文，图片保留', () => {
    const repeated = guard();
    const body = '正文'.repeat(300);
    const pic = { type: 'image' as const, data: 'abc', mimeType: 'image/png' };
    repeated.apply({ tool: 'read_page', args: { mode: 'text' }, blocks: [text(body), pic] });
    const outcome = repeated.apply({
      tool: 'read_page',
      args: { mode: 'text' },
      blocks: [text(body), pic],
    });
    expect(outcome.action).toBe('dedupe');
    const texts = outcome.blocks.filter((block): block is TextContent => block.type === 'text');
    expect(texts).toHaveLength(1);
    expect(texts[0]?.text).toContain('正文已省略');
    expect(outcome.blocks.some((block) => block.type === 'image')).toBe(true);
  });

  it('结果太短就不省略，只提示', () => {
    const repeated = guard();
    repeated.apply({ tool: 'read_page', args: {}, blocks: [text('很短')] });
    const outcome = repeated.apply({ tool: 'read_page', args: {}, blocks: [text('很短')] });
    expect(outcome.action).toBe('notice');
  });

  it('结果变了就不省略，仍提示重复', () => {
    const repeated = guard();
    repeated.apply({ tool: 'read_page', args: {}, blocks: [text('第一版'.repeat(200))] });
    const outcome = repeated.apply({
      tool: 'read_page',
      args: {},
      blocks: [text('第二版'.repeat(200))],
    });
    expect(outcome.action).toBe('notice');
  });

  it('有副作用的工具不省略正文', () => {
    const repeated = guard(() => false);
    const body = '点击成功'.repeat(200);
    repeated.apply({
      tool: 'interact',
      args: { ref: 'e1', action: 'click' },
      blocks: [text(body)],
    });
    const outcome = repeated.apply({
      tool: 'interact',
      args: { ref: 'e1', action: 'click' },
      blocks: [text(body)],
    });
    expect(outcome.action).toBe('notice');
    expect((outcome.blocks[0] as TextContent).text).toBe(body);
  });

  it('同参数返回新内容时不提示无进展', () => {
    const repeated = guard();
    for (let index = 0; index < 4; index += 1) {
      repeated.apply({
        tool: 'collect',
        args: { selector: '.x' },
        blocks: [text(`第 ${index} 次`)],
      });
    }
    const outcome = repeated.apply({
      tool: 'collect',
      args: { selector: '.x' },
      blocks: [text('第五次')],
    });
    expect(outcome.repeat).toBe(5);
    expect((outcome.blocks.at(-1) as TextContent).text).not.toContain('停下来向用户说明');
  });

  it('A、B、C、D、D 不停，连续五个 D 才停，引用正确的起点', () => {
    const repeated = guard();
    const read = (value: string) =>
      repeated.apply({ tool: 'read_page', args: {}, blocks: [text(value.repeat(500))] });
    for (const content of 'ABCDDDD') expect(read(content).stuck).toBe(false);
    const stopped = read('D');
    expect(stopped.stuck).toBe(true);
    expect((stopped.blocks[0] as TextContent).text).toContain('第 4 步');
  });

  it('中间执行了其他动作也会打断连续计数', () => {
    const repeated = guard();
    const read = () => repeated.apply({ tool: 'read_page', args: {}, blocks: [text('同一页')] });
    for (let i = 0; i < 4; i++) read();
    repeated.apply({ tool: 'interact', args: {}, blocks: [text('切换')] });
    expect(read().stuck).toBe(false);
  });

  it('reset 后重新计数', () => {
    const repeated = guard();
    repeated.apply({ tool: 'collect', args: {}, blocks: [text('a')] });
    repeated.reset();
    const outcome = repeated.apply({ tool: 'collect', args: {}, blocks: [text('a')] });
    expect(outcome.action).toBe('none');
    expect(outcome.repeat).toBe(1);
  });

  it('只读结果连续 5 次逐字相同，判定卡住', () => {
    const repeated = guard();
    const body = '正文'.repeat(300);
    let last = repeated.apply({
      tool: 'read_page',
      args: { mode: 'text' },
      blocks: [text(body)],
    });
    for (let index = 2; index <= 5; index += 1) {
      last = repeated.apply({ tool: 'read_page', args: { mode: 'text' }, blocks: [text(body)] });
    }
    expect(last.repeat).toBe(5);
    expect(last.stuck).toBe(true);
    expect((last.blocks[0] as TextContent).text).toContain('已停止');
  });

  it('写操作重复同样参数不算卡住（可能是连续翻页）', () => {
    const repeated = guard((tool) => tool === 'read_page');
    let last = repeated.apply({
      tool: 'interact',
      args: { action: 'click', ref: 'e1' },
      blocks: [text('点击后页面没有变化')],
    });
    for (let index = 2; index <= 6; index += 1) {
      last = repeated.apply({
        tool: 'interact',
        args: { action: 'click', ref: 'e1' },
        blocks: [text('点击后页面没有变化')],
      });
    }
    expect(last.repeat).toBe(6);
    expect(last.stuck).toBe(false);
  });
  it('截图的文字元数据相同但像素不同，不算重复', () => {
    const repeated = guard((tool) => tool === 'screenshot');
    const meta = 'Viewport: 1054×791 CSS px · DPR: 1.5';
    let last = repeated.apply({
      tool: 'screenshot',
      args: {},
      blocks: [text(meta), image('AAAA')],
    });
    for (let index = 2; index <= 6; index += 1) {
      last = repeated.apply({
        tool: 'screenshot',
        args: {},
        blocks: [text(meta), image(`BBBB${index}`)],
      });
    }
    expect(last.repeat).toBe(6);
    expect(last.stuck).toBe(false);
    expect(last.action).toBe('notice');
  });

  it('短说明的相同截图仅传一次，压缩上下文后重新发送', () => {
    const g = guard(() => true);
    const capture = () =>
      g.apply({
        tool: 'screenshot',
        args: { selector: 'span', all: true },
        blocks: [text('第一行'), image('same')],
      });
    expect(capture().blocks).toHaveLength(2);
    expect(capture().blocks).toEqual([
      { type: 'text', text: expect.stringContaining('已复用截图') },
    ]);
    g.forgetImages();
    expect(capture().blocks).toContainEqual(image('same'));
  });
  it('两次未生效后拦截相同交互，不影响更换目标、验证后或下一轮操作', () => {
    const g = guard(() => false);
    const args = { action: 'click', ref: 'e4' };
    g.recordAction('interact', args, { changed: false }, false);
    expect(g.blocked('interact', args)).toBe(false);
    g.recordAction('inspect', {}, {}, false);
    g.recordAction('interact', args, { code: 'state_unchanged' }, true);
    expect(g.blocked('interact', args)).toBe(true);
    expect(g.blocked('interact', { ...args, ref: 'e6' })).toBe(false);
    g.recordAction('interact', { action: 'hover' }, { verified: true }, false);
    expect(g.blocked('interact', args)).toBe(false);
  });
  it('截图也逐像素相同时仍然算没有进展', () => {
    const repeated = guard((tool) => tool === 'screenshot');
    const meta = 'Viewport: 1054×791 CSS px · DPR: 1.5';
    let last = repeated.apply({
      tool: 'screenshot',
      args: {},
      blocks: [text(meta), image('SAME')],
    });
    for (let index = 2; index <= 5; index += 1) {
      last = repeated.apply({ tool: 'screenshot', args: {}, blocks: [text(meta), image('SAME')] });
    }
    expect(last.stuck).toBe(true);
  });
});
