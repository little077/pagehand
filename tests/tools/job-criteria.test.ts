import { describe, expect, it } from 'vitest';
import { checkJob, monthlyRange } from '@/lib/tools/job-criteria';
import type { JobReport } from '@/lib/tools/job-report';

const job: JobReport['jobs'][number] = {
  company: '示例',
  title: '软件工程师',
  city: '西安',
  location: '西安',
  link: 'https://www.zhipin.com/job_detail/a.html',
  salary: '10–15K',
  education: '本科',
  experience: '3年',
  companySize: '100–499人',
  sizeSource: '公司介绍',
  detailRead: true,
  requirements: 'Python、Linux',
  duties: '设计多智能体调度系统',
  verdict: '符合',
  reason: '智能体编排',
};
const scope = {
  topic: 'Agent 开发',
  criteria: '本科',
  filters: {
    salary: { min: 10000, max: 20000, match: 'overlap' as const },
    education: ['本科'],
    companySize: ['100-499', '500-999'],
  },
};
describe('月薪区间', () => {
  it.each([
    ['10-15K', 10000, 15000],
    ['15–25K·14薪', 15000, 25000],
    ['1.5-2.5万', 15000, 25000],
    ['12000-18000元', 12000, 18000],
    ['月薪 12000元/月', 12000, 12000],
    ['1万至15K', 10000, 15000],
  ] as const)('%s', (text, min, max) => expect(monthlyRange(text)).toEqual({ min, max }));
  it.each([
    '面议',
    '薪资待核实',
    '10K-20K/年',
    '20-10K',
    '500元/天',
    '20K以上',
    '10-20',
    '\uE001-\uE002K',
    '10-20K（筛选项）',
  ])('不猜测 %s', (text) => expect(monthlyRange(text)).toBeNull());
});

describe('岗位证据检查', () => {
  it.each(['7–12K', '20-30K', '7–10K', '15–25K·14薪'])('区间交集包含端点 %s', (salary) => {
    expect(checkJob({ ...job, salary }, scope).verdict).toBe('符合');
  });
  it('学历阈值包含更高学历，连续规模区间可以合并，间隔则不能', () => {
    const higher = { ...scope, filters: { ...scope.filters, education: ['本科及以上'] } };
    const row = { ...job, education: '硕士', companySize: '100–999 人' };
    expect(checkJob(row, higher).verdict).toBe('符合');
    expect(
      checkJob(row, {
        ...higher,
        filters: { ...higher.filters, companySize: ['100-199', '500-999'] },
      }).verdict,
    ).toBe('待核实');
  });

  it.each(['负责日常运维，无 Agent 开发职责', '无任何 Agent 开发工作', '不负责智能体开发'])(
    '否定表述 %s 不能作为相关证据',
    (duties) => {
      expect(checkJob({ ...job, duties }, scope).verdict).toBe('待核实');
    },
  );

  it('硬条件明确不符优先排除', () => {
    for (const change of [
      { salary: '21–30K' },
      { companySize: '1000–9999人' },
      { education: '博士' },
    ]) {
      expect(checkJob({ ...job, ...change, detailRead: false }, scope).verdict).toBe('排除');
    }
  });
  it('缺失或含糊的证据不能算符合', () => {
    for (const change of [
      { salary: '薪资待核实' },
      { detailRead: false },
      { companySize: undefined },
      { sizeSource: '未注明' },
      { companySize: '20–499人' },
      { education: undefined },
      { requirements: '未注明' },
      { duties: '未读详情' },
      { duties: '使用 Codex 开发普通业务' },
      { duties: '未涉及Agent开发' },
    ]) {
      expect(checkJob({ ...job, ...change }, scope)).toMatchObject({
        verdict: '待核实',
        check: expect.any(String),
      });
    }
  });
  it('无特定薪资和方向要求时不额外限制，旧版文本中出现约束时需要核实', () => {
    const other = { topic: '前端开发', criteria: '不限' };
    const unknown = { ...job, salary: '面议', duties: '前端页面开发' };
    expect(checkJob(unknown, other).verdict).toBe('符合');
    expect(checkJob(unknown, { ...other, criteria: '月薪与 10–20K 有交集' }).verdict).toBe(
      '待核实',
    );
    expect(checkJob({ ...job, verdict: '待核实' }, scope).verdict).toBe('待核实');
    expect(checkJob({ ...job, verdict: '排除' }, scope).verdict).toBe('排除');
  });
});
