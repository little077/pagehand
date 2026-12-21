import { describe, expect, it } from 'vitest';
import {
  describeRun,
  firstFailedStep,
  formatDuration,
  formatElapsed,
} from '@/entrypoints/sidepanel/lib/runs';
import type { RunStopInfo } from '@/lib/agent/run-stop';
import type { ChatItem } from '@/lib/ipc/protocol';
import { assistant, runOf, tool, user } from './fixtures';

function userWithRun(run: RunStopInfo): ChatItem {
  return { kind: 'user', id: 'u-run', text: '查一下', run };
}

describe('运行块头部文案', () => {
  it('工具执行中显示正在做什么', () => {
    const run = runOf([user('查一下'), tool('inspect', 'running')], true);
    expect(describeRun(run)).toBe('第 1 步 · 正在检查页面元素');
  });

  it('tab 工具显示为管理标签页', () => {
    const run = runOf([user('打开页面'), tool('tab', 'running')], true);
    expect(describeRun(run)).toBe('第 1 步 · 正在管理标签页');
  });

  it('没有工具在跑但仍在等待模型时显示思考中', () => {
    const run = runOf([user('查一下')], true);
    expect(describeRun(run)).toBe('思考中…');
  });

  it('回答正在流式输出时显示正在整理回答', () => {
    const run = runOf([user('查一下'), tool(), assistant('正在写', 'streaming')], true);
    expect(describeRun(run)).toBe('已执行 1 个工具 · 正在整理回答…');
  });

  it('用户停止后显示已停止和步数', () => {
    const run = runOf([user('查一下'), tool('inspect', 'running')], false);
    expect(describeRun(run)).toBe('工具执行已停止 · 1 个');
  });

  it('单步失败但最终有回答时，整体仍算完成', () => {
    const run = runOf([
      user('查一下'),
      tool(),
      tool('read_page', 'error'),
      assistant('已经继续完成'),
    ]);
    expect(firstFailedStep(run)).toBe(2);
    expect(run.status).toBe('done');
    expect(describeRun(run)).toBe('已执行 2 个工具 · 1 步失败但已继续');
  });

  it('工具失败且没有最终回答时，整体算失败', () => {
    const run = runOf([user('查一下'), tool(), tool('read_page', 'error')]);
    expect(firstFailedStep(run)).toBe(2);
    expect(run.status).toBe('error');
    expect(describeRun(run)).toBe('工具执行失败 · 第 2 步');
  });

  it('回答生成失败时显示执行失败', () => {
    const run = runOf([user('查一下'), tool(), assistant('出错了', 'error')]);
    expect(describeRun(run)).toBe('工具执行完成 · 回答生成失败');
  });

  it('完成后显示步数和耗时', () => {
    const run = runOf([
      user('查一下'),
      tool('inspect', 'ok', { startedAt: 1_000, durationMs: 2_000 }),
    ]);
    expect(describeRun(run)).toBe('已执行 1 个工具 · 2 秒');
  });

  it('结束时使用实际耗时，不把等待授权的时间算回去', () => {
    const run = runOf([
      userWithRun({ reason: 'completed', calls: 2, tokens: 0, cacheRead: 0, elapsedMs: 1700 }),
      tool('ask_user', 'ok', { durationMs: 95_000 }),
    ]);
    expect(run.elapsedMs).toBe(1700);
  });

  it('模型调用超时时说明停在哪一步，而不是显示为完成', () => {
    const run = runOf([
      userWithRun({
        reason: 'llm_timeout',
        calls: 3,
        tokens: 8_000,
        cacheRead: 0,
        elapsedMs: 120_000,
      }),
      tool('inspect', 'ok'),
    ]);

    expect(run.status).toBe('stopped');
    expect(run.stopReason).toBe('llm_timeout');
    expect(describeRun(run)).toBe('模型响应超时，已停在第 1 步');
  });

  it('拒绝授权与主动停止分开显示', () => {
    const run = runOf([
      userWithRun({
        reason: 'permission_denied',
        calls: 1,
        tokens: 10,
        cacheRead: 0,
        elapsedMs: 50,
      }),
      tool('interact', 'error'),
    ]);
    expect(run.status).toBe('stopped');
    expect(describeRun(run)).toContain('拒绝授权');
  });

  it('用户主动停止单独一种文案', () => {
    const run = runOf([
      userWithRun({
        reason: 'aborted',
        calls: 3,
        tokens: 10_000,
        cacheRead: 0,
        elapsedMs: 5_000,
      }),
      tool('inspect', 'ok'),
      tool('read_page', 'ok'),
      tool('inspect', 'ok'),
    ]);

    expect(run.status).toBe('stopped');
    expect(describeRun(run)).toBe('本轮已停止 · 已执行 3 步');
  });

  it('运行时的 completed 才算完成，并带上 token', () => {
    const run = runOf([
      userWithRun({
        reason: 'completed',
        calls: 2,
        tokens: 24_000,
        cacheRead: 0,
        elapsedMs: 7_000,
      }),
      tool('inspect', 'ok'),
      tool('read_page', 'ok'),
    ]);

    expect(run.status).toBe('done');
    expect(describeRun(run)).toBe('已执行 2 个工具 · 24K token · 7 秒');
  });

  it('纯问答完成也带 token 和耗时', () => {
    const run = runOf([
      userWithRun({
        reason: 'completed',
        calls: 0,
        tokens: 12_000,
        cacheRead: 0,
        elapsedMs: 3_000,
      }),
      assistant('已经答完'),
    ]);

    expect(run.status).toBe('done');
    expect(describeRun(run)).toBe('已完成 · 12K token · 3 秒');
  });

  it('卡住停下时说明停在第几步', () => {
    const run = runOf([
      userWithRun({
        reason: 'stuck',
        calls: 3,
        tokens: 8_000,
        cacheRead: 0,
        elapsedMs: 20_000,
      }),
      tool('inspect', 'ok'),
    ]);

    expect(run.status).toBe('stopped');
    expect(describeRun(run)).toBe('连续没有进展，已停在第 1 步');
  });

  it('达到迭代上限停下时说明停在第几步', () => {
    const run = runOf([
      userWithRun({
        reason: 'iteration_limit',
        calls: 150,
        tokens: 80_000,
        cacheRead: 0,
        elapsedMs: 60_000,
      }),
      tool('inspect', 'ok'),
      tool('interact', 'ok'),
    ]);

    expect(run.status).toBe('stopped');
    expect(describeRun(run)).toBe('达到本轮迭代上限，已停在第 2 步');
  });
});

describe('时间格式化', () => {
  it('步骤耗时少于 1 秒用毫秒', () => {
    expect(formatDuration(16)).toBe('16 ms');
  });

  it('步骤耗时超过 1 秒用秒', () => {
    expect(formatDuration(1_200)).toBe('1.2s');
  });

  it('运行耗时用中文描述', () => {
    expect(formatElapsed(800)).toBe('不足 1 秒');
    expect(formatElapsed(2_000)).toBe('2 秒');
    expect(formatElapsed(65_000)).toBe('1 分 5 秒');
  });
});
