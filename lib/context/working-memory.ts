import { estimateTextTokens } from './tokens';
import type { ContextBlock, WorkingMemory } from './types';

const MAX_CONSTRAINTS = 12;
const MAX_FACTS = 20;
const MAX_COMPLETED = 20;
const MAX_ERRORS = 8;
const MAX_PENDING = 12;
const MAX_SIDE_EFFECTS = 10;
const MAX_REFS = 8;
const WRITE_TOOLS = new Set(['interact', 'tab']);

/**
 * 摘要渲染后的体积上限。压缩后这张交接单会一直留在上下文里，每轮都重发；
 * 它自己胖起来，压缩就白做了。
 */
export const MAX_WORKING_MEMORY_TOKENS = 1_800;

export function emptyWorkingMemory(): WorkingMemory {
  return {
    version: 1,
    goal: '',
    constraints: [],
    facts: [],
    completed: [],
    pending: [],
    errors: [],
    sideEffects: [],
    nextStep: '',
    doNotRepeat: [],
    openQuestions: [],
    episode: '',
    refs: [],
  };
}

function clean(value: unknown, maxChars: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, maxChars) : '';
}

function stringList(value: unknown, max: number, maxChars: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => clean(item, maxChars))
    .filter((item) => item.length > 0)
    .slice(0, max);
}

/** 给模型看的渲染；保持短、分条、可扫描。 */
export function renderWorkingMemory(memory: WorkingMemory): string {
  const lines = ['[上下文压缩摘要 v1]'];
  lines.push(`目标：${memory.goal || '（未记录）'}`);
  if (memory.page) {
    lines.push(`当前页面：${memory.page.title || '（无标题）'} · ${memory.page.url}`);
  }
  const list = (label: string, values: string[], empty = '（无）') => {
    lines.push(`${label}：`);
    if (values.length === 0) {
      lines.push(`- ${empty}`);
      return;
    }
    for (const value of values) lines.push(`- ${value}`);
  };

  list('约束', memory.constraints);
  list(
    '已完成',
    memory.completed.map(
      (item) => `${item.action} → ${item.result}${item.verified ? '（已验证）' : '（待验证）'}`,
    ),
  );
  list('未完成', memory.pending);
  list(
    '踩过的坑',
    memory.errors.map((item) => `${item.what}；避免：${item.avoid}`),
  );
  if (memory.sideEffects.length > 0) {
    list(
      '副作用待验证',
      memory.sideEffects.map(
        (item) => `${item.action} ${item.target}${item.verified ? '（已验证）' : '（待验证）'}`,
      ),
    );
  }
  lines.push(`下一步：${memory.nextStep || '（未记录）'}`);
  list('不要重复', memory.doNotRepeat);
  if (memory.refs.length > 0) {
    lines.push('原文句柄（压缩前原文；如无必要不要回读）：');
    for (const ref of memory.refs.slice(0, MAX_REFS)) lines.push(`- ${ref}`);
  }
  if (memory.facts.length > 0) {
    lines.push('关键事实：');
    for (const fact of memory.facts) {
      lines.push(`- ${fact.text}（来源 ${fact.evidence}）`);
    }
  }
  if (memory.episode) lines.push(`经过：${memory.episode}`);
  lines.push('（原始消息仍保存在本机；需要细节时调用 read_artifact。）');
  return lines.join('\n');
}

export function workingMemoryTokens(memory: WorkingMemory): number {
  return estimateTextTokens(renderWorkingMemory(memory));
}

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('摘要不是 JSON 对象');
  return JSON.parse(unfenced.slice(start, end + 1));
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

/**
 * 校验模型输出。没有 evidence 的 fact 直接丢掉，这是最便宜的防幻觉手段。
 * 形状不对直接抛错，让上层走规则摘要。
 */
