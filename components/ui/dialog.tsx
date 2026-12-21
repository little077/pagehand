import { type ReactNode, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    confirmRef.current?.focus();
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩取消只是鼠标增强，键盘路径是 Escape 和取消按钮
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-scrim-strong p-4 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ph-confirm-title"
        aria-describedby="ph-confirm-desc"
        className="ph-rise w-full max-w-[420px] rounded-[17px] border border-line bg-surface p-4 shadow-[0_24px_60px_rgb(var(--ph-shadow-ink-rgb)_/_24%)]"
      >
        <h2
          id="ph-confirm-title"
          className="font-serif text-[16px] font-semibold tracking-tight text-ink"
        >
          {title}
        </h2>
        <p id="ph-confirm-desc" className="mt-2 text-[10.5px] leading-relaxed text-ink-soft">
          {description}
        </p>
        <div className="mt-4 flex justify-end gap-1.5">
          <Button type="button" variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button
            type="button"
            ref={confirmRef}
            variant={destructive ? 'destructive' : 'default'}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children?: ReactNode;
}

/** 通用弹窗：遮罩点击与 Escape 关闭，打开时把焦点放到关闭按钮上。 */
export function Dialog({ open, title, onClose, children }: DialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    closeRef.current?.focus();
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩关闭只是鼠标增强，键盘路径是 Escape 和关闭按钮
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-scrim-strong p-4 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ph-dialog-title"
        className="ph-rise w-full max-w-[300px] rounded-[17px] border border-line bg-surface p-4 shadow-[0_24px_60px_rgb(var(--ph-shadow-ink-rgb)_/_24%)]"
      >
        <h2
          id="ph-dialog-title"
          className="font-serif text-[15px] font-semibold tracking-tight text-ink"
        >
          {title}
        </h2>
        <div className="mt-3">{children}</div>
        <div className="mt-4 flex justify-end">
          <Button type="button" ref={closeRef} variant="outline" onClick={onClose}>
            关闭
          </Button>
        </div>
      </div>
    </div>
  );
}
