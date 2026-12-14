import { sanitizeMemoryContent, validateMemoryDraft } from './retrieve';
import {
  MEMORY_CONTENT_MAX_CHARS,
  MEMORY_EXTRACT_MAX_OPS,
  MEMORY_KIND_LABELS,
  MEMORY_ORGANIZE_MAX_OPS,
  type MemoryOp,
  type MemoryOpCounts,
  type MemoryRecord,
} from './types';

/** 本轮任务交给提炼模型的物料；由会话从这一轮的消息与工具结果里裁剪出来。 */
export interface MemoryRunDigest {
  userText: string;
  steps: Array<{ tool: string; ok: boolean; summary: string }>;
  answer: string;
  calls: number;
}

const DIGEST_USER_MAX_CHARS = 1_500;
const DIGEST_ANSWER_MAX_CHARS = 3_000;
const DIGEST_STEP_MAX_CHARS = 220;
const DIGEST_MAX_STEPS = 24;
const CATALOG_MAX_CHARS = 12_000;
const ORGANIZE_CATALOG_MAX_CHARS = 16_000;
const SHORT_CHARS = 48;

function clip(value: string, max: number): string {
  const chars = [...value];
  if (chars.length <= max) return value;
  return `${chars.slice(0, max).join('')}…`;
}

function short(value: string, max = SHORT_CHARS): string {
  return clip(sanitizeMemoryContent(value), max);
}

function renderCatalog(memories: readonly MemoryRecord[], maxChars: number): string {
  const enabled = memories
    .filter((memory) => memory.enabled)
    .sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id));
  if (enabled.length === 0) return '（暂无）';
  const lines: string[] = [];
  let used = 0;
  let hidden = 0;
  for (const memory of enabled) {
    const pinned = memory.pinned ? '，置顶' : '';
    const line = `- [${memory.id}] (${MEMORY_KIND_LABELS[memory.kind]}/${memory.scope}${pinned}) ${short(memory.content, 120)}`;
    if (used + line.length > maxChars) {
      hidden += 1;
      continue;
    }
    lines.push(line);
    used += line.length + 1;
  }
  if (hidden > 0) lines.push(`（另有 ${hidden} 条因长度限制未列出；不要引用未列出的 id）`);
  return lines.join('\n');
}

const EXTRACT_SYSTEM =
  '你是 Pagehand 的记忆提炼与整理器。你只输出一个 JSON 对象，不要 Markdown 代码围栏，不要解释。';

const ORGANIZE_SYSTEM =
  '你是 Pagehand 的记忆整理器。你只输出一个 JSON 对象，不要 Markdown 代码围栏，不要解释。';

function renderDigest(digest: MemoryRunDigest): string {
  const steps =
    digest.steps.length === 0
      ? '（没有调用工具）'
      : digest.steps
          .slice(0, DIGEST_MAX_STEPS)
          .map(
            (step) =>
              `- ${step.tool} ${step.ok ? '成功' : '失败'}：${short(step.summary, DIGEST_STEP_MAX_CHARS)}`,
          )
          .join('\n');
  return [
    `【用户本轮消息】\n${clip(digest.userText, DIGEST_USER_MAX_CHARS) || '（无文本）'}`,
    `【执行摘要】共 ${digest.calls} 次模型请求；工具调用：\n${steps}`,
    `【最终回答】\n${clip(digest.answer, DIGEST_ANSWER_MAX_CHARS) || '（无）'}`,
  ].join('\n\n');
}

const OPS_SCHEMA = [
  '{"ops":[',
  '  {"op":"add","content":"≤280字的一句话","kind":"preference|profile|fact|site","scope":"global|site:域名","evidence":"本轮依据"},',
  '  {"op":"update","id":"已有id","content":"改写后的一句话","kind":"...","scope":"..."},',
  '  {"op":"merge","ids":["id1","id2"],"content":"合并后的一句话","kind":"...","scope":"..."},',
  '  {"op":"disable","id":"已有id","reason":"为什么停用"}',
  ']}',
].join('\n');

