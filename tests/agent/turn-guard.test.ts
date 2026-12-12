import { describe, expect, it } from 'vitest';
import { isProgressNarration, shouldNudgeTruncated, shouldNudgeTurn } from '@/lib/agent/turn-guard';

describe('进度叙述识别', () => {
  it('「我先看看」这类收尾算进度叙述', () => {
    expect(isProgressNarration('我先看一下当前这个绘画页面上有哪些工具和控件。')).toBe(true);
    expect(isProgressNarration('好的，我先确认一下画布结构。')).toBe(true);
    expect(isProgressNarration('接下来我来整理这些链接。')).toBe(true);
    expect(isProgressNarration('让我先看看工具栏。')).toBe(true);
  });

  it('先说一句现状、再叙述下一步，也算进度叙述', () => {
    expect(isProgressNarration('我看到这是 Calidraw 白板。我先确认绘图工具的位置。')).toBe(true);
    expect(isProgressNarration('页面已经打开。接下来我来画头部。')).toBe(true);
  });

  it('带结果的回答、提问、长文本都不算', () => {
    expect(isProgressNarration('共 3 条：A、B、C。')).toBe(false);
    expect(isProgressNarration('我先读一下，你要看哪一天的？')).toBe(false);
    expect(isProgressNarration(`我先看一下。${'内容'.repeat(200)}`)).toBe(false);
    expect(isProgressNarration('')).toBe(false);
  });
});

describe('收尾守卫', () => {
  const narration = '我先看一下当前这个绘画页面上有哪些工具和控件。';

  it('没动手且只说了进度 → 提醒', () => {
    expect(shouldNudgeTurn({ answer: narration, sideEffectCalls: 0, nudged: false })).toBe(true);
  });

  it('已经动过手就不提醒', () => {
    expect(shouldNudgeTurn({ answer: narration, sideEffectCalls: 1, nudged: false })).toBe(false);
  });

  it('每轮最多提醒一次', () => {
    expect(shouldNudgeTurn({ answer: narration, sideEffectCalls: 0, nudged: true })).toBe(false);
  });

  it('给了结论不提醒', () => {
    expect(
      shouldNudgeTurn({ answer: '共 3 条结果，已列在上面。', sideEffectCalls: 0, nudged: false }),
    ).toBe(false);
  });
});
describe('输出被截断', () => {
  const partial = '我先确认一下工具栏的位置。';

  it('length 结束、正文很短、没动手 → 提醒继续', () => {
    expect(
      shouldNudgeTruncated({
        answer: partial,
        sideEffectCalls: 0,
        nudged: false,
        finishReason: 'length',
      }),
    ).toBe(true);
  });

  it('正常结束不提醒', () => {
    expect(
      shouldNudgeTruncated({
        answer: partial,
        sideEffectCalls: 0,
        nudged: false,
        finishReason: 'stop',
      }),
    ).toBe(false);
  });

  it('已经动过手或已经提醒过就不再催', () => {
    expect(
      shouldNudgeTruncated({
        answer: partial,
        sideEffectCalls: 1,
        nudged: false,
        finishReason: 'length',
      }),
    ).toBe(false);
    expect(
      shouldNudgeTruncated({
        answer: partial,
        sideEffectCalls: 0,
        nudged: true,
        finishReason: 'length',
      }),
    ).toBe(false);
  });
});