export function parseWorkingMemory(text: string, evidenceIds: Set<string>): WorkingMemory {
  const raw = objectValue(parseJson(text));
  if (!raw) throw new Error('摘要不是对象');

  const goal = clean(raw.goal, 300);
  if (!goal) throw new Error('摘要缺少 goal');

  const facts: WorkingMemory['facts'] = [];
  if (Array.isArray(raw.facts)) {
    for (const item of raw.facts) {
      const fact = objectValue(item);
      const factText = clean(fact?.text, 300);
      const evidence = clean(fact?.evidence, 80);
      if (!factText || !evidence || !evidenceIds.has(evidence)) continue;
      facts.push({ text: factText, evidence });
    }
  }

  const completed: WorkingMemory['completed'] = [];
  if (Array.isArray(raw.completed)) {
    for (const item of raw.completed) {
      const entry = objectValue(item);
      const action = clean(entry?.action, 120);
      const result = clean(entry?.result, 300);
      if (!action) continue;
      completed.push({ action, result, verified: entry?.verified === true });
    }
  }

  const errors: WorkingMemory['errors'] = [];
  if (Array.isArray(raw.errors)) {
    for (const item of raw.errors) {
      const entry = objectValue(item);
      const what = clean(entry?.what, 240);
      const avoid = clean(entry?.avoid, 240);
      if (what) errors.push({ what, avoid: avoid || '换一个工具或重新读取' });
    }
  }

  const sideEffects: WorkingMemory['sideEffects'] = [];
  if (Array.isArray(raw.sideEffects)) {
    for (const item of raw.sideEffects) {
      const entry = objectValue(item);
      const action = clean(entry?.action, 80);
      const target = clean(entry?.target, 160);
      if (action) sideEffects.push({ action, target, verified: entry?.verified === true });
    }
  }

  const pageValue = objectValue(raw.page);
  const pageUrl = clean(pageValue?.url, 500);
  const page =
    pageUrl.length > 0 ? { url: pageUrl, title: clean(pageValue?.title, 160) } : undefined;

  return {
    version: 1,
    goal,
    constraints: stringList(raw.constraints, MAX_CONSTRAINTS, 240),
    ...(page ? { page } : {}),
    facts: facts.slice(0, MAX_FACTS),
    completed: completed.slice(0, MAX_COMPLETED),
    pending: stringList(raw.pending, MAX_PENDING, 240),
    errors: errors.slice(0, MAX_ERRORS),
    sideEffects: sideEffects.slice(0, MAX_SIDE_EFFECTS),
    nextStep: clean(raw.nextStep, 300),
    doNotRepeat: stringList(raw.doNotRepeat, MAX_PENDING, 240),
    openQuestions: stringList(raw.openQuestions, MAX_PENDING, 240),
    episode: clean(raw.episode, 400),
    refs: stringList(raw.refs, MAX_REFS, 300),
  };
}

function blockText(block: ContextBlock): string {
  const parts: string[] = [];
  for (const message of block.messages) {
    if (typeof message.content === 'string') {
      parts.push(message.content);
      continue;
    }
    for (const item of message.content) {
      if (item.type === 'text') parts.push(item.text);
    }
  }
  return parts.join('\n').trim();
}

function blockToolName(block: ContextBlock): string {
  for (const message of block.messages) {
    if (message.role === 'toolResult') return message.toolName;
  }
  return block.role;
}

/**
 * L1 规则摘要：不调用模型，永远可用。
 * 它只求“能继续干活”，不追求叙事质量；真正的 L0 是模型摘要。
 */
