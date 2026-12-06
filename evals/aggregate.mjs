#!/usr/bin/env node
// 汇总 evals/runs 下的 trace.json，生成 baseline.md。
// 用法：node evals/aggregate.mjs [runsDir] [outFile]
import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const EVALS_DIR = import.meta.dirname;
const REPO_DIR = path.resolve(EVALS_DIR, '..');
const runsDir = path.resolve(process.argv[2] ?? path.join(EVALS_DIR, 'runs'));
const outFile = path.resolve(process.argv[3] ?? path.join(EVALS_DIR, 'baseline.md'));
const verdictFile = process.env.EVALS_VERDICTS ?? path.join(EVALS_DIR, 'verdicts.json');

const STATUS_LABEL = {
  done: '完成',
  error: '报错',
  stopped: '中止',
  running: '未结束',
};

async function findTraceFiles(dir) {
  const found = [];
  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name === 'trace.json') found.push(full);
    }
  }
  await walk(dir);
  return found.sort();
}

function caseIdOf(file) {
  const relative = path.relative(runsDir, file);
  const parts = relative.split(path.sep);
  return parts.length > 1 ? parts[0] : '未归类';
}

async function loadVerdicts() {
  try {
    return JSON.parse(await readFile(verdictFile, 'utf8'));
  } catch {
    return {};
  }
}

const titleCache = new Map();

