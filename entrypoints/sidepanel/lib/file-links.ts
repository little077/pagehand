import type { Root } from 'mdast';
import { resolveFileRef } from '@/lib/vfs/link';

interface FileRef {
  path: string;
  previousPaths?: string[];
}

interface FileLinksOptions {
  files: readonly FileRef[];
  sessionId: string | null;
  /** 删过且没再写回来的路径：渲染成灰字「已删除」，不再是链接。 */
  deleted?: readonly string[];
}

/** 路径两侧的分隔符：空白和中英文标点。句点留给扩展名，不当分隔符。 */
const TOKEN = /[^\s，。；：、！？“”‘’（）()【】[\]{}<>《》〈〉|,;:!?"']+/g;

/** 这些节点里的文字不是回答正文：链接文字、代码块、原始 HTML、图片。 */
const OPAQUE = new Set([
  'code',
  'html',
  'link',
  'linkReference',
  'image',
  'imageReference',
  'definition',
]);

/** 只描述遍历需要的字段，避免把 mdast 各节点的联合类型搬进递归。 */
interface MarkdownNode {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
}

/** 把一段正文按分隔符切开，命中的部分换成 vfs 链接；整段没有命中就返回 null。 */
function toNodes(value: string, options: FileLinksOptions): MarkdownNode[] | null {
  if (!options.sessionId) return null;
  const nodes: MarkdownNode[] = [];
  let cursor = 0;
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(value); match; match = TOKEN.exec(value)) {
    const ref = resolveFileRef(match[0], options.files, options.deleted ?? []);
    if (!ref) continue;
    if (match.index > cursor) {
      nodes.push({ type: 'text', value: value.slice(cursor, match.index) });
    }
    nodes.push(linkNode(match[0], ref, options.sessionId));
    cursor = match.index + match[0].length;
  }
  if (nodes.length === 0) return null;
  if (cursor < value.length) nodes.push({ type: 'text', value: value.slice(cursor) });
  return nodes;
}

function linkNode(
  label: string,
  ref: { path: string; deleted: boolean },
  sessionId: string,
): MarkdownNode {
  // 删掉的文件也留一条「链接」，交给 a 组件渲染成灰字，比凭空消失更容易理解。
  const url = ref.deleted ? `vfs-deleted://${ref.path}` : `vfs://${sessionId}/${ref.path}`;
  return {
    type: 'link',
    url,
    children: [{ type: 'text', value: label }],
  };
}

function rewrite(parent: MarkdownNode, options: FileLinksOptions): void {
  const children = parent.children;
  if (!children) return;
  const next: MarkdownNode[] = [];
  for (const node of children) {
    if (node.type === 'text' && node.value) {
      next.push(...(toNodes(node.value, options) ?? [node]));
      continue;
    }
    // 行内代码整段就是一个路径时才换；代码块（code）保持原样，不碰用户的代码。
    if (node.type === 'inlineCode' && node.value && options.sessionId) {
      const ref = resolveFileRef(node.value, options.files, options.deleted ?? []);
      next.push(ref ? linkNode(node.value, ref, options.sessionId) : node);
      continue;
    }
    if (!OPAQUE.has(node.type)) rewrite(node, options);
    next.push(node);
  }
  parent.children = next;
}

/**
 * 把回答正文里提到的会话文件换成 `vfs://` 链接，交给 AssistantBubble 的 a 组件渲染成文件页跳转。
 *
 * 只做白名单匹配：文字必须正好是一个已存在文件的路径（或会话内唯一的文件名）。所以模型写成
 * `**files/x.md**`、`结果存到 files/x.md。`、表格单元格、反引号里的路径都能点，普通单词不受影响。
 * 带空格的路径切不开，只能靠反引号或 markdown 链接。
 */
export function remarkFileLinks(options: FileLinksOptions) {
  return () => (tree: Root) => {
    // 全删光的会话里 files 是空的，但正文里的旧引用还要能标成「已删除」。
    if (options.files.length === 0 && (options.deleted?.length ?? 0) === 0) return;
    rewrite(tree, options);
  };
}
