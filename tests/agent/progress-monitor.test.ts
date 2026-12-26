import { describe, expect, it } from 'vitest';
import { ProgressMonitor } from '@/lib/agent/progress-monitor';

describe('工具结果中的进展证据', () => {
  const read = { tool: 'read_page', readOnly: true, failed: false, signature: 'A' };
  it('只看返回的内容，缓存提示和外置句柄不能充当新内容', () => {
    const monitor = new ProgressMonitor();
    const observe = (signature: string, details: unknown) =>
      monitor.observe({ ...read, signature, details }).kind;
    expect(observe('A', {})).toBe('fresh');
    expect(observe('B', {})).toBe('fresh');
    expect(observe('A', { durationMs: 45 })).toBe('repeat');
    expect(observe('与之前一样', { deduped: true })).toBe('repeat');
    expect(observe('快照未变', { cached: true })).toBe('repeat');
    expect(observe('新句柄1', { artifact: { fingerprint: 'x' } })).toBe('fresh');
    expect(observe('新句柄2', { artifact: { fingerprint: 'x' } })).toBe('repeat');
    expect(observe('新句柄3', { artifact: { fingerprint: 'y' } })).toBe('fresh');
  });
  it('页面变化不算已验证，失败回执不能重置历史', () => {
    const monitor = new ProgressMonitor();
    const act = { ...read, tool: 'interact', readOnly: false };
    monitor.observe(read);
    expect(monitor.observe({ ...act, details: { changed: true } }).kind).toBe('neutral');
    expect(monitor.observe({ ...act, details: { changed: false } }).kind).toBe('failed');
    expect(monitor.observe({ ...act, failed: true, details: { verified: true } }).kind).toBe(
      'failed',
    );
    expect(monitor.observe(read).kind).toBe('repeat');
    expect(monitor.observe({ ...act, details: { verified: true } }).kind).toBe('boundary');
    expect(monitor.observe({ ...act, details: { action: 'wait_for', changed: false } }).kind).toBe(
      'boundary',
    );
    expect(monitor.observe(read).kind).toBe('fresh');
  });
  it('不保留原文，旧结果会移出窗口', () => {
    const monitor = new ProgressMonitor();
    const secret = { ...read, signature: 'private page text', details: { url: 'private url' } };
    expect(JSON.stringify(monitor.observe(secret))).not.toContain('private');
    for (let i = 0; i < 16; i++) monitor.observe({ ...read, signature: String(i) });
    expect(monitor.observe(secret).kind).toBe('fresh');
  });
});
