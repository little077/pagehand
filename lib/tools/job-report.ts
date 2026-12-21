import type { AgentTool } from '@earendil-works/pi-agent-core';
import { type Static, Type } from 'typebox';
import { Value } from 'typebox/value';
import { LIBRARY_SCOPE, normalizeVfsPath, VFS_MAX_PATH_LENGTH, vfsUri } from '@/lib/vfs/paths';
import { putTextFile, readToolDocument } from '@/lib/vfs/store';
import {
  agentWork,
  checkJob,
  detailRead,
  educationMatches,
  hasSizeSource,
  hasValue,
  jobIdPattern,
  monthlyRange,
  sizeMatches,
} from './job-criteria';
import { renderJobReport, reportCounts } from './job-report-format';
import { currentReadScope } from './runtime';

const field = (maxLength: number) => Type.String({ maxLength, pattern: '\\S' });
const city = field(40);
const status = Type.Union([
  Type.Literal('试采'),
  Type.Literal('采集中'),
  Type.Literal('暂停'),
  Type.Literal('已完成'),
]);
const choices = Type.Array(field(64), { minItems: 1, maxItems: 30 });
const filters = Type.Object(
  {
    salary: Type.Optional(
      Type.Object(
        {
          min: Type.Number({ minimum: 0 }),
          max: Type.Number({ minimum: 0 }),
          match: Type.Literal('overlap'),
        },
        { additionalProperties: false },
      ),
    ),
    education: Type.Optional(choices),
    companySize: Type.Optional(choices),
  },
  {
    additionalProperties: false,
    description: '首次按用户的硬条件填写。月薪用元，学历和公司人数范围用字符串数组，之后省略。',
  },
);
const job = Type.Object(
  {
    company: field(160),
    title: field(200),
    link: Type.String({
      description: 'BOSS 的 /job_detail/岗位ID.html 地址，自动去掉跟踪参数。',
      maxLength: 4096,
    }),
    salary: field(80),
    experience: field(160),
    location: field(160),
    detailRead: Type.Optional(
      Type.Boolean({ description: '实际读到并核对当前岗位的详情原文才传 true。' }),
    ),
    education: Type.Optional(field(80)),
    companySize: Type.Optional(field(120)),
    sizeSource: Type.Optional(field(160)),
    bonus: Type.Optional(field(400)),
    requirements: field(1200),
    duties: field(1200),
    verdict: Type.Union([Type.Literal('符合'), Type.Literal('待核实'), Type.Literal('排除')]),
    reason: field(600),
  },
  { additionalProperties: false },
);
const parameters = Type.Object({
  path: Type.String({
    maxLength: VFS_MAX_PATH_LENGTH,
    description: '固定的 files/文件名.md，只传 path 可查看进度。',
  }),
  batch: Type.Optional(
    Type.Object({
      cities: Type.Array(city, {
        minItems: 1,
        maxItems: 100,
        description: '本文件涵盖的全部城市，按用户顺序。分城文件仅填本城。',
      }),
      city,
      status,
      topic: Type.Optional(field(120)),
      criteria: Type.Optional(
        Type.String({
          description: '首次写入时填写全部检索条件。',
          maxLength: 2000,
          pattern: '\\S',
        }),
      ),
      filters: Type.Optional(filters),
      progress: Type.String({
        description: '本城累计覆盖范围、缺口和下一未处理位置，含关键词、快照、offset 或岗位 ID。',
        maxLength: 2000,
        pattern: '\\S',
      }),
      jobs: Type.Array(job, {
        maxItems: 50,
        description: '本城新核对的岗位，通常 20 条。只更新进度可传 []。',
      }),
    }),
  ),
});

const schema = Type.Object({
  format: Type.Literal('job-report-v1'),
  topic: field(120),
  criteria: field(2000),
  filters: Type.Optional(filters),
  cities: Type.Array(
    Type.Object({
      name: city,
      status: Type.Union([status, Type.Literal('未开始')]),
      progress: Type.String(),
    }),
    { minItems: 1 },
  ),
  jobs: Type.Array(
    Type.Object({
      ...job.properties,
      city,
      check: Type.Optional(Type.String()),
      assessment: Type.Optional(job.properties.verdict),
    }),
  ),
});
export type JobReport = Static<typeof schema>;

function cleanLink(link: string) {
  const url = new URL(link, 'https://www.zhipin.com');
  const id = /^\/job_detail\/([^/]+)\.html$/.exec(url.pathname)?.[1];
  if (url.origin !== 'https://www.zhipin.com' || !id || !jobIdPattern.test(id)) {
    throw new Error(
      '需要 BOSS 直聘原岗位链接 /job_detail/岗位ID.html。请重新核对本批链接，不能猜测 ID。',
    );
  }
  return url.origin + url.pathname;
}