export function buildExtractPrompt(input: {
  digest: MemoryRunDigest;
  memories: readonly MemoryRecord[];
}): { system: string; user: string } {
  const user = [
    '本轮任务已经正常完成。判断这一轮有没有值得跨会话长期记住的经验（用户的偏好、口径、事实或站点笔记），',
    '并对已有记忆做必要的合并、更新或停用。',
    '',
    renderDigest(input.digest),
    '',
    `【已有记忆】（方括号里是 id；只能引用这里列出的 id）\n${renderCatalog(input.memories, CATALOG_MAX_CHARS)}`,
    '',
    '规则：',
    '1. 只记跨会话仍然成立、关于用户的偏好、资料、事实或站点口径；这一轮的步骤和流程不是记忆，不要输出。',
    `2. 不记一次性数据（订单号、任务进度、单个链接）、页面原文、模型猜测、密码/验证码/证件号/银行卡；内容最多 ${MEMORY_CONTENT_MAX_CHARS} 字。`,
    `3. 宁缺毋滥：最多 ${MEMORY_EXTRACT_MAX_OPS} 个操作；没有值得记的就输出 {"ops":[]}。`,
    '4. 与已有记忆是同一主题（说法不同也算）：用 update 改写那一条并保留 id；多条说的是同一件事：用 merge 合成一条；与用户现在的口径矛盾或明显过时：用 disable 停用；只有新信息才 add。',
    '5. 自动写入的新记忆不要置顶（pinned 不在输出里）；scope 只有确实只在某个网站成立时才写 site:域名。',
    '6. 输出严格 JSON，schema 如下：',
    OPS_SCHEMA,
  ].join('\n');
  return { system: EXTRACT_SYSTEM, user };
}

export function buildOrganizePrompt(memories: readonly MemoryRecord[]): {
  system: string;
  user: string;
} {
  const user = [
    '下面是用户的全部启用中的记忆。请找出其中重复或高度相似的记录、内容矛盾或明显过时的记录，并给出整理操作。',
    '不要新增记忆，也不要改写事实本身；只做合并、改写润色或停用。不确定是否同一件事时就保留。',
    '',
    `【已有记忆】（方括号里是 id；只能引用这里列出的 id）\n${renderCatalog(memories, ORGANIZE_CATALOG_MAX_CHARS)}`,
    '',
    '规则：',
    `1. 最多 ${MEMORY_ORGANIZE_MAX_OPS} 个操作；没有需要整理的输出 {"ops":[]}。`,
    '2. 多条表达同一件事：用 merge（ids 填 2 条及以上，content 写合并且不丢信息的一句话）。',
    '3. 单条表述矛盾、过时或需要改写：用 update（保留 id）。',
    '4. 与其它记忆矛盾、被新口径取代或不再成立：用 disable（停用不删除，reason 写原因）。',
    `5. content 最多 ${MEMORY_CONTENT_MAX_CHARS} 字，不写敏感信息。`,
    '6. 输出严格 JSON，schema 如下：',
    OPS_SCHEMA,
  ].join('\n');
  return { system: ORGANIZE_SYSTEM, user };
}

function stripFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced?.[1]?.trim() ?? trimmed;
}

function extractOpsArray(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (!parsed || typeof parsed !== 'object') return null;
  const ops = (parsed as { ops?: unknown }).ops;
  return Array.isArray(ops) ? ops : null;
}

