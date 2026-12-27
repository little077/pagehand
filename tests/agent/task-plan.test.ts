import { describe, expect, it } from 'vitest';
import { checklistIssue, planChecklist, planDelivery } from '@/lib/agent/task-plan';

describe('规划明确的交付目标', () => {
  it.each([
    ['采集 100 条岗位，导出 CSV', 100, 'csv'],
    ['请提取前 2 条保存为TSV', 2, 'tsv'],
    ['Collect 18 records and export as JSON', 18, 'json'],
  ] as const)('%s', (prompt, expected, format) => {
    expect(planDelivery(prompt)).toEqual({ expected, format });
  });

  it.each([
    '怎么采集 10 条导出 CSV',
    '采集至少 10 条导出 CSV',
    '采集 2 条再加 3 条导出 CSV',
    '采集前 3 条，导出 CSV 和 JSON',
    '每个城市采集 10 条，导出 CSV',
    'collect 8-10 items and save as CSV',
    '采集 3 条，不要导出 CSV',
    '介绍 CSV',
    '采集 30 条，分批导出 CSV',
    '采集 2 条，导出 CSV 到多个文件',
  ])('不推测数量 %s', (prompt) => {
    expect(planDelivery(prompt)).toBeNull();
  });
});

describe('按用户指定顺序规划', () => {
  it('只允许按顺序更新状态', () => {
    const items = planChecklist('请按以下步骤执行：\n1. 查找\n2. 汇总');
    expect(items.map((t) => t.status)).toEqual(['in_progress', 'pending']);
    expect(checklistIssue(items, [])).toBeTruthy();
    expect(checklistIssue(items, [...items].reverse())).toBeTruthy();
    expect(
      checklistIssue(
        items,
        items.map((t, i) => (i === 1 ? { ...t, status: 'completed' } : t)),
      ),
    ).toBeTruthy();
    expect(
      checklistIssue(
        items,
        items.map((t) => ({ ...t, status: 'completed' })),
      ),
    ).toBeUndefined();
  });
  it.each([
    '示例\n1. 读\n2. 写',
    '任务清单\n1. 读\n3. 写',
    '任务清单\n1. 读\n2. 读',
    '任务清单\n1. 读\n补充说明\n2. 写',
  ])('不擅自截断 %s', (text) => {
    expect(planChecklist(text)).toEqual([]);
  });
});
