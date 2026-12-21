import { ChevronDown, FileText, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { FileInput } from '@/components/ui/file-input';
import type { FileAttachment } from '@/lib/ipc/protocol';
import { cn } from '@/lib/utils';
import { readFileBase64 } from '../lib/file-drafts';
import type { InteractionCardProps } from './InteractionCard';

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ALL_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp'];

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function formatLabel(ext: string): string {
  if (ext === 'docx') return 'Word（.docx）';
  if (ext === 'md') return 'Markdown';
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') {
    return `${ext === 'jpeg' ? 'JPG' : ext.toUpperCase()} 图片`;
  }
  return ext.toUpperCase();
}

function formatsText(accept: readonly string[]): string {
  const labels = [...new Set(accept.map(formatLabel))];
  return labels.join('、');
}

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 文件上传卡片：ask_file 工具在会话里弹出的交互组件。
 * 拖拽或点击选文件 → 校验格式与大小 → 「上传并继续」把字节通过交互回执带回后台，
 * 由工具存进会话文件并把路径/抽取文本交给模型。取消按「未回答」处理，不上传任何东西。
 */
export function UploadCard({ item, queue, onRespond, onCollapse }: InteractionCardProps) {
  const accept = item.accept && item.accept.length > 0 ? item.accept : ALL_EXTENSIONS;
  const maxFiles = Math.max(1, Math.min(3, item.maxFiles ?? 1));
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  function addFiles(incoming: File[]) {
    if (incoming.length === 0 || busy) return;
    const next = [...files];
    const errors: string[] = [];
    for (const file of incoming) {
      const ext = extensionOf(file.name);
      const label = file.name || '未命名文件';
      if (!ext || !accept.includes(ext)) {
        errors.push(
          ext === 'doc'
            ? `「${label}」是旧版 .doc，暂不支持；请另存为 .docx 或 PDF 再上传。`
            : `「${label}」的格式不在支持范围内（支持：${formatsText(accept)}）。`,
        );
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        errors.push(`「${label}」超过 20 MB，换一个小一点的文件。`);
        continue;
      }
      if (file.size === 0) {
        errors.push(`「${label}」是空文件。`);
        continue;
      }
      if (next.some((item) => item.name === file.name && item.size === file.size)) continue;
      if (next.length >= maxFiles) {
        errors.push(`最多上传 ${maxFiles} 个文件，多出来的已忽略。`);
        break;
      }
      next.push(file);
    }
    setFiles(next);
    setError(errors.length > 0 ? errors.join(' ') : null);
  }

  function removeFile(index: number) {
    setFiles((current) => current.filter((_, cursor) => cursor !== index));
    setError(null);
  }

  async function submit() {
    if (files.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const attachments: FileAttachment[] = await Promise.all(
        files.map(async (file) => {
          const ext = extensionOf(file.name);
          return {
            name: file.name,
            mimeType: file.type || MIME_BY_EXT[ext] || 'application/octet-stream',
            size: file.size,
            data: await readFileBase64(file),
          };
        }),
      );
      onRespond(item.toolCallId, {
        status: 'answered',
        values: { files: files.map((file) => file.name).join('、') },
        files: attachments,
      });
    } catch {
      setBusy(false);
      setError('读取文件失败，请重新选择文件再试一次。');
    }
  }

  return (
    <div
      role="dialog"
      aria-label={item.title}
      className="ph-rise rounded-2xl border border-brand/30 bg-surface p-3 shadow-[0_10px_28px_rgb(var(--ph-shadow-ink-rgb)_/_10%)]"
    >
      <div className="flex items-center gap-1.5">
        <Upload size={13} strokeWidth={1.9} className="flex-shrink-0 text-brand" />
        <span className="truncate text-[13px] font-medium text-ink-soft">{item.title}</span>
        <span className="ml-auto flex flex-shrink-0 items-center gap-1.5 text-[12px] text-ink-faint">
          {queue && <span className="tabular-nums">{queue}</span>}
          {onCollapse && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onCollapse}
              aria-label="收起上传卡片，先回到输入框"
              className="size-5 rounded-md"
            >
              <ChevronDown size={12} />
            </Button>
          )}
        </span>
      </div>

      {item.uploadMessage && (
        <p className="mt-1.5 whitespace-pre-line text-[13px] leading-relaxed text-ink-soft">
          {item.uploadMessage}
        </p>
      )}

      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          addFiles([...event.dataTransfer.files]);
        }}
        className={cn(
          'mt-2 h-auto w-full flex-col items-center gap-1 whitespace-normal rounded-xl border-dashed px-3 py-3.5 text-center',
          dragging && 'border-brand bg-brand/[0.06]',
        )}
      >
        <Upload size={16} className="text-brand" />
        <span className="text-[13px] font-medium leading-snug text-ink">
          {dragging ? '松手放到这里' : '把文件拖到这里，或点击选择文件'}
        </span>
        <span className="whitespace-normal text-[12px] font-normal leading-relaxed text-ink-faint">
          支持 {formatsText(accept)} · 单个 ≤ 20 MB · 最多 {maxFiles} 个
        </span>
      </Button>
      <FileInput
        inputRef={inputRef}
        accept={accept.map((ext) => `.${ext}`).join(',')}
        multiple={maxFiles > 1}
        onFiles={addFiles}
      />

      {error && (
        <p className="mt-1.5 whitespace-pre-line text-[12px] leading-relaxed text-danger">
          {error}
        </p>
      )}

      {files.length > 0 && (
        <ul className="mt-2 space-y-1">
          {files.map((file, index) => (
            <li
              key={`${file.name}:${file.size}:${file.lastModified}`}
              className="flex items-center gap-1.5 rounded-lg border border-line bg-app px-2 py-1.5"
            >
              <FileText size={12} className="flex-none text-ink-soft" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink" title={file.name}>
                {file.name}
              </span>
              <span className="flex-none text-[12px] tabular-nums text-ink-faint">
                {bytesLabel(file.size)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={busy}
                onClick={() => removeFile(index)}
                aria-label={`移除文件 ${file.name}`}
                className="size-5 flex-none rounded-md"
              >
                <X size={11} />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2.5 flex items-center gap-1.5">
        <Button type="button" size="sm" disabled={files.length === 0 || busy} onClick={submit}>
          <Upload size={11} />
          {busy
            ? '正在读取文件…'
            : files.length > 0
              ? `上传 ${files.length} 个文件并继续`
              : '上传并继续'}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          className="ml-auto text-ink-faint hover:text-ink"
          onClick={() => onRespond(item.toolCallId, { status: 'denied' })}
        >
          取消，不上传
        </Button>
      </div>

      <p className="mt-2 text-[12px] leading-relaxed text-ink-faint">
        文件只存进这次会话的会话文件里，交给你自己配置的模型读取；不会上传到 Pagehand
        服务器。上传前你可以看一眼文件列表。
      </p>
    </div>
  );
}
