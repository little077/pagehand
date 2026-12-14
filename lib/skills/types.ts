/** 技能从哪来；只用于展示和事后追溯，不参与权限判断。 */
export type SkillOrigin = 'user' | 'model' | 'import';

/** 列表与索引用的元数据；不含正文。 */
export interface SkillMeta {
  /** 目录名，同时是唯一键；小写字母/数字/连字符。 */
  name: string;
  /** 中文显示名，索引和列表里用它；缺省时回落到 name。 */
  title: string;
  description: string;
  /** 绑定的强制流程 id（目前只有 delivery）；绑定的技能必须用 flow 工具逐阶段执行。 */
  flow?: string;
  origin: SkillOrigin;
  /** 创建它的会话；`import` 或手写时为空串。 */
  session: string;
  enabled: boolean;
  updatedAt: number;
  /** 库作用域内的路径，形如 `skills/<name>/SKILL.md`。 */
  path: string;
}

export interface SkillDocument extends SkillMeta {
  body: string;
}

export type SkillErrorCode =
  | 'not_found'
  | 'invalid_name'
  | 'invalid_flow'
  | 'exists'
  | 'too_large'
  | 'parse_failed'
  | 'io';

export class SkillError extends Error {
  readonly code: SkillErrorCode;

  constructor(message: string, code: SkillErrorCode) {
    super(message);
    this.name = 'SkillError';
    this.code = code;
  }
}

export const SKILL_FILE = 'SKILL.md';

/** 正文上限：超了要求拆到 references/，不要让一份技能变成一篇长文。 */
export const SKILL_BODY_MAX_CHARS = 20_000;
/** 整个技能的 SKILL.md 上限（含 frontmatter）。 */
export const SKILL_FILE_MAX_CHARS = 22_000;
/** 技能总数上限：超过就没人看索引了，而且固定上下文成本会失控。 */
export const SKILL_MAX_COUNT = 50;
export const SKILL_NAME_MAX = 64;
export const SKILL_TITLE_MAX = 32;
/**
 * 我们的描述上限比公开规范的 1024 更严：索引里只截前 80 字，
 * 写到 1024 字对匹配没有帮助，反而挤占人写下一份技能的耐心。
 */
export const SKILL_DESCRIPTION_MAX = 500;