type Listing = JobReport['jobs'][number];

function addEvidence(prior: Listing, item: Listing, conditions: JobReport['filters']): Listing {
  if (prior.company !== item.company || prior.title !== item.title || prior.city !== item.city)
    return prior;
  const row = { ...prior };
  let changed = false;
  // 只补缺失字段，列表重排或重复读到占位文字时保留已核对的详情。
  for (const key of [
    'experience',
    'location',
    'requirements',
    'duties',
    'education',
    'bonus',
  ] as const) {
    const value = item[key];
    if (!hasValue(row[key]) && hasValue(value)) {
      row[key] = value;
      changed = true;
    }
  }
  if (!monthlyRange(prior.salary) && monthlyRange(item.salary)) {
    row.salary = item.salary;
    changed = true;
  }
  if (
    conditions?.education &&
    item.education &&
    educationMatches(prior.education ?? '', conditions.education) === null &&
    educationMatches(item.education, conditions.education) !== null
  ) {
    row.education = item.education;
    changed = true;
  }
  const sizes = conditions?.companySize;
  if (
    hasValue(item.companySize) &&
    hasSizeSource(item.sizeSource) &&
    (!hasValue(prior.companySize) ||
      !hasSizeSource(prior.sizeSource) ||
      (sizes &&
        sizeMatches(prior.companySize, sizes) === null &&
        sizeMatches(item.companySize, sizes) !== null))
  ) {
    row.companySize = item.companySize;
    row.sizeSource = item.sizeSource;
    changed = true;
  }
  if (
    detailRead(item) &&
    hasValue(item.duties) &&
    (!detailRead(prior) ||
      !hasValue(prior.duties) ||
      (!agentWork(prior.duties) && agentWork(item.duties) && prior.verdict === '待核实'))
  ) {
    row.detailRead = true;
    row.duties = item.duties;
    if (!hasValue(prior.requirements) && hasValue(item.requirements))
      row.requirements = item.requirements;
    changed = true;
  }
  if (changed && detailRead(item) && hasValue(item.reason)) {
    row.assessment = item.verdict;
    row.verdict = item.verdict;
    row.reason = item.reason;
  }
  return row;
}

function conflicts(left: Static<typeof filters>, right: Static<typeof filters>) {
  const different = (a?: string[], b?: string[]) =>
    a && b && JSON.stringify(a.slice().sort()) !== JSON.stringify(b.slice().sort());
  return (
    (left.salary &&
      right.salary &&
      (left.salary.min !== right.salary.min || left.salary.max !== right.salary.max)) ||
    different(left.education, right.education) ||
    different(left.companySize, right.companySize)
  );
}

function merge(report: JobReport | null, batch: NonNullable<Static<typeof parameters>['batch']>) {
  const names = batch.cities.map((name) => name.trim());
  const name = batch.city.trim();
  if (!names.includes(name) || new Set(names).size !== names.length)
    throw new Error('城市范围有重复或缺少当前城市，请核对 cities 和 city。');
  const salary = batch.filters?.salary;
  if (salary && salary.min > salary.max) throw new Error('请检查月薪区间，下限不能高于上限。');
  if (report?.filters && batch.filters && conflicts(report.filters, batch.filters))
    throw new Error('筛选条件与已保存的岗位报告不一致。请核对 filters。');
  if (!report) {
    if (!batch.criteria) throw new Error('首次保存需提供 criteria，说明筛选条件。');
    report = {
      format: 'job-report-v1',
      topic: batch.topic?.trim() ?? 'Agent 开发岗位',
      criteria: batch.criteria.trim(),
      cities: names.map((name) => ({ name, status: '未开始', progress: '' })),
      jobs: [],
    };
  }
  if (
    names.length !== report.cities.length ||
    names.some((n, i) => report.cities[i]?.name !== n) ||
    (batch.topic && batch.topic.trim() !== report.topic) ||
    (batch.criteria && batch.criteria.trim() !== report.criteria)
  ) {
    throw new Error(
      '与已存报告的范围、主题或条件不一致。请只传 path 核对进度，新任务请另用文件名。',
    );
  }
  const current = report.cities[names.indexOf(name)];
  if (!current) throw new Error('报告未包含该城市，请核对本文件的城市范围。');
  if (batch.filters) report.filters = { ...report.filters, ...batch.filters };
  const byLink = new Map(report.jobs.map((j, i) => [j.link, i]));
  const before = report.jobs.length;
  for (const item of batch.jobs) {
    const link = cleanLink(item.link);
    const next = { ...item, link, city: name };
    const index = byLink.get(link);
    if (index !== undefined) {
      const prior = report.jobs[index];
      if (prior) report.jobs[index] = addEvidence(prior, next, report.filters);
    } else {
      byLink.set(link, report.jobs.length);
      report.jobs.push(next);
    }
  }
  report.jobs = report.jobs.map((row) => checkJob(row, report));
  const candidates = report.jobs.filter((row) => row.city === name && row.verdict !== '排除');
  const missingFilter =
    candidates.length > 0 &&
    ['公司规模或来源待核实', '学历要求待核实', '需补充公司规模筛选条件', '需补充学历筛选条件'].some(
      (issue) => candidates.every((row) => row.check?.includes(issue)),
    );
  current.status = missingFilter && batch.status === '已完成' ? '暂停' : batch.status;
  current.progress = batch.progress.trim();
  return { report, added: report.jobs.length - before };
}