/** 宽松解析模型的 JSON：优先整段解析，失败再从首尾括号里截。解析不出来返回 null。 */
export function parseAutoOps(raw: string): unknown[] | null {
  const text = stripFence(raw);
  if (!text) return null;
  try {
    return extractOpsArray(JSON.parse(text));
  } catch {
    // 继续尝试截取
  }
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end <= start) return null;
  try {
    return extractOpsArray(JSON.parse(text.slice(start, end + 1)));
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateContent(
  content: unknown,
  kind: unknown,
  scope: unknown,
): { content: string; kind: MemoryRecord['kind']; scope: MemoryRecord['scope'] } | null {
  try {
    return validateMemoryDraft({ content, kind, scope });
  } catch {
    return null;
  }
}

export interface NormalizeAutoOpsOptions {
  allowAdd: boolean;
  maxOps: number;
}

/**
 * 把模型给的原始 ops 收敛成可执行操作：校验 id 存在且启用、内容过敏感与长度检查、
 * 非法操作直接丢弃，最后按上限截断。纯函数，不碰存储。
 */
export function normalizeAutoOps(
  rawOps: readonly unknown[],
  memories: readonly MemoryRecord[],
  options: NormalizeAutoOpsOptions,
): MemoryOp[] {
  const byId = new Map(memories.map((memory) => [memory.id, memory]));
  const out: MemoryOp[] = [];
  for (const raw of rawOps) {
    if (out.length >= options.maxOps) break;
    if (!isRecord(raw)) continue;
    const op = raw.op;
    if (op === 'add') {
      if (!options.allowAdd) continue;
      const draft = validateContent(raw.content, raw.kind ?? 'preference', raw.scope ?? 'global');
      if (!draft) continue;
      const evidence =
        typeof raw.evidence === 'string' ? short(raw.evidence, 120) || undefined : undefined;
      out.push({ op: 'add', ...draft, ...(evidence ? { evidence } : {}) });
      continue;
    }
    if (op === 'update') {
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      const target = byId.get(id);
      if (!target || !target.enabled) continue;
      const draft = validateContent(
        raw.content,
        raw.kind === undefined ? target.kind : raw.kind,
        raw.scope === undefined ? target.scope : raw.scope,
      );
      if (!draft) continue;
      out.push({ op: 'update', id, ...draft });
      continue;
    }
    if (op === 'merge') {
      const ids = Array.isArray(raw.ids)
        ? [...new Set(raw.ids.filter((value): value is string => typeof value === 'string'))]
        : [];
      if (ids.length < 2) continue;
      const targets = ids.map((id) => byId.get(id));
      if (targets.some((target) => !target || !target.enabled)) continue;
      const first = targets[0];
      if (!first) continue;
      const draft = validateContent(
        raw.content,
        raw.kind === undefined ? first.kind : raw.kind,
        raw.scope === undefined ? first.scope : raw.scope,
      );
      if (!draft) continue;
      out.push({ op: 'merge', ids, ...draft });
      continue;
    }
    if (op === 'disable') {
      const id = typeof raw.id === 'string' ? raw.id.trim() : '';
      const target = byId.get(id);
      if (!target || !target.enabled) continue;
      const reason = typeof raw.reason === 'string' ? short(raw.reason, 60) : '';
      out.push({ op: 'disable', id, ...(reason ? { reason } : {}) });
    }
  }
  return out;
}

export function summarizeOps(
  ops: readonly MemoryOp[],
  byId: ReadonlyMap<string, { content: string }>,
): { counts: MemoryOpCounts; summary: string; details: string[] } {
  const counts: MemoryOpCounts = { add: 0, update: 0, merge: 0, disable: 0 };
  const details: string[] = [];
  for (const op of ops) {
    if (op.op === 'add') {
      counts.add += 1;
      details.push(`新增：${short(op.content)}`);
    } else if (op.op === 'update') {
      counts.update += 1;
      details.push(`更新：${short(op.content)}`);
    } else if (op.op === 'merge') {
      counts.merge += 1;
      details.push(`合并 ${op.ids.length} 条 → ${short(op.content)}`);
    } else {
      counts.disable += 1;
      const previous = byId.get(op.id)?.content ?? op.id;
      details.push(`停用：${short(previous)}${op.reason ? `（${op.reason}）` : ''}`);
    }
  }
  const parts: string[] = [];
  if (counts.add > 0) parts.push(`新增 ${counts.add} 条`);
  if (counts.update > 0) parts.push(`更新 ${counts.update} 条`);
  if (counts.merge > 0) parts.push(`合并 ${counts.merge} 组`);
  if (counts.disable > 0) parts.push(`停用 ${counts.disable} 条`);
  return { counts, summary: parts.join(' · ') || '没有改动', details };
}
