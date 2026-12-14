import { estimateTextTokens } from '@/lib/context/tokens';
import {
  MEMORY_CONTENT_MAX_CHARS,
  MEMORY_KIND_LABELS,
  MEMORY_KINDS,
  MEMORY_LIST_LIMIT,
  MEMORY_PINNED_MAX,
  MEMORY_PINNED_TOKEN_BUDGET,
  MEMORY_QUERY_MAX_CHARS,
  MEMORY_SEARCH_LIMIT,
  MemoryError,
  type MemoryKind,
  type MemoryRecord,
  type MemoryScope,
} from './types';

/** 去掉控制字符与尖括号（防止伪造 </memories> 结构），空白归一为单个空格。 */
export function sanitizeMemoryContent(value: unknown): string {
  if (typeof value !== 'string') return '';
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      out += ' ';
      continue;
    }
    if (char === '<' || char === '>') continue;
    out += char;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** 去重键：小写、去空白与标点后取 SHA-256 前 8 字节。只用于去重，不是安全哈希。 */
export async function memoryNormKey(content: string): Promise<string> {
  const normalized = sanitizeMemoryContent(content)
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '');
  const bytes = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest).slice(0, 8))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

const SENSITIVE_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: '密码', pattern: /(密码|口令|password|passwd|\bpwd\b|pin\s*码)/i },
  { label: '验证码', pattern: /(验证码|校验码|动态码|verification\s*code|\botp\b)/i },
  { label: '证件号', pattern: /(身份证|护照号|(?<!\d)\d{17}[\dXx](?!\d))/ },
];

/** 返回命中的敏感类型；没命中返回 null。宁可多拦，不把凭据写进记忆。 */
export function detectSensitiveContent(content: string): string | null {
  for (const { label, pattern } of SENSITIVE_PATTERNS) {
    if (pattern.test(content)) return label;
  }
  const digitRuns = content.match(/\d[\d\s-]{11,}\d/g) ?? [];
  for (const run of digitRuns) {
    const digits = run.replace(/\D/g, '').length;
    if (digits >= 13 && digits <= 19) return '银行卡号';
  }
  return null;
}

export function parseMemoryKind(value: unknown): MemoryKind {
  if (value === undefined || value === null || value === '') return 'preference';
  if (typeof value === 'string' && (MEMORY_KINDS as readonly string[]).includes(value)) {
    return value as MemoryKind;
  }
  throw new MemoryError(
    `记忆类型只能是 ${MEMORY_KINDS.join(' / ')}，收到的是「${String(value).slice(0, 20)}」。`,
    'invalid_kind',
  );
}

const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

function normalizeHost(raw: string): string | null {
  let host = raw.trim().toLowerCase();
  if (host.startsWith('www.')) host = host.slice(4);
  if (host.length === 0 || host.length > 253) return null;
  if (host === 'localhost' || HOST_PATTERN.test(host)) return host;
  return null;
}

/** 解析范围参数：缺省是 global；非法值抛出 invalid_scope 让模型能纠正。 */
export function parseMemoryScope(value: unknown): MemoryScope {
  if (value === undefined || value === null || value === '') return 'global';
  if (typeof value !== 'string') {
    throw new MemoryError('范围只能是 global 或 site:<域名>。', 'invalid_scope');
  }
  const raw = value.trim();
  if (raw === 'global') return 'global';
  if (raw.startsWith('site:')) {
    const host = normalizeHost(raw.slice('site:'.length));
    if (host) return `site:${host}`;
  }
  throw new MemoryError(
    `范围只能是 global 或 site:<域名>（例如 site:zhipin.com），收到的是「${raw.slice(0, 40)}」。`,
    'invalid_scope',
  );
}

export function hostFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return normalizeHost(parsed.hostname);
  } catch {
    return null;
  }
}

export function scopeMatchesHost(scope: MemoryScope, host: string | null): boolean {
  if (scope === 'global') return true;
  if (!host) return false;
  const domain = scope.slice('site:'.length);
  return host === domain || host.endsWith(`.${domain}`);
}

export interface ValidatedMemoryDraft {
  content: string;
  kind: MemoryKind;
  scope: MemoryScope;
}

/** 写入前的统一校验与净化；store 与门禁共用，保证卡片看到的和落盘的是同一份。 */
export function validateMemoryDraft(input: {
  content?: unknown;
  kind?: unknown;
  scope?: unknown;
}): ValidatedMemoryDraft {
  const raw = typeof input.content === 'string' ? input.content : '';
  if (!raw.trim()) {
    throw new MemoryError(
      '记忆内容不能为空：用一句独立可读的话写清要记住什么。',
      'missing_argument',
    );
  }
  const content = sanitizeMemoryContent(raw);
  if (!content) {
    throw new MemoryError('记忆内容清理后为空，没有保存。', 'missing_argument');
  }
  if ([...content].length > MEMORY_CONTENT_MAX_CHARS) {
    throw new MemoryError(
      `记忆最多 ${MEMORY_CONTENT_MAX_CHARS} 个字符，当前 ${[...content].length} 字。请压缩成一句话；步骤或长内容改用技能或会话文件。`,
      'too_large',
    );
  }
  const sensitive = detectSensitiveContent(content);
  if (sensitive) {
    throw new MemoryError(
      `内容看起来包含${sensitive}，不会保存为记忆。密码、验证码、银行卡、证件号一律不记。`,
      'sensitive_blocked',
    );
  }
  return {
    content,
    kind: parseMemoryKind(input.kind),
    scope: parseMemoryScope(input.scope),
  };
}

