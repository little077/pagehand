import {
  SKILL_DESCRIPTION_MAX,
  SKILL_NAME_MAX,
  SKILL_TITLE_MAX,
  type SkillDocument,
  type SkillOrigin,
} from './types';

/** 写一份技能需要的字段；frontmatter 由这里生成，不让模型手写 YAML。 */
export interface SkillDraft {
  name: string;
  title?: string;
  description: string;
  body: string;
  flow?: string;
  origin: SkillOrigin;
  session: string;
  enabled?: boolean;
}

export type ParseSkillResult =
  | { ok: true; skill: Omit<SkillDocument, 'path' | 'updatedAt'> }
  | { ok: false; reason: string; line?: number };

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BLOCK_SCALAR = /^[|>][-+]?$/;
const KEY_VALUE = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/;

export function isValidSkillName(name: string): boolean {
  return name.length > 0 && name.length <= SKILL_NAME_MAX && SLUG.test(name);
}

export function skillNameProblem(name: string): string | null {
  if (!name) return '技能名不能为空。';
  if (name.length > SKILL_NAME_MAX) return `技能名最长 ${SKILL_NAME_MAX} 个字符。`;
  if (!SLUG.test(name)) {
    return `技能名只能用中文以外的短名：小写字母、数字、连字符，例如 video-comments；中文标题放 title。`;
  }
  return null;
}

