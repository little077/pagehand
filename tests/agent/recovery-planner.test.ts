import { describe, expect, it } from 'vitest';
import { planRecovery } from '@/lib/agent/recovery-planner';

describe('恢复建议', () => {
  it('只读核对优先于所有其他策略', () => {
    expect(
      planRecovery('collect', { artifact: {}, snapshotId: 'id', nextOffset: 4 }, true, new Set())
        .strategy,
    ).toBe('review');
  });
  it('预览不全先读原文，列表末尾不编造续读位置', () => {
    const stalled = new Set(['collect']);
    expect(
      planRecovery('collect', { artifact: {}, snapshotId: 'id', nextOffset: 4 }, false, stalled)
        .strategy,
    ).toBe('artifact');
    expect(planRecovery('collect', { nextOffset: 4 }, false, stalled).strategy).toBe('locate');
    expect(
      planRecovery('collect', { snapshotId: 'id', nextOffset: 4, offset: 4 }, false, stalled)
        .strategy,
    ).toBe('locate');
    expect(planRecovery('read_tab', { nextOffset: 520 }, false, stalled).hint).toContain(
      'offset=520',
    );
  });
  it('不复述不可信输入，不引导模型在两个已失败的方法间来回切换', () => {
    const stalled = new Set(['inspect', 'read_page']);
    const plan = planRecovery(
      'read_page',
      { code: 'ref_stale', nextOffset: '999 private' },
      false,
      stalled,
    );
    expect(plan.strategy).toBe('summarize');
    expect(plan.hint).not.toContain('private');
  });
});
