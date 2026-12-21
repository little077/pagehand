import { describe, expect, it } from 'vitest';
import {
  hasSideEffect,
  isProgressNarration,
  shouldNudgeTruncated,
  shouldNudgeTurn,
} from '@/lib/agent/turn-guard';
import {
  isBatchable,
  methodNames,
  methodSpec,
  namespaceList,
} from '@/lib/tools/chrome-api-whitelist';

describe('自动续答的操作判断', () => {
  it('Chrome 单次操作和批量操作都遵循浏览器工具的读写规则', () => {
    for (const namespace of namespaceList()) {
      for (const method of methodNames(namespace)) {
        expect(hasSideEffect('chrome_api', { namespace, method })).toBe(
          methodSpec(namespace, method)?.write === true,
        );
      }
      expect(hasSideEffect('chrome_api', { namespace, method: 'batch' })).toBe(
        isBatchable(namespace),
      );
    }
    expect(hasSideEffect('chrome_api', { namespace: 'help', method: 'bookmarks' })).toBe(false);
  });

  it.each(['memory', 'skill', 'profile'])('%s 新增、覆盖、删除后不再催办，读取仍可续答', (tool) => {
    for (const action of ['write', 'delete']) expect(hasSideEffect(tool, { action })).toBe(true);
    for (const action of ['list', 'read', 'search'])
      expect(hasSideEffect(tool, { action })).toBe(false);
  });

  it('区分状态变更、普通读取和实际保存的上传文件', () => {
    for (const action of ['start', 'submit', 'reopen', 'cancel'])
      expect(hasSideEffect('flow', { action })).toBe(true);
    expect(hasSideEffect('flow', { action: 'status' })).toBe(false);
    expect(hasSideEffect('todo', { items: [] })).toBe(true);
    expect(hasSideEffect('interact', { action: 'click' })).toBe(true);
    for (const action of ['scroll', 'wait_for'])
      expect(hasSideEffect('interact', { action })).toBe(false);
    expect(hasSideEffect('ask_file', {}, { savedCount: 1 })).toBe(true);
    expect(hasSideEffect('ask_file', {}, { savedCount: 0 })).toBe(false);
    for (const tool of ['read_file', 'web_search', 'fetch_url', 'collect'])
      expect(hasSideEffect(tool, {})).toBe(false);
  });
});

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