async function caseTitle(id) {
  if (titleCache.has(id)) return titleCache.get(id);
  let title = id;
  try {
    const text = await readFile(path.join(EVALS_DIR, 'cases', `${id}.md`), 'utf8');
    const heading = text.match(/^#\s+(.+)$/m);
    if (heading) title = heading[1].trim();
  } catch {
    // 没有对应 case 文件时直接用目录名
  }
  titleCache.set(id, title);
  return title;
}

function gitInfo() {
  try {
    const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], {
      cwd: REPO_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return { commit, dirty: dirty.length > 0 };
  } catch {
    return null;
  }
}

function seconds(value) {
  return `${(value / 1000).toFixed(1)}s`;
}

function tokens(value) {
  return Math.round(value).toLocaleString('en-US');
}

function flagSummary(flags) {
  if (!flags) return '—';
  const parts = [];
  if (flags.repeatCalls > 0) parts.push(`repeat×${flags.repeatCalls}`);
  if (flags.unverifiedActions > 0) parts.push(`unverified×${flags.unverifiedActions}`);
  if (flags.actionWithoutInspect) parts.push('no-inspect');
  if (flags.readEmpty > 0) parts.push(`readEmpty×${flags.readEmpty}`);
  if (flags.blocked) parts.push('blocked');
  if (flags.screenshotOnTextTask) parts.push('text+screenshot');
  if (flags.forbiddenLabels?.length) parts.push(`label:${flags.forbiddenLabels.join('/')}`);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

const files = await findTraceFiles(runsDir);
if (files.length === 0) {
  console.log(`没有找到 trace.json。先按 evals/README.md 跑一条 case，把导出解压到 ${runsDir}`);
  process.exit(1);
}

const verdicts = await loadVerdicts();
const rows = [];

for (const file of files) {
  let trace;
  try {
    trace = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    console.warn(`跳过无法解析的文件：${file}（${error.message}）`);
    continue;
  }
  const runs = Array.isArray(trace.runs) ? trace.runs : [];
  const caseId = caseIdOf(file);
  const runMatch = path.basename(path.dirname(file)).match(/^run(\d+)$/);
  const runNumber = runMatch ? Number(runMatch[1]) : Number.MAX_SAFE_INTEGER;
  runs.forEach((run, index) => {
    rows.push({
      caseId,
      file,
      runNumber,
      index,
      prompt: run.prompt ?? '',
      model: run.model?.modelId ?? '未知',
      status: run.status ?? 'done',
      preset: run.budget?.preset ?? '—',
      stopReason: run.stopReason ?? null,
      stopDetail: run.stopDetail ?? null,
      // 授权卡片是交互记录，不是工具调用；判定里的「步数」按工具算。
      steps: Array.isArray(run.steps)
        ? run.steps.filter((step) => step.tool !== 'permission').length
        : 0,
      tokens: run.usage?.totalTokens ?? 0,
      durationMs: (run.endedAt ?? run.startedAt ?? 0) - (run.startedAt ?? 0),
      flags: run.flags,
    });
  });
}

rows.sort((left, right) => {
  if (left.caseId !== right.caseId) return left.caseId.localeCompare(right.caseId);
  if (left.runNumber !== right.runNumber) return left.runNumber - right.runNumber;
  return left.index - right.index;
});

const byCase = new Map();
for (const row of rows) {
  if (!byCase.has(row.caseId)) byCase.set(row.caseId, []);
  byCase.get(row.caseId).push(row);
}

for (const [caseId, caseRows] of byCase) {
  const verdictList = Array.isArray(verdicts[caseId]) ? verdicts[caseId] : [];
  caseRows.forEach((row, index) => {
    const verdict = verdictList[index];
    row.verdict = verdict === 'pass' || verdict === 'fail' || verdict === 'blocked' ? verdict : null;
  });
}

const average = (list) => (list.length === 0 ? 0 : list.reduce((sum, value) => sum + value, 0) / list.length);
const models = [...new Set(rows.map((row) => row.model))];
const git = gitInfo();

const lines = [];
lines.push('# pagehand eval baseline');
lines.push('');
lines.push(`- 生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`);
if (git) {
  lines.push(`- 代码版本：\`${git.commit}\`${git.dirty ? '（工作区有未提交改动）' : ''}`);
} else {
  lines.push('- 代码版本：未取到 git 信息');
}
lines.push(`- 模型：${models.join('、')}`);
lines.push(`- trace 文件：${files.length} 个 · 运行记录：${rows.length} 条`);
lines.push('');

lines.push('## 汇总');
lines.push('');
lines.push('| case | 运行 | 通过 | 未填 | 平均工具步数 | 平均 token | 平均耗时 | 状态分布 |');
lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const [caseId, caseRows] of byCase) {
  const passed = caseRows.filter((row) => row.verdict === 'pass').length;
  const filled = caseRows.filter((row) => row.verdict !== null).length;
  const statusCount = new Map();
  for (const row of caseRows) {
    statusCount.set(row.status, (statusCount.get(row.status) ?? 0) + 1);
  }
  const statusText = [...statusCount.entries()]
    .map(([status, count]) => `${STATUS_LABEL[status] ?? status}×${count}`)
    .join(' · ');
  lines.push(
    `| ${await caseTitle(caseId)} | ${caseRows.length} | ${passed}/${filled || 0} | ${caseRows.length - filled} | ${average(caseRows.map((row) => row.steps)).toFixed(1)} | ${tokens(average(caseRows.map((row) => row.tokens)))} | ${seconds(average(caseRows.map((row) => row.durationMs)))} | ${statusText} |`,
  );
}
lines.push('');
lines.push('> 「通过」的分母是已填判定的运行数。看到「未填」就去补 `evals/verdicts.json`。');
lines.push('');

function stopSummary(row) {
  if (!row.stopReason) return '—';
  return row.stopDetail ? `${row.stopReason}/${row.stopDetail}` : row.stopReason;
}

lines.push('## 明细');
lines.push('');
lines.push('| case | # | 判定 | 状态 | 预算 | 停止原因 | 工具步数 | token | 耗时 | flags |');
lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const [caseId, caseRows] of byCase) {
  caseRows.forEach((row, index) => {
    lines.push(
      `| ${caseId} | ${index + 1} | ${row.verdict ?? '—'} | ${STATUS_LABEL[row.status] ?? row.status} | ${row.preset} | ${stopSummary(row)} | ${row.steps} | ${tokens(row.tokens)} | ${seconds(row.durationMs)} | ${flagSummary(row.flags)} |`,
    );
  });
}
lines.push('');
lines.push('## flags 说明');
lines.push('');
lines.push('| flag | 含义 |');
lines.push('| --- | --- |');
lines.push('| `repeat` | 同一目标被重复调用 |');
lines.push('| `unverified` | 动作后两轮内没有任何读取/截图验证 |');
lines.push('| `no-inspect` | 动作前没有先看页面结构 |');
lines.push('| `readEmpty` | 读取返回空 |');
lines.push('| `blocked` | 命中登录墙、验证码、操作频繁等文案 |');
lines.push('| `text+screenshot` | 纯文本任务却先截图 |');
lines.push('| `label:*` | 命中点赞、收藏、关注、评论等敏感目标，需要人工确认是只读还是写入 |');
lines.push('');

await writeFile(outFile, `${lines.join('\n')}\n`, 'utf8');
console.log(`已写入 ${outFile}`);
console.log(`case ${byCase.size} 条 · 运行 ${rows.length} 条 · trace ${files.length} 个`);
