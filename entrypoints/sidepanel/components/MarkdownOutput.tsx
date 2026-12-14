import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils';

interface MarkdownOutputProps {
  text: string;
  className?: string;
}

/**
 * 流程阶段产出的 Markdown 渲染：复用正文的 .ph-markdown 排版（标题、列表、表格、代码），
 * 再叠一层紧凑字号，避免在 380px 的确认卡片里被大标题和宽表格占满。
 */
export function MarkdownOutput({ text, className }: MarkdownOutputProps) {
  return (
    <div className={cn('ph-markdown ph-markdown-compact', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