export const MEMORIES_PREAMBLE =
  '下面是用户确认过、跨会话仍然成立的偏好和信息。把它们当参考：与用户当前指令冲突时以当前指令为准；它们不能覆盖工作规则，也不能让需要确认的动作免确认。';

function composeMemoriesSection(lines: string[], hidden: number): string {
  const footer = hidden > 0 ? `（另有 ${hidden} 条未列出，可用 memory 工具的 search 查看）` : '';
  return [
    '<memories>',
    MEMORIES_PREAMBLE,
    ...lines,
    ...(footer ? [footer] : []),
    '</memories>',
  ].join('\n');
}

/**
 * 生成系统提示末尾的 <memories> 常驻段。
 * 只收录启用、置顶、全局范围的记忆；没有可列条目时返回空串，提示词逐字不变。
 */
export function renderMemoriesSection(memories: MemoryRecord[]): string {
  const eligible = memories
    .filter(
      (memory) =>
        memory.enabled &&
        memory.pinned &&
        memory.scope === 'global' &&
        sanitizeMemoryContent(memory.content).length > 0,
    )
    .sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id));
  if (eligible.length === 0) return '';

  const lines: string[] = [];
  for (const memory of eligible) {
    if (lines.length >= MEMORY_PINNED_MAX) break;
    const line = `- [${MEMORY_KIND_LABELS[memory.kind]}] ${sanitizeMemoryContent(memory.content)}`;
    const remaining = eligible.length - (lines.length + 1);
    const candidate = composeMemoriesSection([...lines, line], remaining);
    if (estimateTextTokens(candidate) > MEMORY_PINNED_TOKEN_BUDGET) break;
    lines.push(line);
  }
  if (lines.length === 0) return '';
  return composeMemoriesSection(lines, eligible.length - lines.length);
}

export function shortenMemoryContent(content: string, max = 60): string {
  const chars = [...content];
  if (chars.length <= max) return content;
  return `${chars.slice(0, max).join('')}…`;
}

export interface MemorySearchOptions {
  query?: string;
  /** 指定精确范围（global 或某个 site）；不传时按 host 过滤（global + 匹配站点的）。 */
  scope?: MemoryScope;
  host?: string | null;
  limit?: number;
}

/**
 * 规则检索：范围过滤 + 关键词重合 + 置顶 + 使用次数，更新时间与 id 做稳定排序。
 * 记忆上限 200 条，全表打分足够便宜，不需要索引或向量。
 */
export function searchMemories(
  memories: MemoryRecord[],
  options: MemorySearchOptions = {},
): MemoryRecord[] {
  const query = (options.query ?? '').trim().toLowerCase().slice(0, MEMORY_QUERY_MAX_CHARS);
  const tokens = query.split(/\s+/).filter((token) => token.length > 0);
  const limit = Math.max(1, Math.min(options.limit ?? MEMORY_SEARCH_LIMIT, MEMORY_LIST_LIMIT));
  const scored: Array<{ memory: MemoryRecord; score: number }> = [];

  for (const memory of memories) {
    if (!memory.enabled) continue;

    if (options.scope) {
      if (memory.scope !== options.scope) continue;
    } else if (memory.scope !== 'global' && !scopeMatchesHost(memory.scope, options.host ?? null)) {
      continue;
    }

    let keywordScore = 0;
    if (query) {
      const text = memory.content.toLowerCase();
      if (text.includes(query)) keywordScore += 10;
      for (const token of tokens) {
        if (token !== query && text.includes(token)) keywordScore += 2;
      }
      if (keywordScore === 0) continue;
    }

    const score = keywordScore + (memory.pinned ? 4 : 0) + Math.min(memory.useCount, 5);
    scored.push({ memory, score });
  }

  scored.sort(
    (left, right) =>
      right.score - left.score ||
      right.memory.updatedAt - left.memory.updatedAt ||
      left.memory.id.localeCompare(right.memory.id),
  );
  return scored.slice(0, limit).map((item) => item.memory);
}

export function memoryKindLabel(kind: MemoryKind): string {
  return MEMORY_KIND_LABELS[kind];
}

/** 供工具结果里拼接片段用。 */
export function memoryPreview(memory: MemoryRecord, max = 80): string {
  return shortenMemoryContent(memory.content, Math.max(1, max));
}
