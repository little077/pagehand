/** 跨会话档案的元信息（列表用，不含正文）。 */
export interface ProfileMeta {
  name: string;
  updatedAt: number;
  chars: number;
}

/** 跨会话档案本体：一份 Markdown 文本，存放路径在库作用域的 `profile/<name>.md`。 */
export interface ProfileRecord extends ProfileMeta {
  content: string;
}

export const PROFILE_CONTENT_MAX_CHARS = 12_000;
export const PROFILE_MAX_COUNT = 20;
export const PROFILE_NAME_MAX = 64;
