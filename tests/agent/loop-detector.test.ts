import { describe, expect, it } from 'vitest';
import { LoopDetector } from '@/lib/agent/loop-detector';

describe('循环检测与恢复窗口', () => {
  it.each(['aa', 'abab', 'abcabc', 'abcdabcd'])('识别 %s，同批不消耗后续机会', (pattern) => {
    const detector = new LoopDetector();
    const seen = new Set<string>();
    const decisions = [...pattern].map((key) => {
      const kind = seen.has(key) ? 'repeat' : 'fresh';
      seen.add(key);
      return detector.observe({ kind, key }, 1, key);
    });
    if (pattern === 'aa') decisions.push(detector.observe({ kind: 'repeat', key: 'a' }, 1, 'a'));
    expect(decisions.pop()).toBe('advise');
    expect(decisions.every((d) => d === 'continue')).toBe(true);
    expect(detector.stalledTools).toEqual(seen);
    const again = { kind: 'repeat' as const, key: 'a' };
    for (let i = 0; i < 5; i++) expect(detector.observe(again, 1, 'a')).toBe('continue');
    expect(detector.observe(again, 2, 'a')).toBe('continue');
    expect(detector.observe(again, 3, 'a')).toBe('stop');
  });

  it('无规律地复读旧结果也不能一直绕过检测，有新证据便撤销停止', () => {
    const detector = new LoopDetector();
    const stale = (key: string) => detector.observe({ kind: 'repeat', key }, 1, key);
    expect([...'abcd'].map(stale)).toEqual(['continue', 'continue', 'continue', 'advise']);
    expect(detector.observe({ kind: 'neutral' }, 2, 'interact')).toBe('continue');
    expect(detector.observe({ kind: 'fresh', key: 'new' }, 3, 'read_page')).toBe('recovered');
    expect(detector.stalledTools.size).toBe(0);
    expect(stale('a')).toBe('continue');
  });

  it('成功操作将两段读取隔开', () => {
    const detector = new LoopDetector();
    for (let i = 0; i < 10; i++) {
      expect(detector.observe({ kind: 'repeat', key: 'a' }, i, 'inspect')).toBe('continue');
      expect(detector.observe({ kind: 'boundary' }, i, 'ask_user')).toBe('continue');
    }
  });
});
