import { estimateTextTokens } from '@/lib/context/tokens';
import { renderIndexLine } from './parse';
import { listSkills } from './store';
import type { SkillMeta } from './types';

/** 索引里最多列 30 条：再多就不是「按需加载」，而是把技能正文搬进系统提示。 */
export const MAX_INDEX_SKILLS = 30;
/** 索引的 token 预算。用项目自己的 CJK 感知估算，不按字符数除 4。 */
export const MAX_INDEX_TOKENS = 1500;
const MAX_DESCRIPTION_IN_INDEX = 80;

const PREAMBLE =
  '下面是用户或你自己在以前的会话里沉淀的做法说明。先判断当前任务是否匹配；匹配就用 skill 的 read 拿正文再动手，不要只凭这一行描述就开始做。不匹配就不要读。';

/**
 * 生成系统提示末尾的 `<skills>` 段。没有启用的技能时返回空串——此时提示词与加技能之前完全一样。
 * 超预算时按更新时间从旧到新丢，末尾说明还有多少个没列出，避免模型以为技能只有这些。
 */
export function renderSkillSection(skills: SkillMeta[]): string {
  const enabled = skills
    .filter((skill) => skill.enabled)
    .sort((left, right) => right.updatedAt - left.updatedAt);
  if (enabled.length === 0) return '';

  const lines: string[] = [];
  for (const skill of enabled) {
    if (lines.length >= MAX_INDEX_SKILLS) break;
    const line = renderIndexLine(skill, MAX_DESCRIPTION_IN_INDEX);
    const candidate = `<skills>\n${PREAMBLE}\n${[...lines, line].join('\n')}\n</skills>`;
    if (estimateTextTokens(candidate) > MAX_INDEX_TOKENS) break;
    lines.push(line);
  }
  if (lines.length === 0) return '';

  const hidden = enabled.length - lines.length;
  const footer = hidden > 0 ? `（另有 ${hidden} 个技能未列出，可用 skill 的 list 查看）` : '';
  return ['<skills>', PREAMBLE, ...lines, ...(footer ? [footer] : []), '</skills>'].join('\n');
}

let section = '';
let loaded = false;
let stale = true;

/**
 * 每个 Service Worker 生命周期只读一次库；写入后由 `invalidateSkillCatalog` 标脏。
 * 读失败不抛给调用方——技能读不出来不应该让整轮对话起不来，沿用上一份索引即可。
 */
export async function ensureSkillCatalog(): Promise<string> {
  if (loaded && !stale) return section;
  try {
    section = renderSkillSection(await listSkills());
  } catch (error) {
    console.error('[pagehand] failed to load skill catalog', error);
  }
  loaded = true;
  stale = false;
  return section;
}

export function currentSkillSection(): string {
  return section;
}

export function invalidateSkillCatalog(): void {
  stale = true;
}

/** 索引是否落后于库内容；会话据此决定要不要重建 Agent 换系统提示。 */
export function skillCatalogStale(): boolean {
  return stale;
}

export function resetSkillCatalog(): void {
  section = '';
  loaded = false;
  stale = true;
}
