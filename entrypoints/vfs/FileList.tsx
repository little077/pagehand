import { FileText, Image as ImageIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { VfsFileInfo } from '@/lib/vfs/types';

/** 文件页里的一条：文件本身 + 它来自哪个会话。 */
export interface VfsEntry {
  sessionId: string;
  title: string;
  file: VfsFileInfo;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function FileList({
  entries,
  showSource,
  onOpen,
  empty,
}: {
  entries: VfsEntry[];
  /** 一屏里都是同一个来源时，重复标会话没有意义。 */
  showSource: boolean;
  onOpen: (entry: VfsEntry) => void;
  empty: string;
}) {
  if (entries.length === 0) {
    return <p className="px-2 py-3 text-[10px] leading-relaxed text-ink-faint">{empty}</p>;
  }

  return (
    <ul className="space-y-0.5">
      {entries.map((entry) => {
        const Icon = entry.file.mime.startsWith('image/') ? ImageIcon : FileText;
        return (
          <li
            key={`${entry.sessionId}\u0000${entry.file.path}`}
            className="rounded-lg hover:bg-ink/[0.04]"
          >
            <Button
              variant="ghost"
              className="h-auto w-full justify-start gap-2 rounded-lg px-2 py-1.5 text-left font-normal hover:bg-transparent"
              onClick={() => onOpen(entry)}
            >
              <Icon size={13} className="flex-shrink-0 text-ink-faint" strokeWidth={1.7} />
              <span className="min-w-0 flex-1">
                <span
                  className="block truncate text-[11px] font-medium text-ink"
                  title={entry.file.path}
                >
                  {entry.file.path}
                </span>
                <span className="mt-0.5 flex items-baseline gap-1 text-[9px] text-ink-faint">
                  <span className="flex-shrink-0">{formatSize(entry.file.bytes)}</span>
                  {showSource && (
                    <>
                      <span className="flex-shrink-0">·</span>
                      <span className="min-w-0 truncate" title={entry.title}>
                        {entry.title}
                      </span>
                    </>
                  )}
                </span>
              </span>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
