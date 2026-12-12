import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Markdown → 静态 HTML。复用侧边栏里同一个渲染器，导出的观感和聊天里一致，
 * 也不必为导出再维护第二套 Markdown 解析。
 * react-markdown 默认不执行原始 HTML（会被转义）、并过滤 javascript: 这类地址，
 * 所以这里不需要额外挂一层清洗。
 */
export function markdownToHtml(markdown: string): string {
  return renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, markdown),
  );
}
