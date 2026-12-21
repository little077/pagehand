import { detailRead, monthlyRange } from './job-criteria';
import type { JobReport } from './job-report';

type Listing = JobReport['jobs'][number];

// 网页字段只作为行内文字展示，不能生成表格列、标题或额外链接。
function inline(text: string) {
  return text
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\|*_[\]~`])/g, '\\$1');
}

function brief(text: string) {
  const chars = Array.from(text.trim().replace(/\s+/gu, ' '));
  return inline(chars.length > 66 ? `${chars.slice(0, 65).join('')}…` : chars.join(''));
}

function table(lines: string[], jobs: Listing[], verdict: '符合' | '待核实') {
  const pending = verdict === '待核实';
  lines.push('', `## ${verdict}岗位（${jobs.length}）`, '');
  if (!jobs.length) {
    lines.push(pending ? '暂无待核实岗位。' : '暂无已确认符合全部条件的岗位。');
    return;
  }
  lines.push(
    '| 公司 | 岗位 | 城市 | 月薪 | 经验 | 学历 | 核心招聘要求 | 主要职责 |' +
      (pending ? ' 待核实原因 |' : ''),
    `| --- | --- | --- | --- | --- | --- | --- | --- |${pending ? ' --- |' : ''}`,
  );
  for (const job of jobs) {
    const cells = [
      inline(job.company),
      `[${inline(job.title)}](${job.link})`,
      inline(job.city),
      inline(job.salary),
      inline(job.experience),
      inline(job.education ?? '未注明'),
      brief(job.requirements),
      brief(job.duties),
    ];
    if (pending) cells.push(brief(job.check ?? job.reason));
    lines.push(`| ${cells.join(' | ')} |`);
  }
}

export function reportCounts(jobs: JobReport['jobs']) {
  const counts = { 符合: 0, 待核实: 0, 排除: 0 };
  for (const job of jobs) counts[job.verdict]++;
  return counts;
}

export function renderJobReport(report: JobReport, date: Date) {
  const { cities, jobs, criteria, topic } = report;
  const complete = cities.every((c) => c.status === '已完成');
  const unstarted = cities.filter((c) => c.status === '未开始').map((c) => inline(c.name));
  const counts = reportCounts(jobs);
  const scope = cities.length === 1 && cities[0] ? inline(cities[0].name) : '多城市';
  const lines = [
    `# ${scope} ${inline(topic)} · ${complete ? '采集报告' : '阶段报告'}`,
    '',
    `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日　｜　BOSS 直聘　｜　已扫描 ${jobs.length} 个去重岗位，已读详情 ${jobs.filter(detailRead).length} 个，**${counts.符合} 个符合**，${counts.待核实} 个待核实，${counts.排除} 个排除。${unstarted.length ? `${unstarted.join('、')}尚未开始。` : ''}`,
    '',
    '各组按月薪上限、下限从高到低排序，未知薪资放在组末。点击岗位名称查看原招聘页。排除项仅计入统计。',
  ];
  const companies = new Map<string, Listing[]>();
  for (const verdict of ['符合', '待核实'] as const) {
    const sorted = jobs
      .filter((job) => job.verdict === verdict)
      .map((job) => ({ job, range: monthlyRange(job.salary) }))
      .sort(
        (a, b) =>
          (b.range?.max ?? -1) - (a.range?.max ?? -1) ||
          (b.range?.min ?? -1) - (a.range?.min ?? -1),
      )
      .map((row) => row.job);
    table(lines, sorted, verdict);
    for (const job of sorted) {
      const company = inline(job.company);
      const group = companies.get(company) ?? [];
      group.push(job);
      companies.set(company, group);
    }
  }
  if (companies.size) lines.push('', '## 岗位详情');
  for (const [company, positions] of companies) {
    lines.push('', `### ${company}`);
    for (const job of positions) {
      lines.push(
        '',
        `**[${inline(job.title)}](${job.link})** · ${inline(job.salary)} · ${inline(job.location)}`,
        '',
        `- **学历与经验**　${inline(job.education ?? '未注明')} · ${inline(job.experience)}`,
        `- **公司规模**　${inline(job.companySize ?? '未注明')}${job.sizeSource ? `（${inline(job.sizeSource)}）` : ''}`,
        `- **招聘要求**　${inline(job.requirements)}`,
        ...(job.bonus ? [`- **加分项**　${inline(job.bonus)}`] : []),
        `- **主要职责**　${inline(job.duties)}`,
        `- **判断依据**　${inline(job.reason)}`,
        `- **筛选结论**　${job.verdict}${job.check ? `（${inline(job.check)}）` : ''}`,
      );
    }
  }
  lines.push(
    '',
    '---',
    '',
    '## 检索范围与续采位置',
    '',
    `- **本次范围**　${cities.map((c) => inline(c.name)).join('、')}。仅统计已保存的去重岗位。`,
    `- **筛选条件**　${inline(criteria)}`,
  );
  for (const city of cities) {
    const cityJobs = jobs.filter((job) => job.city === city.name);
    const summary = reportCounts(cityJobs);
    lines.push(
      `- **${inline(city.name)}进度**　${city.status}，${cityJobs.length} 个岗位（${summary.符合} 符合、${summary.待核实} 待核实、${summary.排除} 排除）。${inline(city.progress)}`,
    );
  }
  return `${lines.join('\n')}\n`;
}