export function deterministicWorkingMemory(input: {
  blocks: ContextBlock[];
  previous?: WorkingMemory | null;
  page?: { url: string; title: string } | null;
}): WorkingMemory {
  const base = input.previous ?? emptyWorkingMemory();
  const memory: WorkingMemory = {
    ...base,
    constraints: [...base.constraints],
    facts: [...base.facts],
    completed: [...base.completed],
    pending: [...base.pending],
    errors: [...base.errors],
    sideEffects: [...base.sideEffects],
    doNotRepeat: [...base.doNotRepeat],
    openQuestions: [...base.openQuestions],
    refs: [...base.refs],
  };

  if (!memory.goal) {
    for (const block of input.blocks) {
      if (block.role !== 'user') continue;
      memory.goal = blockText(block).slice(0, 300);
      break;
    }
  }
  if (input.page) memory.page = input.page;

  const episode: string[] = [];
  for (const block of input.blocks) {
    const text = blockText(block);
    if (block.role === 'assistant') {
      if (text) {
        episode.push(`助手：${text.slice(0, 160)}`);
        memory.nextStep = text.slice(0, 300);
      }
      continue;
    }
    if (block.role !== 'tool') continue;

    const tool = blockToolName(block);
    const result = text.slice(0, 300);
    const isError = block.messages.some(
      (message) => message.role === 'toolResult' && message.isError,
    );
    if (isError) {
      memory.errors.push({
        what: `${tool} 失败：${result}`,
        avoid: '先确认页面状态，换参数或工具',
      });
    } else {
      memory.completed.push({ action: tool, result, verified: false });
      if (WRITE_TOOLS.has(tool)) {
        memory.sideEffects.push({ action: tool, target: result.slice(0, 120), verified: false });
      }
    }
    episode.push(`${tool}：${result.slice(0, 120)}`);
  }

  memory.episode = episode.join('；').slice(0, 400);
  if (!memory.nextStep) memory.nextStep = '继续当前任务；先确认页面状态再操作。';
  memory.pending = memory.pending.length > 0 ? memory.pending : ['继续当前任务'];
  memory.doNotRepeat = [
    ...memory.doNotRepeat,
    ...memory.completed.slice(-6).map((item) => `${item.action} → ${item.result.slice(0, 80)}`),
  ].slice(-MAX_PENDING);
  return mergeWorkingMemory(base, memory);
}

function dedupeBy<T>(items: T[], key: (item: T) => string, max: number): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const value = key(item);
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(item);
  }
  return out.slice(-max);
}

/** 新摘要和旧摘要合并；数组去重并设上限，避免每压一次胖一圈。 */
export function mergeWorkingMemory(previous: WorkingMemory, next: WorkingMemory): WorkingMemory {
  const completed = dedupeBy(
    [...previous.completed, ...next.completed],
    (item) => `${item.action}::${item.result}`,
    MAX_COMPLETED,
  );
  const facts = dedupeBy([...previous.facts, ...next.facts], (item) => item.text, MAX_FACTS);
  const errors = dedupeBy([...previous.errors, ...next.errors], (item) => item.what, MAX_ERRORS);
  const sideEffects = dedupeBy(
    [...previous.sideEffects, ...next.sideEffects],
    (item) => `${item.action}::${item.target}`,
    MAX_SIDE_EFFECTS,
  );
  const constraints = dedupeBy(
    [...previous.constraints, ...next.constraints],
    (item) => item,
    MAX_CONSTRAINTS,
  );
  const refs = dedupeBy([...previous.refs, ...next.refs], (item) => item, MAX_REFS);
  const pending = dedupeBy([...next.pending, ...previous.pending], (item) => item, MAX_PENDING);
  const page = next.page ?? previous.page;

  return {
    version: 1,
    goal: next.goal || previous.goal,
    constraints,
    ...(page ? { page } : {}),
    facts,
    completed,
    pending,
    errors,
    sideEffects,
    nextStep: next.nextStep || previous.nextStep,
    doNotRepeat: dedupeBy(
      [...previous.doNotRepeat, ...next.doNotRepeat],
      (item) => item,
      MAX_PENDING,
    ),
    openQuestions: dedupeBy(
      [...previous.openQuestions, ...next.openQuestions],
      (item) => item,
      MAX_PENDING,
    ),
    episode: next.episode || previous.episode,
    refs,
  };
}