/** 描述会被拼进系统提示，去掉可能伪造结构的尖括号与控制字符。 */
export function sanitizeInline(text: string): string {
  let out = '';
  for (const char of text) {
    if (char === '<' || char === '>') continue;
    const code = char.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f ? ' ' : char;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** 按码点截断，避免把 emoji 或代理对切成半个字符。 */
export function truncateChars(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max).join('')}…`;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

interface Frontmatter {
  top: Map<string, string>;
  blocks: Map<string, Map<string, string>>;
  body: string;
}

type ParseFrontmatterResult =
  | { ok: true; frontmatter: Frontmatter }
  | { ok: false; reason: string; line?: number };

/**
 * 只支持规范里真实会用到的子集：`key: value`、块标量（`|` / `>`）、一层嵌套。
 * 数组、锚点、多级嵌套一律报错并指出行号——半解析成功比明确失败更难排查。
 */
export function parseFrontmatter(raw: string): ParseFrontmatterResult {
  const lines = raw.split(/\r?\n/);
  let start = 0;
  while (start < lines.length && (lines[start] ?? '').trim() === '') start += 1;
  if (lines[start]?.trim() !== '---') {
    return { ok: false, reason: '文件开头缺少 frontmatter（第一行应当是 ---）。' };
  }

  let end = start + 1;
  while (end < lines.length && (lines[end] ?? '').trim() !== '---') end += 1;
  if (end >= lines.length) {
    return { ok: false, reason: 'frontmatter 没有结束标记（应当有一行 ---）。' };
  }

  const top = new Map<string, string>();
  const blocks = new Map<string, Map<string, string>>();
  const body = lines
    .slice(end + 1)
    .join('\n')
    .replace(/^\n+/, '')
    .trimEnd();

  let current: string | null = null;
  for (let index = start + 1; index < end; index += 1) {
    const rawLine = lines[index] ?? '';
    const line = rawLine.trimEnd();
    const lineNo = index + 1;
    if (!line.trim() || line.trimStart().startsWith('#')) continue;

    const indent = line.length - line.trimStart().length;
    const isNested = indent > 0;

    if (isNested) {
      if (!current) {
        return { ok: false, reason: '这一行有缩进，但上面没有可归属的字段。', line: lineNo };
      }
      if (line.trimStart().startsWith('- ')) {
        return { ok: false, reason: '不支持数组写法；把多值写成一行用「；」分隔。', line: lineNo };
      }
      const match = KEY_VALUE.exec(line.trim());
      if (!match) {
        return { ok: false, reason: `这一行不是 key: value 形式：${line.trim()}`, line: lineNo };
      }
      const block = blocks.get(current) ?? new Map<string, string>();
      const key = match[1] ?? '';
      const rest = match[2] ?? '';
      if (BLOCK_SCALAR.test(rest.trim())) {
        return { ok: false, reason: `嵌套字段 ${key} 不支持块文本，改成单行。`, line: lineNo };
      }
      block.set(key, unquote(rest));
      blocks.set(current, block);
      continue;
    }

    if (line.startsWith('- ')) {
      return { ok: false, reason: '不支持数组写法；把多值写成一行用「；」分隔。', line: lineNo };
    }
    if (line.trimStart().startsWith('&') || line.includes(': &') || line.includes(': *')) {
      return { ok: false, reason: '不支持 YAML 锚点与引用，展开成普通文本。', line: lineNo };
    }

    const match = KEY_VALUE.exec(line);
    if (!match) {
      return { ok: false, reason: `这一行不是 key: value 形式：${line.trim()}`, line: lineNo };
    }
    const key = match[1] ?? '';
    const value = (match[2] ?? '').trim();
    current = key;

    if (BLOCK_SCALAR.test(value)) {
      const folded = value.startsWith('>');
      const collected: string[] = [];
      let cursor = index + 1;
      while (cursor < end) {
        const nextRaw = lines[cursor] ?? '';
        if (nextRaw.trim() && nextRaw.length - nextRaw.trimStart().length === 0) break;
        collected.push(nextRaw.trim());
        cursor += 1;
      }
      index = cursor - 1;
      top.set(key, collected.join(folded ? ' ' : '\n').trim());
      continue;
    }

    if (value === '') {
      blocks.set(key, blocks.get(key) ?? new Map<string, string>());
      continue;
    }
    top.set(key, unquote(value));
  }

  return { ok: true, frontmatter: { top, blocks, body } };
}

function parseOrigin(value: string | undefined): SkillOrigin {
  return value === 'user' || value === 'model' || value === 'import' ? value : 'import';
}

function parseEnabled(value: string | undefined): boolean {
  return value !== 'false';
}

/**
 * 解析一份 SKILL.md。`expectedName` 传目录名时，会校验 frontmatter 里的 name 与之一致
 * ——不一致会导致「文件在 a 目录、索引里叫 b」，是最难查的一类错。
 */
export function parseSkillFile(raw: string, expectedName?: string): ParseSkillResult {
  const parsed = parseFrontmatter(raw);
  if (!parsed.ok) return parsed;
  const { top, blocks, body } = parsed.frontmatter;

  const name = (top.get('name') ?? '').trim();
  const problem = skillNameProblem(name);
  if (problem) return { ok: false, reason: problem };
  if (expectedName && name !== expectedName) {
    return {
      ok: false,
      reason: `frontmatter 里的 name（${name}）与目录名（${expectedName}）不一致。`,
    };
  }

  const description = (top.get('description') ?? '').trim();
  if (!description) return { ok: false, reason: '缺少 description：它是唯一的匹配依据。' };
  if (description.length > 1024) {
    return { ok: false, reason: 'description 超过 1024 个字符。' };
  }

  if (!body.trim()) return { ok: false, reason: '正文为空：至少写清步骤。' };

  const pagehand = blocks.get('pagehand') ?? new Map<string, string>();
  const title = (pagehand.get('title') ?? top.get('title') ?? '').trim() || name;
  const flow = (pagehand.get('flow') ?? '').trim();

  return {
    ok: true,
    skill: {
      name,
      title: truncateChars(title, SKILL_TITLE_MAX),
      description,
      body,
      ...(flow ? { flow } : {}),
      origin: parseOrigin(pagehand.get('origin')),
      session: (pagehand.get('session') ?? '').trim(),
      enabled: parseEnabled(pagehand.get('enabled')),
    },
  };
}

/** 生成一份 SKILL.md。description 用折叠块标量，避免 `:`、`#`、引号在单行里出问题。 */
export function renderSkillFile(draft: SkillDraft): string {
  const description = draft.description.replace(/\s+/g, ' ').trim();
  const title = sanitizeInline(draft.title?.trim() || draft.name);
  const indented = description
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');

  return [
    '---',
    `name: ${draft.name}`,
    'description: >-',
    indented,
    'pagehand:',
    `  title: ${JSON.stringify(truncateChars(title, SKILL_TITLE_MAX))}`,
    ...(draft.flow ? [`  flow: ${JSON.stringify(draft.flow)}`] : []),
    `  origin: ${draft.origin}`,
    `  session: ${JSON.stringify(draft.session)}`,
    `  enabled: ${draft.enabled ?? true}`,
    '---',
    '',
    draft.body.trim(),
    '',
  ].join('\n');
}

/** 索引里的一行；描述只留前 80 字，完整内容在正文里。 */
export function renderIndexLine(
  skill: { title: string; name: string; description: string; path: string; flow?: string },
  descriptionMax = 80,
): string {
  const title = truncateChars(sanitizeInline(skill.title) || skill.name, SKILL_TITLE_MAX);
  const description = truncateChars(sanitizeInline(skill.description), descriptionMax);
  const marker = skill.flow ? '［流程技能］' : '';
  return `- ${title}（${skill.path}）：${description}${marker}`;
}

/** 写入口的字段校验；返回 null 表示通过。 */
export function draftProblem(draft: SkillDraft): string | null {
  const nameProblem = skillNameProblem(draft.name);
  if (nameProblem) return nameProblem;

  const description = draft.description.replace(/\s+/g, ' ').trim();
  if (!description) return 'description 不能为空：写清「做什么」和「什么时候用」。';
  if (description.length > SKILL_DESCRIPTION_MAX) {
    return `description 最长 ${SKILL_DESCRIPTION_MAX} 个字符，现在 ${description.length}。把细节写进正文。`;
  }
  if (!draft.body.trim()) return '正文不能为空：写清适用场景与步骤。';
  // 只有模型写的才要求记会话来源；用户在界面上手写的没有会话上下文。
  if (draft.origin === 'model' && !draft.session) {
    return '缺少会话来源，无法追溯这条技能是哪个会话写的。';
  }
  return null;
}
