import { X } from 'lucide-react';

interface ToastProps {
  message: string | null;
  onDismiss: () => void;
}

export function Toast({ message, onDismiss }: ToastProps) {
  if (!message) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[202px] z-50 flex justify-center px-3.5">
      <div
        role="status"
        className="pointer-events-auto flex max-w-full items-start gap-[7px] rounded-[10px] bg-inverse px-2.5 py-2 text-[12px] leading-[1.55] text-inverse-ink shadow-[0_12px_30px_rgb(var(--ph-shadow-ink-rgb)_/_24%)]"
      >
        <span className="mt-[5px] size-[5px] flex-shrink-0 rounded-full bg-brand" />
        <span className="min-w-0 break-words">{message}</span>
        <button
          type="button"
          onClick={onDismiss}
          className="ml-0.5 flex-shrink-0 rounded p-0.5 text-inverse-ink/55 transition hover:text-inverse-ink"
          aria-label="关闭提示"
        >
          <X size={10} />
        </button>
      </div>
    </div>
  );
}
