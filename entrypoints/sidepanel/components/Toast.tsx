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
        className="pointer-events-auto flex max-w-full items-start gap-[7px] rounded-[10px] bg-ink px-2.5 py-2 text-[9.5px] leading-[1.55] text-white shadow-[0_12px_30px_rgb(27_31_38_/_24%)]"
      >
        <span className="mt-[5px] size-[5px] flex-shrink-0 rounded-full bg-brand" />
        <span className="min-w-0 break-words">{message}</span>
        <button
          type="button"
          onClick={onDismiss}
          className="ml-0.5 flex-shrink-0 rounded p-0.5 text-white/55 transition hover:text-white"
          aria-label="关闭提示"
        >
          <X size={10} />
        </button>
      </div>
    </div>
  );
}
