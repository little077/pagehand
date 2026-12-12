import { Download } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

/** 文件页要渲染的一份内容；文本和二进制只会有其中一种。 */
export interface VfsPageFile {
  path: string;
  mime: string;
  bytes: number;
  text?: string;
  base64?: string;
}

/** 超过这个长度只渲染开头；完整内容仍可下载，避免一屏 DOM 卡住。 */
const TEXT_RENDER_LIMIT = 120_000;
/** 大图转 data URL 会占内存，超过就只给下载。 */
const IMAGE_INLINE_LIMIT = 8 * 1024 * 1024;

function isMarkdown(file: VfsPageFile): boolean {
  return file.mime === 'text/markdown' || file.path.toLowerCase().endsWith('.md');
}

export function FileViewer({ file }: { file: VfsPageFile }) {
  if (file.mime.startsWith('image/') && file.base64) {
    if (file.bytes > IMAGE_INLINE_LIMIT) {
      return (
        <p className="rounded-xl border border-line bg-surface px-4 py-6 text-[11px] leading-relaxed text-ink-soft">
          这张图有 {Math.round(file.bytes / 1024 / 1024)} MB，页面里不展开；用上面的「下载」看原图。
        </p>
      );
    }
    return (
      <img
        src={`data:${file.mime};base64,${file.base64}`}
        alt={file.path}
        className="max-w-full rounded-xl border border-line bg-surface object-contain"
      />
    );
  }

  if (typeof file.text === 'string') {
    const truncated = file.text.length > TEXT_RENDER_LIMIT;
    const text = truncated ? file.text.slice(0, TEXT_RENDER_LIMIT) : file.text;

    return (
      <div>
        {isMarkdown(file) ? (
          <div className="ph-markdown text-[13px] leading-[1.8]">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
          </div>
        ) : (
          <pre className="overflow-auto whitespace-pre-wrap break-words rounded-xl border border-line bg-surface px-4 py-3.5 font-mono text-[11.5px] leading-relaxed text-ink">
            {text}
          </pre>
        )}
        {truncated && (
          <p className="mt-2 flex items-center gap-1.5 text-[10px] text-ink-faint">
            <Download size={11} />
            只显示前 {Math.round(TEXT_RENDER_LIMIT / 10_000)} 万字，完整内容请下载。
          </p>
        )}
      </div>
    );
  }

  return (
    <p className="rounded-xl border border-line bg-surface px-4 py-6 text-[11px] leading-relaxed text-ink-soft">
      这是二进制文件（{file.mime}），页面里不展开；需要的话用上面的「下载」保存。
    </p>
  );
}
