import { describe, expect, it } from 'vitest';
import type { JobReport } from '@/lib/tools/job-report';
import { renderJobReport } from '@/lib/tools/job-report-format';

const candidate = {
  company: '甲公司',
  title: '研发 | A',
  link: 'https://www.zhipin.com/job_detail/abc.html',
  city: '杭州',
  salary: '12–18K',
  experience: '3 年',
  education: '本科',
  location: '西湖',
  companySize: '100–499 人',
  sizeSource: '公司介绍',
  requirements: 'Python、SQL',
  bonus: '开源经验',
  duties: '开发智能体工具',
  detailRead: true,
  verdict: '符合',
  reason: '负责智能体开发',
} as const;
const report: JobReport = {
  format: 'job-report-v1',
  topic: '智能体开发',
  criteria: '本科',
  cities: [{ name: '杭州', status: '暂停', progress: 'offset=3' }],
  jobs: [
    candidate,
    {
      ...candidate,
      company: '乙公司',
      link: 'https://www.zhipin.com/job_detail/def.html',
      salary: '面议',
      verdict: '待核实',
      reason: '需核实薪资',
    },
    {
      ...candidate,
      company: '丙公司',
      link: 'https://www.zhipin.com/job_detail/other.html',
      detailRead: false,
      duties: '未读详情',
      verdict: '排除',
      reason: '无关',
    },
  ],
};
describe('用户岗位清单', () => {
  it('详情和待核实分组展示，排除项只进入统计', () => {
    const text = renderJobReport(report, new Date());
    expect(text).toContain('已扫描 3 个去重岗位，已读详情 2 个');
    expect(text).toContain('1 个排除');
    expect(text).not.toMatch(/丙公司|other\.html|未读详情/);
    expect(text).toContain('## 符合岗位（1）');
    expect(text).toContain('## 待核实岗位（1）');
    expect(text).toContain('研发 \\| A');
    expect(text).toContain('3 年 | 本科 | Python、SQL | 开发智能体工具');
    expect(text).toContain('100–499 人（公司介绍）');
    expect(text).toContain('开源经验');
    expect(text).toContain('需核实薪资');
    expect(text).toContain('offset=3');
  });
  it('旧报告中的缺失占位值不算已读', () => {
    const jobs = ['待核实', '详情未读', '未读详情（已排除）'].map((duties) => ({
      ...candidate,
      detailRead: undefined,
      duties,
    }));
    expect(renderJobReport({ ...report, jobs }, new Date())).toContain('已读详情 0 个');
  });
  it('无候选时给出明确说明，保留续采位置', () => {
    const text = renderJobReport({ ...report, jobs: report.jobs.slice(2) }, new Date());
    expect(text).toContain('暂无已确认符合全部条件的岗位');
    expect(text).not.toContain('## 岗位详情');
    expect(text).toContain('offset=3');
  });
});
