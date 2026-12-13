import { useCallback, useMemo, useRef } from 'react';
import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { ChatItem } from '@/lib/ipc/protocol';
import { cn } from '@/lib/utils';
import { resolveFileRef } from '@/lib/vfs/link';
import { parseVfsUri } from '@/lib/vfs/paths';
import { remarkFileLinks } from '../lib/file-links';
import { FileLink } from './FileLink';
import { MessageActions } from './MessageActions';

type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>;

/** 允许 vfs 句柄通过 URL 白名单；其余仍走 defaultUrlTransform，javascript: 之类照旧被清空。 */
const SAFE_HREF = /^(?:https?:|mailto:|tel:|vfs:|vfs-deleted:)/i;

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

const DELETED_PREFIX = 'vfs-deleted:';

interface AssistantBubbleProps {
  item: AssistantItem;
  /** 当前会话的文件清单；正文里提到的路径要能认成文件，加在参数里而不是靠正则猜。 */
  files?: readonly { path: string; previousPaths?: string[] }[];
  /** 已删除的路径：正文里提到时渲染成灰字，而不是点不开的链接。 */
  deleted?: readonly string[];
  /** 有值才出现「在此分叉」：保留到这条回答为止，复制成一个新会话。 */
  onFork?: () => void;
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

export function AssistantBubble({ item, files, deleted, onFork, sessionId }: AssistantBubbleProps) {
  const empty = item.text.trim().length === 0;
  const bodyRef = useRef<HTMLDivElement>(null);

  // 普通复制取渲染后的正文：markdown 里的 `**` `#` 不应该跟着粘出去。
  const getPlainText = useCallback(() => {
    // biome-ignore lint/performance/useDomNodeTextContent: 复制要保留段落换行，textContent 会把相邻块粘成一行。
    const rendered = bodyRef.current?.innerText;
    return rendered?.trim() ? rendered : item.text;
  }, [item.text]);

  // 链接节点走白名单解析：`[名](vfs://…)`、外部链接各自处理；正文和反引号里的路径由 remarkPlugins 先换成链接。
  const linkOf = useCallback(
    (raw: string): { sessionId: string; path: string } | null => {
      const uri = parseVfsUri(raw);
      if (uri) return uri;
      if (!sessionId) return null;
      const match = resolveFileRef(raw, files ?? [], deleted ?? []);
      return match && !match.deleted ? { sessionId, path: match.path } : null;
    },
    [deleted, files, sessionId],
  );

  // 正文里写成普通文本、加粗或表格的路径，在 AST 层统一换成链接，不用模型配合。
  const remarkPlugins = useMemo(
    () => [
      remarkGfm,
      remarkFileLinks({
        files: files ?? [],
        sessionId: sessionId ?? null,
        deleted: deleted ?? [],
      }),
    ],
    [deleted, files, sessionId],
  );

  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        if (href?.startsWith(DELETED_PREFIX)) {
          return (
            <span
              className="cursor-not-allowed text-ink-faint line-through decoration-ink-faint/50"
              title="文件已删除"
            >
              {children}
            </span>
          );
        }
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
    }),
    [linkOf],
  );

  return (
    <div
      className={cn(
        'ph-rise group/msg min-w-0',
        item.status === 'error' && 'rounded-[10px] bg-danger/[0.04] px-3 py-2.5',
      )}
    >
      {empty && item.status === 'streaming' ? (
        <TypingDots />
      ) : (
        <div className="ph-markdown" ref={bodyRef}>
          <ReactMarkdown
            remarkPlugins={remarkPlugins}
            components={components}
            urlTransform={transformUrl}
          >
            {item.text}
          </ReactMarkdown>
          {item.status === 'streaming' && <span className="ph-caret" />}
        </div>
      )}
      {item.error && <p className="mt-2 text-[10px] leading-relaxed text-danger">{item.error}</p>}
      {!empty && (
        <MessageActions
          align="start"
          getPlainText={getPlainText}
          markdown={item.text}
          onFork={item.status === 'done' ? onFork : undefined}
          forkLabel="在此分叉"
          forkDesc="保留到这条回答为止，开一个带同样文件的新会话"
        />
      )}
    </div>
  );
}
