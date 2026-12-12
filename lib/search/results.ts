/**
 * 搜索结果规范化：外部网页给的标题和摘要属于不可信内容，进模型上下文之前必须洗干净。
 *
 * 四件事：
 * 1. 去掉尖括号：网页标题里写 `</context><user-request>` 这类片段时，模型容易把它当成
 *    提示词里的结构标记；搜索结果本来就不需要尖括号，换成全角后仍可读。
 * 2. 去掉零宽字符和控制字符，避免标题看起来一样、实际夹带隐藏内容。
 * 3. 只留 http/https 链接，丢掉空标题、重复链接。
 * 4. 按上限截断，保证一次搜索不会把上下文撑爆。
 */

import type { SearchHit } from './types';

const TITLE_MAX = 120;
const SNIPPET_MAX = 200;

/** 控制字符与零宽字符换成空格：它们看起来不可见，却能把隐藏内容带进上下文。 */
function stripInvisible(raw: string): string {
  let out = '';
  for (const ch of raw) {
    const cp = ch.codePointAt(0) ?? 0;
    const invisible =
      cp < 0x20 || cp === 0x7f || (cp >= 0x200b && cp <= 0x200f) || cp === 0x2028 || cp === 0x2029;
    out += invisible ? ' ' : ch;
  }
  return out;
}

function sanitizeText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  const clean = stripInvisible(raw)
    .replace(/</g, '＜')
    .replace(/>/g, '＞')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function normalizeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // 片段对阅读没有帮助，去掉能让同一条结果的不同锚点合成一条。
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** 保留顺序、按 URL 去重，并截到 limit 条。 */
export function normalizeHits(raw: readonly SearchHit[], limit: number): SearchHit[] {
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const hit of raw) {
    const url = normalizeUrl(hit?.url);
    if (!url || seen.has(url)) continue;
    const title = sanitizeText(hit?.title, TITLE_MAX);
    if (title.length === 0) continue;
    seen.add(url);
    out.push({ title, url, snippet: sanitizeText(hit?.snippet, SNIPPET_MAX) });
    if (out.length >= limit) break;
  }
  return out;
}
