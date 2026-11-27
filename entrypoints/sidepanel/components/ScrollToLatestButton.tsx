import { Button } from '@/components/ui/button';

interface ScrollToLatestButtonProps {
  onClick: () => void;
}

function LatestArrow() {
  return (
    <svg
      aria-hidden="true"
      className="size-[17px]"
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M10 3.5v9" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
      <path
        d="m6.75 8.75 3.25 3.25 3.25-3.25"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6.5 15.5h7"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        opacity=".42"
      />
    </svg>
  );
}

export function ScrollToLatestButton({ onClick }: ScrollToLatestButtonProps) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      onClick={onClick}
      aria-label="回到最新"
      title="回到最新"
      className="absolute bottom-3 left-1/2 z-20 size-9 -translate-x-1/2 rounded-full border-line-strong/80 bg-surface/90 text-ink-soft shadow-[0_8px_24px_rgb(22_35_49_/_12%),0_1px_2px_rgb(22_35_49_/_8%)] backdrop-blur-md hover:border-brand/35 hover:bg-surface hover:text-brand active:scale-95 motion-safe:animate-[ph-latest-in_180ms_ease-out]"
    >
      <LatestArrow />
    </Button>
  );
}
