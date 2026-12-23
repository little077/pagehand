import { getFlowDef, listFlowDefs } from '@/lib/flow/defs';
import { LIBRARY_SCOPE, SKILLS_DIR } from '@/lib/vfs/paths';
import {
  listFiles,
  makeDir,
  putTextFile,
  readTextFile,
  removeFile,
  statFile,
} from '@/lib/vfs/store';
import {
  draftProblem,
  parseSkillFile,
  renderSkillFile,
  type SkillDraft,
  skillNameProblem,
} from './parse';
import {
  SKILL_BODY_MAX_CHARS,
  SKILL_FILE,
  SKILL_FILE_MAX_CHARS,
  SKILL_MAX_COUNT,
  type SkillDocument,
  SkillError,
} from './types';

type SkillLibraryListener = () => void;

let revision = 0;
const listeners = new Set<SkillLibraryListener>();

/**
 * 库的修订号：每次成功写入 +1。系统提示的技能索引按它判断缓存是否过期——
 * 失效由写入口自己发布，调用方不必记得手动标脏。
 */
export function skillsRevision(): number {
  return revision;
}

/** 订阅库变更（写入 / 启停 / 删除）。返回取消订阅函数。 */
export function onSkillLibraryChanged(listener: SkillLibraryListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publishChange(): void {
  revision += 1;
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      // 订阅方（如往已断开的 Port 推送）失败不能反过来让写库失败。
      console.error('[pagehand] skill library listener failed', error);
    }
  }
}

/** 恢复等批量写入后主动发布库变更，让提示词缓存与界面重新拉取。 */
export function notifySkillLibraryChanged(): void {
  publishChange();
}

/** 库作用域里的固定路径：`skills/<name>/SKILL.md`。 */
export function skillPath(name: string): string {
  return `${SKILLS_DIR}/${name}/${SKILL_FILE}`;
}

function isSkillFile(path: string): boolean {
  const segments = path.split('/');
  return segments.length === 3 && segments[0] === SKILLS_DIR && segments[2] === SKILL_FILE;
}

/**
 * 列出全部技能（不含正文）。解析失败的技能不进列表——它们同样不会进索引，
 * 静默跳过比把半份内容当技能更安全；排查靠 `parse_failed` 的写入校验和技能页。
 */
export async function listSkills(): Promise<SkillDocument[]> {
  const files = await listFiles(LIBRARY_SCOPE, { path: SKILLS_DIR, limit: 200 });
  const skills: SkillDocument[] = [];
  for (const file of files) {
    if (file.kind !== 'text' || !isSkillFile(file.path)) continue;
    const name = file.path.split('/')[1] ?? '';
    const document = await readSkill(name);
    if (document) skills.push(document);
  }
  return skills;
}

export async function readSkill(name: string): Promise<SkillDocument | null> {
  if (skillNameProblem(name)) return null;
  const path = skillPath(name);
  const info = await statFile(LIBRARY_SCOPE, path);
  if (info?.kind !== 'text') return null;

  let raw: Awaited<ReturnType<typeof readTextFile>>;
  try {
    raw = await readTextFile(LIBRARY_SCOPE, path);
  } catch {
    return null;
  }
  if (!raw) return null;

  const parsed = parseSkillFile(raw.text, name);
  if (!parsed.ok) return null;

  return {
    ...parsed.skill,
    path,
    updatedAt: info.updatedAt,
  };
}

export interface WriteSkillResult {
  path: string;
  created: boolean;
  chars: number;
}

/**
 * 写一份技能：字段校验 → 容量校验 → 生成 frontmatter → 落库。
 * 覆盖已有技能也走这里（调用方负责先让用户确认）。
 */
export async function writeSkill(draft: SkillDraft): Promise<WriteSkillResult> {
  const nameProblem = skillNameProblem(draft.name);
  if (nameProblem) throw new SkillError(nameProblem, 'invalid_name');

  const problem = draftProblem(draft);
  if (problem) throw new SkillError(problem, 'parse_failed');

  if (draft.body.length > SKILL_BODY_MAX_CHARS) {
    throw new SkillError(
      `正文 ${draft.body.length} 字，超过单份技能上限 ${SKILL_BODY_MAX_CHARS} 字。把细节拆到 references/，正文只留步骤。`,
      'too_large',
    );
  }

  const path = skillPath(draft.name);
  const existing = await statFile(LIBRARY_SCOPE, path);

  if (!existing) {
    const total = (await listSkills()).length;
    if (total >= SKILL_MAX_COUNT) {
      throw new SkillError(
        `技能已经 ${total} 个，达到上限 ${SKILL_MAX_COUNT}。先在技能页删掉不再用的，再存新的。`,
        'too_large',
      );
    }
  }

  // 覆盖时沿用原来的来源、创建会话与启用状态：改一次内容不该改写这条技能的出身，
  // 也不该把用户停用的技能悄悄打开。绑定流程同理：调用方没传 flow 时保留原绑定。
  const previous = existing ? await readSkill(draft.name) : null;
  const flow = draft.flow === undefined ? previous?.flow : draft.flow.trim() || undefined;
  if (flow && !getFlowDef(flow)) {
    const available = listFlowDefs()
      .map((def) => def.id)
      .join('、');
    throw new SkillError(`没有流程「${flow}」。可绑定的流程：${available}。`, 'invalid_flow');
  }
  const text = renderSkillFile({
    ...draft,
    flow,
    origin: previous?.origin ?? draft.origin,
    session: previous?.session ?? draft.session,
    enabled: draft.enabled ?? previous?.enabled ?? true,
  });
  if (text.length > SKILL_FILE_MAX_CHARS) {
    throw new SkillError(
      `生成的技能文件 ${text.length} 字，超过上限 ${SKILL_FILE_MAX_CHARS} 字。把细节拆到 references/。`,
      'too_large',
    );
  }

  await makeDir(LIBRARY_SCOPE, `${SKILLS_DIR}/${draft.name}`);
  await putTextFile({
    sessionId: LIBRARY_SCOPE,
    path,
    text,
    mime: 'text/markdown',
    source: draft.origin === 'model' ? 'model' : 'tool',
  });
  publishChange();

  return { path, created: !existing, chars: text.length };
}

/** 停用/启用：重写一份同样的内容，只改 `enabled`。 */
export async function setSkillEnabled(name: string, enabled: boolean): Promise<SkillDocument> {
  const document = await readSkill(name);
  if (!document) throw new SkillError(`没有技能「${name}」。`, 'not_found');

  const text = renderSkillFile({ ...document, enabled });
  await putTextFile({
    sessionId: LIBRARY_SCOPE,
    path: document.path,
    text,
    mime: 'text/markdown',
    source: document.origin === 'model' ? 'model' : 'tool',
  });
  publishChange();

  return { ...document, enabled, updatedAt: Date.now() };
}

/** 删除技能：先删 SKILL.md，再顺手收掉空目录（有 references/ 时目录会留着）。 */
export async function removeSkill(name: string): Promise<boolean> {
  if (skillNameProblem(name)) return false;
  const removed = await removeFile(LIBRARY_SCOPE, skillPath(name));
  if (!removed) return false;
  try {
    await removeFile(LIBRARY_SCOPE, `${SKILLS_DIR}/${name}`);
  } catch {
    // 目录里还有 references/ 之类的文件，留着比强删安全。
  }
  publishChange();
  return true;
}
