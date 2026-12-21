import {
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Image,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { type ExportFormat, exportFormats } from '@/lib/export/plan';
import type { VfsFileView, VfsSessionView } from '@/lib/ipc/protocol';
import { formatRelativeTime } from '@/lib/sessions/record';
import { isTextualMime } from '@/lib/vfs/paths';
import { isDeliverableFile } from '@/lib/vfs/types';

const EXPORT_ACTIONS: Record<ExportFormat, { label: string; hint: string }> = {
  xlsx: { label: 'Excel', hint: '把文件里的表格导出为 Excel' },
  html: { label: 'HTML', hint: '导出为单文件网页，样式已内联' },
  pdf: { label: 'PDF', hint: '打开打印预览，在打印里另存为 PDF' },
};

export interface VfsPreview {
  key: string;
  path: string;
  text: string;
  truncated: boolean;
  loading?: boolean;
  error?: string;
}

interface FilesSheetProps {
  open: boolean;
  currentId: string | null;
  files: VfsFileView[];
  others: VfsSessionView[] | null;
  loading: boolean;
  othersLoading: boolean;
  preview: VfsPreview | null;
  onClose: () => void;
  onLoadOthers: () => void;
  onPreview: (sessionId: string, path: string) => void;
  onOpen: (sessionId: string, path: string) => void;
  onDownload: (sessionId: string, path: string) => void;
  onExport: (sessionId: string, path: string, format: ExportFormat) => void;
  onDelete: (sessionId: string, path: string) => void;
  onClearWork: (sessionId: string) => void;
  onOpenAll: () => void;
}

export function fileKey(sessionId: string, path: string): string {
  return `${sessionId}\u0000${path}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function FileIcon({ mime }: { mime: string }) {
  const Icon = mime.startsWith('image/') ? Image : FileText;
  return <Icon size={13} className="flex-shrink-0 text-ink-soft" strokeWidth={1.7} />;
}

interface RowProps {
  sessionId: string;
  file: VfsFileView;
  now: number;
  preview: VfsPreview | null;
  confirming: boolean;
  onPreview: (sessionId: string, path: string) => void;
  onOpen: (sessionId: string, path: string) => void;
  onDownload: (sessionId: string, path: string) => void;
  onExport: (sessionId: string, path: string, format: ExportFormat) => void;
  onDelete: (sessionId: string, path: string) => void;
  onAskDelete: (key: string | null) => void;
}

function FileRow({
  sessionId,
  file,
  now,
  preview,
  confirming,
  onPreview,
  onOpen,
  onDownload,
  onExport,
  onDelete,
  onAskDelete,
}: RowProps) {
  const key = fileKey(sessionId, file.path);
  const active = preview?.key === key;
  const formats = exportFormats(file.path, isTextualMime(file.mime) ? 'text' : 'binary');

  return (
    <li className="ph-rise rounded-[11px] border border-line bg-app px-2.5 py-2">
      <div className="flex items-start gap-2">
        <FileIcon mime={file.mime} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold text-ink" title={file.path}>
            {file.path}
          </p>
          <p className="mt-0.5 block text-[12px] text-ink-faint">
            {formatSize(file.bytes)} · {formatRelativeTime(file.updatedAt, now)}
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={active ? '收起预览' : '预览文件'}
            onClick={() => onPreview(sessionId, file.path)}
          >
            <Eye size={12} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="在文件页打开"
            onClick={() => onOpen(sessionId, file.path)}
          >
            <ExternalLink size={12} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="下载文件"
            onClick={() => onDownload(sessionId, file.path)}
          >
            <Download size={12} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="删除文件"
            className="hover:bg-danger/10 hover:text-danger"
            onClick={() => onAskDelete(confirming ? null : key)}
          >
            <Trash2 size={12} />
          </Button>
        </div>
      </div>

      {active && preview && (
        <div className="mt-2 border-t border-line/70 pt-2">
          {preview.error ? (
            <p className="text-[13px] text-danger">{preview.error}</p>
          ) : preview.loading ? (
            <p className="text-[13px] text-ink-faint">正在读取…</p>
          ) : (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface p-2 text-[12px] leading-relaxed text-ink-soft">
              {preview.text}
            </pre>
          )}
          {preview.truncated && !preview.error && !preview.loading && (
            <p className="mt-1 text-[12px] leading-relaxed text-ink-faint">
              预览只显示开头 2000 字；完整内容点上方「在文件页打开」看全文，或下载 / 导出。
            </p>
          )}
        </div>
      )}

      {active && preview && formats.length > 0 && !preview.error && !preview.loading && (
        <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-line/70 pt-2">
          <span className="mr-auto text-[12px] text-ink-faint">导出用整份文件</span>
          {formats.map((format) => (
            <Button
              key={format}
              variant="outline"
              size="sm"
              className="h-6 rounded-md px-2 text-[12px]"
              aria-label={EXPORT_ACTIONS[format].hint}
              onClick={() => onExport(sessionId, file.path, format)}
            >
              {EXPORT_ACTIONS[format].label}
            </Button>
          ))}
        </div>
      )}

      {confirming && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
          <span className="text-[13px] text-danger">删除后无法恢复</span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="destructive"
              size="sm"
              className="h-7 rounded-md px-2 text-[13px]"
              onClick={() => {
                onAskDelete(null);
                onDelete(sessionId, file.path);
              }}
            >
              确认删除
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[13px]"
              onClick={() => onAskDelete(null)}
            >
              取消
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

export function FilesSheet({
  open,
  currentId,
  files,
  others,
  loading,
  othersLoading,
  preview,
  onClose,
  onLoadOthers,
  onPreview,
  onOpen,
  onDownload,
  onExport,
  onDelete,
  onClearWork,
  onOpenAll,
}: FilesSheetProps) {
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [othersOpen, setOthersOpen] = useState(false);
  const [expandedSession, setExpandedSession] = useState<string | null>(null);
  const [workOpen, setWorkOpen] = useState(false);
  const [clearConfirming, setClearConfirming] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmKey(null);
      setOthersOpen(false);
      setExpandedSession(null);
      setWorkOpen(false);
      setClearConfirming(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const now = Date.now();
  const otherCount = others?.reduce((sum, group) => sum + group.files.length, 0) ?? 0;
  // 成果和抓取原文分两层：用户要的东西在 files/，机器自己用的在 cache/。
  const deliverables = files.filter(isDeliverableFile);
  const workFiles = files.filter((file) => !isDeliverableFile(file));

  function toggleOthers() {
    const next = !othersOpen;
    setOthersOpen(next);
    if (next && others === null) onLoadOthers();
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点击遮罩关闭只是鼠标增强，键盘路径是 Escape 和关闭按钮
    <div
      className="fixed inset-0 z-40 flex flex-col justify-end bg-scrim backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="会话文件"
        className="max-h-[86%] overflow-y-auto rounded-t-[22px] border-t border-line bg-surface px-4 pb-[18px] pt-[9px] shadow-[0_-12px_40px_rgb(var(--ph-shadow-ink-rgb)_/_14%)]"
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-line-strong/70" />

        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="font-serif text-[18px] font-semibold tracking-tight text-ink">文件</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">
              这一轮抓取和写下的产物，存在这台电脑的浏览器里；按会话分开，不会混在一起。
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-faint">
              「成果」是交付给你的东西；抓回来的原文放在「工作文件」里，默认收起。
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="关闭文件列表">
            <X size={16} />
          </Button>
        </div>

        {loading ? (
          <p className="rounded-xl bg-app px-3 py-8 text-center text-[13px] leading-relaxed text-ink-faint">
            正在读取本机文件…
          </p>
        ) : files.length === 0 ? (
          <p className="rounded-xl bg-app px-3 py-8 text-center text-[13px] leading-relaxed text-ink-faint">
            {currentId
              ? '当前会话还没有文件。让它抓取链接或整理内容后，产物会出现在这里。'
              : '新会话还没有落盘；发出第一条任务后再看。'}
          </p>
        ) : (
          <>
            <p className="mb-1.5 px-0.5 text-[12px] font-semibold text-ink-soft">
              成果 · {deliverables.length} 个
            </p>
            {deliverables.length === 0 ? (
              <p className="rounded-xl bg-app px-3 py-4 text-center text-[13px] leading-relaxed text-ink-faint">
                还没有成果。抓回来的原文在下面的「工作文件」里，整理成结论后才会写到这里。
              </p>
            ) : (
              <ul className="space-y-2">
                {deliverables.map((file) => (
                  <FileRow
                    key={file.path}
                    sessionId={currentId ?? ''}
                    file={file}
                    now={now}
                    preview={preview}
                    confirming={confirmKey === fileKey(currentId ?? '', file.path)}
                    onPreview={onPreview}
                    onOpen={onOpen}
                    onDownload={onDownload}
                    onExport={onExport}
                    onDelete={onDelete}
                    onAskDelete={setConfirmKey}
                  />
                ))}
              </ul>
            )}

            {workFiles.length > 0 && (
              <div className="mt-2">
                <Button
                  variant="ghost"
                  onClick={() => setWorkOpen(!workOpen)}
                  className="h-8 w-full justify-start gap-1.5 px-1 text-[13px] text-ink-soft"
                  aria-expanded={workOpen}
                >
                  {workOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  工作文件
                  <span className="text-ink-faint">
                    （{workFiles.length} 个 · 抓取原文和中间产物）
                  </span>
                </Button>

                {workOpen && (
                  <>
                    <ul className="mt-1 space-y-2">
                      {workFiles.map((file) => (
                        <FileRow
                          key={file.path}
                          sessionId={currentId ?? ''}
                          file={file}
                          now={now}
                          preview={preview}
                          confirming={confirmKey === fileKey(currentId ?? '', file.path)}
                          onPreview={onPreview}
                          onOpen={onOpen}
                          onDownload={onDownload}
                          onExport={onExport}
                          onDelete={onDelete}
                          onAskDelete={setConfirmKey}
                        />
                      ))}
                    </ul>

                    {clearConfirming ? (
                      <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
                        <span className="text-[13px] text-danger">只删工作文件，成果不受影响</span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="destructive"
                            size="sm"
                            className="h-7 rounded-md px-2 text-[13px]"
                            onClick={() => {
                              setClearConfirming(false);
                              onClearWork(currentId ?? '');
                            }}
                          >
                            确认清理
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-[13px]"
                            onClick={() => setClearConfirming(false)}
                          >
                            取消
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="mt-2 h-7 w-full rounded-md text-[13px]"
                        onClick={() => setClearConfirming(true)}
                      >
                        清理工作文件
                      </Button>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}

        <div className="mt-3 border-t border-line pt-2">
          <Button
            variant="ghost"
            onClick={toggleOthers}
            className="h-8 w-full justify-start gap-1.5 px-1 text-[13px] text-ink-soft"
            aria-expanded={othersOpen}
          >
            {othersOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            其他会话
            {otherCount > 0 && <span className="text-ink-faint">（{otherCount} 个文件）</span>}
          </Button>

          {othersOpen &&
            (othersLoading ? (
              <p className="px-1 py-3 text-[13px] text-ink-faint">正在读取其他会话…</p>
            ) : others && others.length > 0 ? (
              <ul className="mt-1 space-y-1.5">
                {others.map((group) => {
                  const expanded = expandedSession === group.sessionId;
                  return (
                    <li key={group.sessionId} className="rounded-lg border border-line bg-app">
                      <Button
                        variant="ghost"
                        className="h-8 w-full justify-start gap-1.5 px-2 text-[13px] font-semibold text-ink-soft"
                        aria-expanded={expanded}
                        onClick={() => setExpandedSession(expanded ? null : group.sessionId)}
                      >
                        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        <span className="min-w-0 flex-1 truncate text-left">{group.title}</span>
                        <span className="flex-shrink-0 text-[12px] font-normal text-ink-faint">
                          {group.files.length}
                        </span>
                      </Button>
                      {expanded && (
                        <ul className="space-y-2 px-2 pb-2">
                          {group.files.map((file) => (
                            <FileRow
                              key={file.path}
                              sessionId={group.sessionId}
                              file={file}
                              now={now}
                              preview={preview}
                              confirming={confirmKey === fileKey(group.sessionId, file.path)}
                              onPreview={onPreview}
                              onOpen={onOpen}
                              onDownload={onDownload}
                              onExport={onExport}
                              onDelete={onDelete}
                              onAskDelete={setConfirmKey}
                            />
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-1 py-3 text-[13px] text-ink-faint">没有其他会话留下文件。</p>
            ))}
        </div>

        <Button
          variant="ghost"
          className="mt-2 h-8 w-full justify-start gap-1.5 px-1 text-[13px] text-ink-soft"
          onClick={onOpenAll}
        >
          <ExternalLink size={13} />
          在所有文件中查看
        </Button>

        <p className="mt-2 px-0.5 text-[12px] leading-relaxed text-ink-faint">
          文件只在本机保存；删除会话时会一起删除。单个文件上限 1 MB 文本 / 25 MB 二进制。
        </p>
      </div>
    </div>
  );
}
