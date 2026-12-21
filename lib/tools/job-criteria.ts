import type { JobReport } from './job-report';

type Listing = JobReport['jobs'][number];

const jobIdPattern = /^[\w~-]{1,128}$/;

function hasValue(value?: string): value is string {
  return (
    !!value?.trim() &&
    !/^(?:未读|详情未读|未采集|未获取|未核实|未注明|未提供|未知|暂无|不详|不明确|待核实|无信息|无详情|N\/?A\b|[-—]+$)|待核实$|[\uE000-\uF8FF\uFFFD]/i.test(
      value.trim(),
    )
  );
}

function detailRead(job: Listing) {
  // 旧版没有 detailRead，只能从已保存的详情摘要判断。
  return job.detailRead ?? hasValue(job.duties);
}

function normalize(value: string) {
  return value
    .normalize('NFKC')
    .replace(/\s/g, '')
    .replace(/[–—~至]/g, '-');
}

// 只接受完整、单位明确的月薪。薪数不参与区间比较。
function monthlyRange(salary: string) {
  const match =
    /^(?:月薪[:：]?)?(\d+(?:\.\d+)?)([K千万元]?)(?:-(\d+(?:\.\d+)?)([K千万元]?))?(?:\/月)?(?:[·•x×*]?\d+薪)?$/i.exec(
      normalize(salary),
    );
  if (!match || !(match[2] || match[4])) return null;
  const factor = (unit?: string) => (unit === '万' ? 10000 : unit === '元' ? 1 : 1000);
  const min = Math.round(Number(match[1]) * factor(match[2] || match[4]));
  const max = match[3] ? Math.round(Number(match[3]) * factor(match[4] || match[2])) : min;
  return min > 0 && max >= min && Number.isSafeInteger(max) ? { min, max } : null;
}

function sizeRange(value: string) {
  const match = /^(\d+)(?:-(\d+))?人?(以上|以下)?$/.exec(normalize(value));
  if (!match) return null;
  const min = match[3] === '以下' ? 0 : Number(match[1]);
  const max = match[3] === '以上' ? Infinity : Number(match[2] ?? match[1]);
  return max >= min ? { min, max } : null;
}

function hasSizeSource(value?: string) {
  return (
    hasValue(value) &&
    !/(未选|未应用|未生效|失败|无法|不确定|未核实|未确认|待核实|推测|用户要求)/.test(value)
  );
}

function sizeMatches(value: string, allowed: string[]) {
  const ranges = allowed
    .map(sizeRange)
    .filter((r) => r !== null)
    .sort((a, b) => a.min - b.min);
  const actual = normalize(value)
    .split(/或|、|,|\//)
    .map(sizeRange);
  const results = actual.map((range) => {
    if (!range) return null;
    let next = range.min;
    for (const r of ranges) {
      if (r.min > next) break;
      if (r.max >= range.max) return true;
      next = Math.max(next, r.max + 1);
    }
    if (
      ranges.length === allowed.length &&
      ranges.every((r) => range.max < r.min || range.min > r.max)
    )
      return false;
    return null;
  });
  return results.every((r) => r === true) ? true : results.every((r) => r === false) ? false : null;
}

function educationMatches(value: string, allowed: string[]) {
  const degree = (s: string) =>
    normalize(s)
      .replace(/学历/g, '')
      .replace(/及?以上$/, '');
  const ranks = ['初中', '高中', '中专', '大专', '本科', '硕士', '博士'];
  const actual = degree(value);
  if (!hasValue(actual)) return null;
  if (
    allowed.some(
      (s) =>
        degree(s) === actual ||
        (/以上/.test(s) &&
          ranks.indexOf(degree(s)) >= 0 &&
          ranks.indexOf(actual) >= ranks.indexOf(degree(s))),
    )
  )
    return true;
  return ranks.includes(actual) && allowed.every((s) => ranks.includes(degree(s))) ? false : null;
}

function agentWork(text: string) {
  // 只做最低限度的证据检查，具体职责相关性仍由模型对照原文判断。
  return text
    .split(/[；;。！？\n]/)
    .some(
      (sentence) =>
        /Agent|智能体|多代理|工具调用|任务规划|工作流编排|Function\s*Calling|Tool\s*(?:Use|Calling)/i.test(
          sentence,
        ) &&
        /开发|设计|构建|研发|实现|搭建|优化|维护|评测|编排|集成|调度|建设|负责|接入|落地|develop|implement|build|design|evaluat/i.test(
          sentence,
        ) &&
        !/不涉及|无关|未涉及|未提及|无(?:任何)?(?:AI)?(?:Agent|智能体)|不(?:负责|包含|做|开发)(?:AI)?(?:Agent|智能体)|仅使用|仅用|只用|辅助编程/i.test(
          sentence.replace(/\s+/g, ''),
        ),
    );
}

function checkJob(
  job: Listing,
  report: Pick<JobReport, 'filters' | 'topic' | 'criteria'>,
): Listing {
  const { filters, topic, criteria } = report;
  const missing: string[] = [];
  const failed: string[] = [];
  if (filters?.salary) {
    const salary = monthlyRange(job.salary);
    if (!salary) missing.push('月薪待核实');
    else if (salary.max < filters.salary.min || salary.min > filters.salary.max)
      failed.push('月薪与目标区间无交集');
  } else if (
    /(?:薪资|月薪|待遇)[^，,；;。]{0,16}\d|\d+\s*[-–—~至]\s*\d+\s*[kK千万]/.test(criteria)
  ) {
    missing.push('需补充月薪筛选区间');
  }
  if (filters?.education) {
    const match = educationMatches(job.education ?? '', filters.education);
    if (match === false) failed.push('学历要求不符合');
    else if (match === null) missing.push('学历要求待核实');
  }
  if (
    !filters?.education &&
    /(?:学历|要求)[：:为\s]*(?:高中|中专|大专|本科|硕士|博士)/.test(criteria)
  )
    missing.push('需补充学历筛选条件');
  if (!filters?.companySize && /\d+\s*[-–—~至]\s*\d+\s*人/.test(criteria))
    missing.push('需补充公司规模筛选条件');
  if (filters?.companySize) {
    const match = sizeMatches(job.companySize ?? '', filters.companySize);
    const sourced = hasSizeSource(job.sizeSource);
    if (match === false && sourced) failed.push('公司规模不符合');
    else if (match !== true || !sourced) missing.push('公司规模或来源待核实');
  }
  if (!detailRead(job) || !hasValue(job.duties)) missing.push('未核实岗位详情');
  else if (/agent|智能体/i.test(topic) && !agentWork(job.duties))
    missing.push('缺少智能体开发职责依据');
  if (!hasValue(job.requirements)) missing.push('招聘要求待核实');
  const assessment = job.assessment ?? job.verdict;
  const excluded = assessment === '排除' || failed.length > 0;
  const issues = excluded ? failed : missing;
  return {
    ...job,
    verdict: excluded ? '排除' : missing.length ? '待核实' : assessment,
    assessment,
    check: issues.join('、') || undefined,
  };
}

export {
  agentWork,
  checkJob,
  detailRead,
  educationMatches,
  hasSizeSource,
  hasValue,
  jobIdPattern,
  monthlyRange,
  sizeMatches,
};
