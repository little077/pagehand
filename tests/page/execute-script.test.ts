import { describe, expect, it } from 'vitest';
import { runScriptInPage } from '@/lib/page/execute-script';

it('注入前发生导航，页面内拒绝运行原脚本', async () => {
  const result = await runScriptInPage('return 1', 100, 'https://different.example/test');
  expect(result.kind).toBe('target_changed');
});

describe('页面脚本执行体', () => {
  it('字符串原样返回，对象转缩进 JSON', async () => {
    await expect(runScriptInPage('return "标题"', 1000)).resolves.toEqual({
      kind: 'value',
      text: '标题',
      chars: 2,
    });
    await expect(runScriptInPage('return { a: 1 }', 1000)).resolves.toEqual({
      kind: 'value',
      text: '{\n  "a": 1\n}',
      chars: 12,
    });
  });

  it('没有 return 与返回 null 都归为 no_value', async () => {
    await expect(runScriptInPage('const a = 1;', 1000)).resolves.toEqual({ kind: 'no_value' });
    await expect(runScriptInPage('return null', 1000)).resolves.toEqual({ kind: 'no_value' });
  });

  it('超过上限时在页面内就判超限，不把长文本带回去', async () => {
    const outcome = await runScriptInPage('return "x".repeat(2000)', 100);
    expect(outcome).toEqual({ kind: 'too_large', chars: 2_000 });
  });

  it('返回值不可序列化时给出类型', async () => {
    const outcome = await runScriptInPage('const o = {}; o.self = o; return o', 1000);
    expect(outcome).toEqual({ kind: 'unserializable', type: 'object' });
  });

  it('页面代码抛异常时带回错误信息', async () => {
    const outcome = await runScriptInPage('throw new TypeError("boom")', 1000);
    expect(outcome).toMatchObject({ kind: 'error', message: 'TypeError: boom' });
  });

  it('语法错误按编译失败处理', async () => {
    const outcome = await runScriptInPage('return (', 1000);
    expect(outcome.kind).toBe('error');
  });
});
