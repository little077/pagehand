import type { JSONContent } from '@tiptap/core';

/**
 * 纯文本草稿转编辑器文档：空行留成空段落，其余每行一段。
 *
 * 直接把字符串交给 setContent 会按 HTML 解析，换行和尖括号都会被吃掉，
 * 所以场景卡填进来的多段提示词必须先转成文档结构。
 */
export function draftToDoc(text: string): JSONContent {
  return {
    type: 'doc',
    content: text
      .split('\n')
      .map((line) =>
        line.trim()
          ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
          : { type: 'paragraph' },
      ),
  };
}
