import { useCallback, useMemo } from 'react';
import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ChatItem } from '@/lib/ipc/protocol';
import { cn } from '@/lib/utils';
import { resolveFileToken } from '@/lib/vfs/link';
import { parseVfsUri } from '@/lib/vfs/paths';
import { FileLink } from './FileLink';

type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>;

/** 允许 vfs 句柄通过 URL 白名单；其余仍走 defaultUrlTransform，javascript: 之类照旧被清空。 */
const SAFE_HREF = /^(?:https?:|mailto:|tel:|vfs:)/i;

function transformUrl(url: string, key: string): string {
  if (key === 'href' && SAFE_HREF.test(url.trim())) return url;
  return defaultUrlTransform(url);
}

/** markdown 渲染器可能把中文路径转成百分号编码，解析前先还原。 */
function decodeHref(href: string): string {
  if (!href.startsWith('vfs:')) return href;
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

interface AssistantBubbleProps {
  item: AssistantItem;
  /** 当前会话的文件清单；正文里提到的路径要能认成文件，加在参数里而不是靠正则猜。 */
  files?: readonly { path: string }[];
  sessionId?: string | null;
}

export function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-0.5" role="status" aria-label="正在生成">
      <span className="size-1.5 animate-bounce rounded-full bg-ink-faint [animation-delay:-0.24s]" />
      <span className="size-1.5 animate-bounce rounded-full bg-ink-faint [animation-delay:-0.12s]" />
      <span className="size-1.5 animate-bounce rounded-full bg-ink-faint" />
    </span>
  );
}

export function AssistantBubble({ item, files, sessionId }: AssistantBubbleProps) {
  const empty = item.text.trim().length === 0;

  // 模型写不写链接都行：正文里的 `files/x.md` 只要对得上会话里真实存在的文件，就渲染成链接。
  const linkOf = useCallback(
    (raw: string): { sessionId: string; path: string } | null => {
      const uri = parseVfsUri(raw);
      if (uri) return uri;
      if (!sessionId) return null;
      const path = resolveFileToken(raw, files ?? []);
      return path ? { sessionId, path } : null;
    },
    [files, sessionId],
  );

  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        const target = href ? linkOf(decodeHref(href)) : null;
        if (target) {
          return (
            <FileLink sessionId={target.sessionId} path={target.path}>
              {children}
            </FileLink>
          );
        }
        return (
          <a href={href} target="_blank" rel="noreferrer">
            {children}
          </a>
        );
      },
      code: ({ className, children }) => {
        const text = typeof children === 'string' ? children : null;
        if (!className && text) {
          const target = linkOf(text);
          if (target) return <FileLink sessionId={target.sessionId} path={target.path} />;
        }
        return <code className={className}>{children}</code>;
      },
    }),
    [linkOf],
  );

  return (
    <div
      className={cn(
        'ph-rise min-w-0',
        item.status === 'error' && 'rounded-[10px] bg-danger/[0.04] px-3 py-2.5',
      )}
    >
      {empty && item.status === 'streaming' ? (
        <TypingDots />
      ) : (
        <div className="ph-markdown">
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={components}
            urlTransform={transformUrl}
          >
            {item.text}
          </ReactMarkdown>
          {item.status === 'streaming' && <span className="ph-caret" />}
        </div>
      )}
      {item.error && <p className="mt-2 text-[10px] leading-relaxed text-danger">{item.error}</p>}
    </div>
  );
}
