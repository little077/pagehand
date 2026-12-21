import 'fake-indexeddb/auto';
import { Value } from 'typebox/value';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { interactTool } from '@/lib/tools/interact';
import { type JobReport, jobReportTool } from '@/lib/tools/job-report';
import { setReadScope } from '@/lib/tools/runtime';
import { readTextFile, readToolDocument } from '@/lib/vfs/store';

const job = {
  company: '甲公司',
  title: '开发',
  link: '/job_detail/a~Z-_.html?x=3',
  location: '杭州',
  salary: '薪资待核实',
  experience: '1-3年',
  requirements: 'Python',
  duties: '负责智能体开发',
  detailRead: true,
  reason: '职责明确',
  verdict: '符合' as const,
};
const filters = { salary: { min: 10000, max: 20000, match: 'overlap' as const } };
const batch = {
  cities: ['杭州'],
  city: '杭州',
  progress: '搜索',
  status: '采集中' as const,
  criteria: '月薪与10-20K有交集',
  filters,
  jobs: [job],
};
const path = 'files/测试.md';
let session: string;
beforeEach(() => {
  session = crypto.randomUUID();
  setReadScope(session);
});
afterEach(() => setReadScope(null));
const save = (next: NonNullable<Parameters<typeof jobReportTool.execute>[1]['batch']>) =>
  jobReportTool.execute('test', { path, batch: next }, undefined);

describe('岗位报告合并', () => {
  it('全部候选缺少同一筛选依据时保留进度并暂停，可按原链接补全', async () => {
    const first = {
      ...batch,
      status: '已完成' as const,
      filters: { companySize: ['100-499'] },
      criteria: '100-499人',
      jobs: [{ ...job, companySize: '100-499人', sizeSource: '筛选未生效' }],
    };
    const result = await save(first);
    expect(JSON.stringify(result.content)).toContain('已保存为暂停');
    expect((await readTextFile(session, path))?.text).toContain('杭州进度**　暂停');
    const fixed = await save({
      ...first,
      jobs: [{ ...job, companySize: '100-499人', sizeSource: '已选筛选' }],
    });
    expect(JSON.stringify(fixed.content)).toContain('未完成城市：无');
  });
  it('核实薪资后补全同一岗位，去掉追踪参数，未读占位不覆盖已有详情', async () => {
    const first = await save(batch);
    expect(first.details).toMatchObject({ total: 1, counts: { 待核实: 1, 符合: 0 } });
    expect((await readTextFile(session, path))?.text).toContain('月薪待核实');
    expect(Value.Check(interactTool.parameters, { action: 'click', job_ids: ['a~Z-_'] })).toBe(
      true,
    );
    const next = await save({
      ...batch,
      filters: undefined,
      jobs: [
        { ...job, salary: '15–25K·14薪', requirements: '未注明', link: '/job_detail/a~Z-_.html' },
      ],
    });
    expect(next.details).toMatchObject({ total: 1, added: 0, counts: { 符合: 1, 待核实: 0 } });
    await save({
      ...batch,
      jobs: [{ ...job, duties: '未读详情', detailRead: false, verdict: '排除' }],
    });
    const stored = (await readToolDocument(session, path))?.state as JobReport;
    expect(stored.jobs[0]).toMatchObject({
      salary: '15–25K·14薪',
      requirements: 'Python',
      duties: '负责智能体开发',
      verdict: '符合',
    });
    expect(stored.jobs[0]?.link).toBe('https://www.zhipin.com/job_detail/a~Z-_.html');
    expect((await readTextFile(session, path))?.text).not.toContain('?x=3');
  });
  it('排除项仅进入内部存储，重复采集不新增', async () => {
    const input = { ...batch, jobs: [{ ...job, salary: '21-30K' }] };
    await save(input);
    const again = await save(input);
    expect(again.details).toMatchObject({ added: 0, total: 1, counts: { 排除: 1 } });
    expect((await readTextFile(session, path))?.text).not.toContain('甲公司');
    expect(
      ((await readToolDocument(session, path))?.state as JobReport | undefined)?.jobs[0]?.verdict,
    ).toBe('排除');
  });
  it('补交缺失的筛选条件后可重算原结论，保留人工待核实', async () => {
    const known = { ...job, salary: '15K' };
    const first = await save({
      ...batch,
      filters: undefined,
      jobs: [known, { ...known, link: '/job_detail/other.html', verdict: '待核实' }],
    });
    expect(first.details).toMatchObject({ counts: { 待核实: 2 } });
    const corrected = await save({ ...batch, jobs: [] });
    expect(corrected.details).toMatchObject({ counts: { 符合: 1, 待核实: 1 } });
  });
  it('补齐具体职责和规模证据，同时保留原来明确的招聘要求', async () => {
    const info = {
      ...job,
      salary: '15K',
      companySize: '20–499人',
      sizeSource: '筛选项',
      duties: '开发业务系统',
    };
    const initial = { ...batch, filters: { ...filters, companySize: ['100-499'] }, jobs: [info] };
    expect((await save(initial)).details).toMatchObject({ counts: { 待核实: 1 } });
    const updated = await save({
      ...initial,
      jobs: [
        {
          ...info,
          duties: '设计多智能体调度系统',
          companySize: '100-499人',
          sizeSource: '公司资料',
          requirements: '未注明',
        },
      ],
    });
    expect(updated.details).toMatchObject({ added: 0, counts: { 符合: 1 } });
    expect((await readTextFile(session, path))?.text).toContain('Python');
  });
  it('拒绝替换已保存的筛选条件或写入错误来源链接', async () => {
    await save(batch);
    const before = (await readToolDocument(session, path))?.contentId;
    await expect(
      save({ ...batch, filters: { salary: { ...filters.salary, max: 35000 } } }),
    ).rejects.toThrow('筛选条件');
    await expect(
      save({ ...batch, jobs: [{ ...job, link: 'https://example.org/job_detail/123.html' }] }),
    ).rejects.toThrow('原岗位链接');
    expect((await readToolDocument(session, path))?.contentId).toBe(before);
  });
});
