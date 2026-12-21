import {
  Download,
  Files,
  FileText,
  FolderClosed,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { downloadBase64, downloadBytes } from '@/lib/export/download';
import { listSessions } from '@/lib/sessions/store';
import { cn } from '@/lib/utils';
import { VFS_FORMAT_LABELS, VFS_FORMATS, type VfsFormatId, vfsFormatOf } from '@/lib/vfs/group';
import { parseVfsPageHash, vfsPageHash } from '@/lib/vfs/link';
import { basename } from '@/lib/vfs/paths';
import {
  listAllFiles,
  movePath,
  readBinaryFile,
  readTextFile,
  removeFile,
  resolvePathStatus,
} from '@/lib/vfs/store';
import { isDeliverableFile, VfsError, type VfsFileInfo } from '@/lib/vfs/types';
import { FileList, formatSize, type VfsEntry } from './FileList';
import { FileViewer, type VfsPageFile } from './FileViewer';

type GroupMode = 'format' | 'session';

interface VfsGroup {
  sessionId: string;
  title: string;
  files: VfsFileInfo[];
}

interface NavItem {
  id: string;
  label: string;
  count: number;
}

function navIcon(item: NavItem, mode: GroupMode) {
  if (item.id === 'all') return Files;
  if (mode === 'session') return FolderClosed;
  return item.id === 'image' ? ImageIcon : FileText;
}

export function VfsPage() {
  const [target, setTarget] = useState(() => parseVfsPageHash(window.location.hash));
  const [mode, setMode] = useState<GroupMode>(() =>
    parseVfsPageHash(window.location.hash)?.sessionId ? 'session' : 'format',
  );
  const [selected, setSelected] = useState<string>(
    () => parseVfsPageHash(window.location.hash)?.sessionId ?? 'all',
  );
  const [groups, setGroups] = useState<VfsGroup[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [file, setFile] = useState<VfsPageFile | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [error, setError] = useState('');
  /** 改名 / 删除的回执与失败原因，单独一行，不盖掉文件加载错误。 */
  const [notice, setNotice] = useState('');
  const [pendingDelete, setPendingDelete] = useState<VfsEntry | null>(null);
  const listTicket = useRef(0);
  const fileTicket = useRef(0);

  const sessionId = target?.sessionId ?? null;
  const activePath = target?.path ?? null;

  const loadGroups = useCallback(async () => {
    const ticket = listTicket.current + 1;
    listTicket.current = ticket;
    setListLoading(true);
    try {
      const [all, sessions] = await Promise.all([listAllFiles(), listSessions()]);
      if (listTicket.current !== ticket) return;
      const titleById = new Map(sessions.map((item) => [item.id, item.title]));
      setGroups(
        all.map((group) => ({
          sessionId: group.sessionId,
          title: titleById.get(group.sessionId) ?? '已删除的会话',
          files: group.files,
        })),
      );
      setError('');
    } catch (cause) {
      if (listTicket.current !== ticket) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (listTicket.current === ticket) setListLoading(false);
    }
  }, []);

  const loadFile = useCallback(async (id: string, path: string) => {
    const ticket = fileTicket.current + 1;
    fileTicket.current = ticket;
    setFileLoading(true);
    setError('');
    const alive = () => fileTicket.current === ticket;

    try {
      // 旧链接可能是改名前的路径：先解析到当前路径，删掉的直接说明。
      const status = await resolvePathStatus(id, path);
      if (!alive()) return;
      if (status?.deleted) {
        setFile(null);
        setError('这个文件已经删除了。');
        return;
      }
      if (status && status.path !== path) {
        window.location.hash = vfsPageHash(id, status.path);
        return;
      }

      const text = await readTextFile(id, path);
      if (!alive()) return;
      if (!text) {
        setFile(null);
        setError('这个文件已经不在了，可能刚被删除。');
        return;
      }
      setFile({ path, mime: text.info.mime, bytes: text.info.bytes, text: text.text });
    } catch (cause) {
      if (!alive()) return;
      if (!(cause instanceof VfsError) || cause.code !== 'not_text') {
        setFile(null);
        setError(cause instanceof Error ? cause.message : String(cause));
        return;
      }
      try {
        const binary = await readBinaryFile(id, path);
        if (!alive()) return;
        if (!binary) {
          setFile(null);
          setError('这个文件已经不在了，可能刚被删除。');
          return;
        }
        setFile({
          path,
          mime: binary.info.mime,
          bytes: binary.info.bytes,
          base64: binary.data,
        });
      } catch (inner) {
        if (!alive()) return;
        setFile(null);
        setError(inner instanceof Error ? inner.message : String(inner));
      }
    } finally {
      if (alive()) setFileLoading(false);
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => setTarget(parseVfsPageHash(window.location.hash));
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  useEffect(() => {
    if (!sessionId || !activePath) {
      setFile(null);
      return;
    }
    void loadFile(sessionId, activePath);
  }, [sessionId, activePath, loadFile]);

  // 只展示最终产物：抓取回来的缓存是模型自己用的，不该混进预览。
  const deliverableGroups = useMemo(
    () =>
      groups
        .map((group) => ({ ...group, files: group.files.filter(isDeliverableFile) }))
        .filter((group) => group.files.length > 0),
    [groups],
  );

  const entries = useMemo<VfsEntry[]>(
    () =>
      deliverableGroups
        .flatMap((group) =>
          group.files.map((item) => ({
            sessionId: group.sessionId,
            title: group.title,
            file: item,
          })),
        )
        .sort((a, b) => b.file.updatedAt - a.file.updatedAt),
    [deliverableGroups],
  );

  const formatCounts = useMemo(() => {
    const counts = new Map<VfsFormatId, number>();
    for (const entry of entries) {
      const format = vfsFormatOf(entry.file);
      counts.set(format, (counts.get(format) ?? 0) + 1);
    }
    return counts;
  }, [entries]);

  const navItems = useMemo<NavItem[]>(() => {
    const head = { id: 'all', label: '全部', count: entries.length };
    if (mode === 'format') {
      return [
        head,
        ...VFS_FORMATS.filter((format) => (formatCounts.get(format) ?? 0) > 0).map((format) => ({
          id: format as string,
          label: VFS_FORMAT_LABELS[format],
          count: formatCounts.get(format) ?? 0,
        })),
      ];
    }
    return [
      head,
      ...deliverableGroups.map((group) => ({
        id: group.sessionId,
        label: group.title,
        count: group.files.length,
      })),
    ];
  }, [mode, entries.length, formatCounts, deliverableGroups]);

  const blocks = useMemo(() => {
    if (selected !== 'all') {
      const list =
        mode === 'format'
          ? entries.filter((entry) => vfsFormatOf(entry.file) === selected)
          : entries.filter((entry) => entry.sessionId === selected);
      return list.length > 0 ? [{ key: selected, title: null, entries: list }] : [];
    }
    if (mode === 'format') {
      return VFS_FORMATS.map((format) => ({
        key: format as string,
        title: VFS_FORMAT_LABELS[format],
        entries: entries.filter((entry) => vfsFormatOf(entry.file) === format),
      })).filter((block) => block.entries.length > 0);
    }
    return deliverableGroups.map((group) => ({
      key: group.sessionId,
      title: group.title,
      entries: entries.filter((entry) => entry.sessionId === group.sessionId),
    }));
  }, [mode, selected, entries, deliverableGroups]);

  const activeTitle = sessionId
    ? (groups.find((group) => group.sessionId === sessionId)?.title ?? '会话')
    : null;

  const download = useCallback(() => {
    if (!file) return;
    const name = basename(file.path);
    if (file.text !== undefined) {
      downloadBytes(name, file.mime, new TextEncoder().encode(file.text));
      return;
    }
    if (file.base64) downloadBase64(name, file.mime, file.base64);
  }, [file]);

  function openFile(entry: VfsEntry) {
    window.location.hash = vfsPageHash(entry.sessionId, entry.file.path);
  }

  /** 文件页是独立扩展页面：改完让侧边栏重新拉一次清单，回答里的链接也跟着更新。 */
  function notifyChanged(id: string) {
    void browser.runtime.sendMessage({ type: 'vfs_mutated', sessionId: id });
  }

  async function renameEntry(entry: VfsEntry, nextPath: string) {
    setNotice('');
    try {
      await movePath(entry.sessionId, entry.file.path, nextPath);
      await loadGroups();
      notifyChanged(entry.sessionId);
      setNotice(`已重命名为 ${nextPath}`);
      if (sessionId === entry.sessionId && activePath === entry.file.path) {
        window.location.hash = vfsPageHash(entry.sessionId, nextPath);
      }
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function askDelete(entry: VfsEntry) {
    setNotice('');
    setPendingDelete(entry);
  }

  async function confirmDelete() {
    const entry = pendingDelete;
    if (!entry) return;
    setPendingDelete(null);
    try {
      await removeFile(entry.sessionId, entry.file.path);
      await loadGroups();
      notifyChanged(entry.sessionId);
      setNotice(`已删除 ${entry.file.path}`);
      if (sessionId === entry.sessionId && activePath === entry.file.path) {
        window.location.hash = vfsPageHash(entry.sessionId);
      }
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : String(cause));
    }
  }

  function selectGroup(id: string) {
    if (window.location.hash !== '#/') {
      window.history.replaceState(null, '', vfsPageHash(null));
      setTarget(parseVfsPageHash('#/'));
    }
    setSelected(id);
  }

  function switchMode(next: GroupMode) {
    setMode(next);
    setSelected('all');
  }

  if (!target) {
    return (
      <div className="grid h-full place-items-center bg-app px-6 text-center text-ink">
        <div className="max-w-[320px]">
          <p className="text-[13px] font-semibold">这个地址不是文件页</p>
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-ink-soft">
            从侧边栏「文件」或设置里的「文件」进入。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-app text-ink">
      <header className="flex flex-shrink-0 items-center gap-2.5 border-b border-line bg-surface px-4 py-2.5">
        <span className="grid size-6 flex-shrink-0 place-items-center rounded-md bg-brand text-[11px] font-bold text-surface">
          P
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-semibold">文件</p>
          <p className="mt-0.5 text-[9.5px] text-ink-faint">
            {entries.length} 个产物 · 只存在这台电脑
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-[10.5px] text-ink-soft"
          onClick={() => {
            void loadGroups();
            if (sessionId && activePath) void loadFile(sessionId, activePath);
          }}
        >
          <RefreshCw size={12} />
          刷新
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <aside className="flex w-[220px] flex-shrink-0 flex-col border-r border-line bg-surface max-md:max-h-[38%] max-md:w-full max-md:border-b max-md:border-r-0">
          <fieldset className="flex-shrink-0 border-b border-line px-2 py-2">
            <legend className="sr-only">分组方式</legend>
            <div className="flex rounded-lg border border-line p-0.5">
              <Button
                variant="ghost"
                aria-pressed={mode === 'format'}
                onClick={() => switchMode('format')}
                className={cn(
                  'h-6 flex-1 rounded-md text-[9.5px] font-normal',
                  mode === 'format'
                    ? 'bg-brand/[0.08] font-semibold text-brand-strong'
                    : 'text-ink-soft',
                )}
              >
                按类型
              </Button>
              <Button
                variant="ghost"
                aria-pressed={mode === 'session'}
                onClick={() => switchMode('session')}
                className={cn(
                  'h-6 flex-1 rounded-md text-[9.5px] font-normal',
                  mode === 'session'
                    ? 'bg-brand/[0.08] font-semibold text-brand-strong'
                    : 'text-ink-soft',
                )}
              >
                按会话
              </Button>
            </div>
          </fieldset>

          <nav className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5" aria-label="分组">
            <ul className="space-y-0.5">
              {navItems.map((item) => {
                const Icon = navIcon(item, mode);
                const active = selected === item.id;
                return (
                  <li key={item.id}>
                    <Button
                      variant="ghost"
                      aria-current={active ? 'true' : undefined}
                      title={item.label}
                      onClick={() => selectGroup(item.id)}
                      className={cn(
                        'h-7 w-full justify-start gap-2 rounded-md px-2 text-[10.5px] font-normal',
                        active
                          ? 'bg-ink/[0.06] font-semibold text-ink'
                          : 'text-ink-soft hover:bg-ink/[0.04]',
                      )}
                    >
                      <Icon
                        size={12}
                        className={cn('flex-shrink-0', active ? 'text-ink' : 'text-ink-faint')}
                        strokeWidth={1.7}
                      />
                      <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                      <span className="flex-shrink-0 text-[9px] tabular-nums text-ink-faint">
                        {item.count}
                      </span>
                    </Button>
                  </li>
                );
              })}
            </ul>
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {activePath && (
            <div className="flex flex-shrink-0 items-center gap-1.5 border-b border-line bg-surface px-4 py-2 text-[10px] text-ink-faint">
              <Button
                variant="link"
                className="h-auto flex-shrink-0 p-0 text-[10px] font-normal"
                onClick={() => selectGroup('all')}
              >
                文件
              </Button>
              <span className="flex-shrink-0">/</span>
              <Button
                variant="link"
                className="h-auto min-w-0 flex-shrink p-0 text-[10px] font-normal"
                title={activeTitle ?? undefined}
                onClick={() => {
                  setMode('session');
                  selectGroup(sessionId ?? 'all');
                }}
              >
                <span className="truncate">{activeTitle}</span>
              </Button>
              <span className="flex-shrink-0">/</span>
              <span className="min-w-0 flex-1 truncate text-ink-soft">{basename(activePath)}</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 flex-shrink-0 gap-1.5 px-2.5 text-[10.5px]"
                onClick={download}
                disabled={!file}
              >
                <Download size={12} />
                下载
              </Button>
            </div>
          )}

          <main className="min-h-0 flex-1 overflow-y-auto">
            {activePath ? (
              fileLoading ? (
                <p className="flex items-center gap-2 px-6 py-6 text-[10.5px] text-ink-faint">
                  <Loader2 size={12} className="animate-spin" />
                  正在读取文件…
                </p>
              ) : !file ? (
                <div className="mx-auto max-w-[860px] px-6 py-6">
                  <p className="rounded-xl border border-line bg-surface px-4 py-6 text-[10.5px] leading-relaxed text-ink-faint">
                    {error || '这个文件不在了。'}
                  </p>
                </div>
              ) : (
                <div className="mx-auto max-w-[860px] px-6 py-5">
                  <p className="mb-2 font-mono text-[10px] text-ink-faint">
                    {file.mime} · {formatSize(file.bytes)}
                  </p>
                  <FileViewer file={file} />
                </div>
              )
            ) : listLoading ? (
              <p className="flex items-center gap-2 px-6 py-6 text-[10.5px] text-ink-faint">
                <Loader2 size={12} className="animate-spin" />
                正在读取本机文件…
              </p>
            ) : error ? (
              <div className="mx-auto max-w-[860px] px-6 py-6">
                <p className="rounded-xl border border-line bg-surface px-4 py-5 text-[11px] leading-relaxed text-danger">
                  {error}
                </p>
              </div>
            ) : blocks.length === 0 ? (
              <div className="mx-auto max-w-[860px] px-6 py-6">
                <p className="rounded-xl border border-dashed border-line bg-surface px-4 py-10 text-center text-[10.5px] leading-relaxed text-ink-faint">
                  {entries.length === 0
                    ? '还没有最终产物。抓取过程中的缓存不会显示在这里。'
                    : '这个分组下还没有文件。'}
                </p>
              </div>
            ) : (
              <div className="mx-auto max-w-[860px] px-6 py-4">
                {blocks.map((block) => (
                  <section key={block.key} className="mb-5 last:mb-0">
                    {block.title && (
                      <div className="mb-1.5 flex items-baseline gap-1.5 px-1">
                        <span className="min-w-0 truncate text-[10.5px] font-semibold text-ink">
                          {block.title}
                        </span>
                        <span className="flex-shrink-0 text-[9px] tabular-nums text-ink-faint">
                          {block.entries.length}
                        </span>
                      </div>
                    )}
                    <div className="rounded-xl border border-line bg-surface px-2 py-2">
                      <FileList
                        entries={block.entries}
                        showSource={mode === 'format'}
                        onOpen={openFile}
                        onRename={renameEntry}
                        onDelete={askDelete}
                        empty="这个分组下还没有文件。"
                      />
                    </div>
                  </section>
                ))}
                <p className="mt-5 px-1 text-[9px] leading-relaxed text-ink-faint">
                  文件只存在这台电脑的浏览器里，不上传；删除会话时会一起删除它的文件。
                </p>
              </div>
            )}
          </main>
        </div>
      </div>

      {notice ? (
        <p className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-[10.5px] text-ink shadow-[0_10px_24px_rgb(var(--ph-shadow-rgb)_/_16%)]">
          {notice}
        </p>
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={`要删除「${pendingDelete ? basename(pendingDelete.file.path) : ''}」吗？`}
        description="删除后不能恢复；回答里提到它时会显示成「已删除」，不会再是链接。"
        confirmLabel="删除"
        destructive
        onConfirm={() => void confirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
