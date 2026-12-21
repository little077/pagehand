import { FileText, Image as ImageIcon, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { isDeliverableFile, type VfsFileInfo } from '@/lib/vfs/types';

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

function dirOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

interface FileListProps {
  entries: VfsEntry[];
  /** 一屏里都是同一个来源时，重复标会话没有意义。 */
  showSource: boolean;
  onOpen: (entry: VfsEntry) => void;
  /** 只在交付物（files/）上提供改名与删除；工作材料不给入口。 */
  onRename?: (entry: VfsEntry, nextPath: string) => void;
  onDelete?: (entry: VfsEntry) => void;
  empty: string;
}

/**
 * 文件列表：行内打开，hover 出「⋯」菜单（重命名 / 删除），右键同一菜单。
 * 重命名只改本层文件名，目录靠拖拽/工具去搬，避免在这里拼路径。
 */
export function FileList({
  entries,
  showSource,
  onOpen,
  onRename,
  onDelete,
  empty,
}: FileListProps) {
  const [menu, setMenu] = useState<{ entry: VfsEntry; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<{ key: string; entry: VfsEntry; value: string } | null>(
    null,
  );
  /** 改名输入不合法时的提示；留在输入框里，不要默默把用户敲的字丢掉。 */
  const [renameError, setRenameError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  useEffect(() => {
    if (renaming) inputRef.current?.select();
  }, [renaming]);

  function submitRename() {
    if (!renaming) return;
    const name = renaming.value.trim();
    if (!name) {
      setRenameError('文件名不能为空。');
      return;
    }
    if (name.includes('/')) {
      setRenameError('只改文件名，不要带斜杠；换目录请让模型移动。');
      return;
    }
    const nextPath = [dirOf(renaming.entry.file.path), name].filter(Boolean).join('/');
    setRenaming(null);
    setRenameError('');
    if (nextPath !== renaming.entry.file.path) onRename?.(renaming.entry, nextPath);
  }

  if (entries.length === 0) {
    return <p className="px-2 py-3 text-[10px] leading-relaxed text-ink-faint">{empty}</p>;
  }

  return (
    <>
      <ul className="space-y-0.5">
        {entries.map((entry) => {
          const key = `${entry.sessionId}\u0000${entry.file.path}`;
          const Icon = entry.file.mime.startsWith('image/') ? ImageIcon : FileText;
          // 只有交付物给改名/删除入口：cache/ 是模型的工作材料，用户改坏了工具会读不到。
          const editable =
            isDeliverableFile(entry.file) && (onRename !== undefined || onDelete !== undefined);

          if (renaming?.key === key) {
            return (
              <li key={key} className="rounded-lg bg-ink/[0.04] px-2 py-1.5">
                <input
                  ref={inputRef}
                  value={renaming.value}
                  aria-label="新的文件名"
                  className="w-full rounded-[6px] border border-brand/40 bg-surface px-1.5 py-1 text-[11px] text-ink outline-none"
                  onChange={(event) => {
                    setRenameError('');
                    setRenaming({ key, entry, value: event.target.value });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') submitRename();
                    if (event.key === 'Escape') {
                      setRenaming(null);
                      setRenameError('');
                    }
                  }}
                  onBlur={() => {
                    // 输入不合法时保留编辑态，让用户看到提示后继续改。
                    if (!renameError) setRenaming(null);
                  }}
                />
                <p
                  className={
                    renameError ? 'mt-1 text-[9px] text-danger' : 'mt-1 text-[9px] text-ink-faint'
                  }
                >
                  {renameError || '回车保存，Esc 取消；只改名字，不换目录。'}
                </p>
              </li>
            );
          }

          return (
            <li
              key={key}
              className="group relative rounded-lg hover:bg-ink/[0.04]"
              onContextMenu={(event) => {
                if (!editable) return;
                event.preventDefault();
                setMenu({ entry, x: event.clientX, y: event.clientY });
              }}
            >
              <div className="flex items-center">
                <Button
                  variant="ghost"
                  className="h-auto min-w-0 flex-1 justify-start gap-2 rounded-lg px-2 py-1.5 text-left font-normal hover:bg-transparent"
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
                {editable ? (
                  <button
                    type="button"
                    aria-label="更多操作"
                    className="mr-1 hidden size-6 flex-none items-center justify-center rounded-md text-ink-faint hover:bg-ink/[0.06] hover:text-ink group-hover:flex"
                    onClick={(event) => {
                      event.stopPropagation();
                      const rect = event.currentTarget.getBoundingClientRect();
                      setMenu({ entry, x: rect.left, y: rect.bottom + 4 });
                    }}
                  >
                    <MoreHorizontal size={13} />
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>

      {menu ? (
        <div
          className="fixed z-50 min-w-[120px] overflow-hidden rounded-[8px] border border-line bg-surface py-1 shadow-[0_14px_30px_rgb(var(--ph-shadow-rgb)_/_18%)]"
          style={{ left: menu.x, top: menu.y }}
          role="menu"
        >
          {onRename ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] text-ink hover:bg-ink/[0.05]"
              onClick={() => {
                setRenaming({
                  key: `${menu.entry.sessionId}\u0000${menu.entry.file.path}`,
                  entry: menu.entry,
                  value: nameOf(menu.entry.file.path),
                });
                setMenu(null);
              }}
            >
              <Pencil size={12} /> 重命名
            </button>
          ) : null}
          {onDelete ? (
            <button
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] text-danger hover:bg-danger/[0.06]"
              onClick={() => {
                onDelete(menu.entry);
                setMenu(null);
              }}
            >
              <Trash2 size={12} /> 删除
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