export const jobReportTool: AgentTool<typeof parameters> = {
  name: 'job_report',
  label: '更新岗位报告',
  replay: 'never',
  description:
    '仅用于 BOSS 岗位采集。传 path 和 batch 增量更新一份可续采的 Markdown 成果，按链接去重、排序，分别展示符合和待核实项的要求与职责。排除项仅计数并保留在内部。首次传 criteria 与对应的 filters。实读详情传 detailRead=true，补充字段时用原链接和完整记录。硬条件或职责缺证据时以工具校验结果为准。仅传 path 读取进度。',
  parameters,
  async execute(_id, params) {
    const sessionId = currentReadScope();
    if (!sessionId || sessionId === 'global' || sessionId === LIBRARY_SCOPE)
      throw new Error('请在当前会话内保存岗位报告。');
    if (!Value.Check(parameters, params))
      throw new Error('请核对岗位报告字段，每批最多 50 条，缺失信息写“未注明”。');
    const path = normalizeVfsPath(params.path);
    if (
      !/^files\/.+\.md$/i.test(path) ||
      !path.startsWith('files/') ||
      /\/\d+\.md$/i.test(path) ||
      params.path.trim().endsWith('/')
    ) {
      throw new Error(
        '请固定使用 files/ 下有明确名称的一份 Markdown，如 files/Agent开发岗位汇总.md，不按批次编号。',
      );
    }
    const prior = await readToolDocument(sessionId, path);
    if (prior && !Value.Check(schema, prior.state))
      throw new Error('文件不是兼容的岗位报告，已保留原文件，请核对路径。');
    let report = prior ? (prior.state as JobReport) : null;
    let added = 0;
    if (params.batch) {
      ({ report, added } = merge(report, params.batch));
      await putTextFile({
        sessionId,
        path,
        mime: 'text/markdown',
        source: 'tool',
        text: renderJobReport(report, new Date()),
        update: { previous: prior?.contentId ?? null, state: report },
      });
    }
    if (!report)
      return {
        content: [{ type: 'text', text: '该路径尚无报告，请核对路径或提交首批。' }],
        details: { path },
      };
    if (!params.batch) {
      const saved = report;
      report.jobs = report.jobs.map((row) => checkJob(row, saved));
    }
    const counts = reportCounts(report.jobs);
    const pending = report.cities.filter((c) => c.status !== '已完成');
    const lines = [
      `${params.batch ? '已保存' : '已读取'} ${path}，新增 ${added}，累计 ${report.jobs.length} 个岗位（符合 ${counts.符合}、待核实 ${counts.待核实}、排除 ${counts.排除}）。`,
      `未完成城市：${pending.map((c) => c.name).join('、') || '无'}。`,
    ];
    const gaps = new Set(
      report.jobs.filter((row) => row.verdict === '待核实' && row.check).map((row) => row.check),
    );
    if (gaps.size)
      lines.push(`待核实原因：${[...gaps].slice(0, 4).join('；')}。请核对后使用原链接补全。`);
    if (!params.batch)
      lines.push(
        report.topic,
        report.criteria,
        ...(report.filters ? [`filters=${JSON.stringify(report.filters)}`] : []),
        ...report.cities.map((c) => `${c.name} · ${c.status} · ${c.progress}`),
      );
    else if (
      params.batch.status === '已完成' &&
      pending.some((c) => c.name === params.batch?.city.trim())
    )
      lines.push(
        '本城候选全部缺少同一硬性筛选依据，已保存为暂停。请先核实筛选，必要时用 ask_user 请求协助，不要继续扩大采集。',
      );
    else if (params.batch.status === '已完成' && pending.length)
      lines.push('按用户指定的范围继续下一城，无需等待确认。');
    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      details: { path, uri: vfsUri(sessionId, path), added, total: report.jobs.length, counts },
    };
  },
};
