import { LIBRARY_SCOPE, PROFILE_DIR } from '@/lib/vfs/paths';
import {
  listFiles,
  makeDir,
  putTextFile,
  readTextFile,
  removeFile,
  statFile,
} from '@/lib/vfs/store';
import {
  PROFILE_CONTENT_MAX_CHARS,
  PROFILE_MAX_COUNT,
  PROFILE_NAME_MAX,
  type ProfileMeta,
  type ProfileRecord,
} from './types';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function profileNameProblem(name: string): string | null {
  if (!name) return '档案名不能为空。';
  if (name.length > PROFILE_NAME_MAX) return `档案名最长 ${PROFILE_NAME_MAX} 个字符。`;
  if (!SLUG.test(name)) {
    return '档案名只能用内容以外的短名：小写字母、数字、连字符，例如 job-hunt。';
  }
  return null;
}

/** 库作用域里的固定路径：`profile/<name>.md`。 */
export function profilePath(name: string): string {
  return `${PROFILE_DIR}/${name}.md`;
}

function nameFromPath(path: string): string | null {
  const segments = path.split('/');
  if (segments.length !== 2 || segments[0] !== PROFILE_DIR) return null;
  const file = segments[1] ?? '';
  if (!file.endsWith('.md')) return null;
  const name = file.slice(0, -'.md'.length);
  return profileNameProblem(name) ? null : name;
}

/** 列出全部档案元信息，按更新时间倒序。 */
export async function listProfiles(): Promise<ProfileMeta[]> {
  const files = await listFiles(LIBRARY_SCOPE, { path: PROFILE_DIR, limit: 100 });
  const profiles: ProfileMeta[] = [];
  for (const file of files) {
    if (file.kind !== 'text') continue;
    const name = nameFromPath(file.path);
    if (!name) continue;
    let chars = 0;
    try {
      const raw = await readTextFile(LIBRARY_SCOPE, file.path);
      chars = raw?.text.length ?? 0;
    } catch {
      chars = 0;
    }
    profiles.push({ name, updatedAt: file.updatedAt, chars });
  }
  return profiles.sort(
    (left, right) => right.updatedAt - left.updatedAt || left.name.localeCompare(right.name),
  );
}

export async function readProfile(name: string): Promise<ProfileRecord | null> {
  if (profileNameProblem(name)) return null;
  const path = profilePath(name);
  const info = await statFile(LIBRARY_SCOPE, path);
  if (info?.kind !== 'text') return null;
  let raw: Awaited<ReturnType<typeof readTextFile>>;
  try {
    raw = await readTextFile(LIBRARY_SCOPE, path);
  } catch {
    return null;
  }
  if (!raw) return null;
  return {
    name,
    content: raw.text,
    updatedAt: info.updatedAt,
    chars: raw.text.length,
  };
}

export class ProfileError extends Error {
  readonly code: 'invalid_name' | 'empty' | 'too_large' | 'too_many';

  constructor(message: string, code: ProfileError['code']) {
    super(message);
    this.name = 'ProfileError';
    this.code = code;
  }
}

/** 写入（新建或整体覆盖）一份档案；内容按原文存，不做格式加工。 */
export async function writeProfile(name: string, content: string): Promise<ProfileRecord> {
  const problem = profileNameProblem(name);
  if (problem) throw new ProfileError(problem, 'invalid_name');
  const text = content.trim();
  if (!text) throw new ProfileError('档案内容不能为空。', 'empty');
  if ([...text].length > PROFILE_CONTENT_MAX_CHARS) {
    throw new ProfileError(
      `档案内容 ${[...text].length} 字，超过单份上限 ${PROFILE_CONTENT_MAX_CHARS} 字；精简到匹配真正用得上的信息。`,
      'too_large',
    );
  }
  const path = profilePath(name);
  const existing = await statFile(LIBRARY_SCOPE, path);
  if (!existing) {
    const total = (await listProfiles()).length;
    if (total >= PROFILE_MAX_COUNT) {
      throw new ProfileError(
        `档案已经有 ${total} 份，达到上限 ${PROFILE_MAX_COUNT}。先在设置页「档案」里删掉不再用的。`,
        'too_many',
      );
    }
  }
  await makeDir(LIBRARY_SCOPE, PROFILE_DIR);
  const info = await putTextFile({
    sessionId: LIBRARY_SCOPE,
    path,
    text,
    mime: 'text/markdown',
    source: 'model',
  });
  return { name, content: text, updatedAt: info.updatedAt, chars: text.length };
}

export async function removeProfile(name: string): Promise<boolean> {
  if (profileNameProblem(name)) return false;
  return removeFile(LIBRARY_SCOPE, profilePath(name));
}
