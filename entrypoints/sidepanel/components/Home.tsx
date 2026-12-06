import { ArrowUpRight, KeyRound, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface HomeProps {
  configured: boolean;
  onPick: (prompt: string) => void;
  onOpenSettings: () => void;
}

interface Suggestion {
  title: string;
  hint: string;
  prompt: string;
}

const SUGGESTIONS: Suggestion[] = [
  {
    title: '总结这一页',
    hint: '5 条要点，最后给一句判断',
    prompt: '读取当前页面，用 5 条要点总结主要内容，最后用一句话给出你的总体判断。',
  },
  {
    title: '整理页面大纲',
    hint: '看清结构，再决定读哪里',
    prompt: '读取当前页面，把标题层级整理成大纲，并指出信息最密集的部分。',
  },
  {
    title: '盘点页面链接',
    hint: '按用途分组列出',
    prompt: '读取当前页面，把页面上的链接按用途分组列出，并标出哪些看起来是外部站点。',
  },
  {
    title: '对比打开的页面',
    hint: '先列标签，再挑两页读正文',
    prompt: '列出我当前窗口打开的网页标签页，挑两个主题相近的页面读取正文，对比它们的核心结论。',
  },
];

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function greetingOf(hour: number): string {
  if (hour >= 5 && hour < 11) return '早上好';
  if (hour >= 11 && hour < 13) return '中午好';
  if (hour >= 13 && hour < 18) return '下午好';
  if (hour >= 18 && hour < 23) return '晚上好';
  return '夜深了';
}

function dateLabel(now: Date): string {
  return `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAY[now.getDay()]}`;
}

export function Home({ configured, onPick, onOpenSettings }: HomeProps) {
  const now = new Date();

  return (
    <div className="relative">
      <div
        aria-hidden="true"
        className="ph-hero ph-home-hero fixed inset-x-0 top-0 z-0 overflow-hidden bg-ink"
      >
        <img src="/hero.jpg" alt="" className="h-full w-full object-cover" />
      </div>

      <div className="ph-home-hero relative">
        <div className="ph-hero-copy absolute left-[22px] right-[26px] top-[92px] z-[2]">
          <div className="text-[9.5px] font-medium tracking-[0.18em] text-white/70">
            {dateLabel(now)}
          </div>
          <h1 className="mt-3 text-[24px] font-light leading-[1.46] tracking-[0.01em] text-white [text-shadow:0_1px_3px_rgb(24_16_8_/_28%),0_8px_26px_rgb(24_16_8_/_30%)]">
            {greetingOf(now.getHours())}。把这一页的
            <br />
            体力活交给我。
          </h1>
        </div>
      </div>

      <div aria-hidden="true" className="h-[var(--ph-home-composer-space)]" />

      <div data-home-sheet className="relative z-10 rounded-t-[18px] bg-app px-[18px] pb-2 pt-3">
        {!configured && (
          <Button
            type="button"
            variant="ghost"
            onClick={onOpenSettings}
            className="mb-2 flex h-auto w-full items-start justify-start gap-2.5 whitespace-normal rounded-[14px] border border-brand/25 bg-brand/[0.055] px-3 py-2.5 text-left hover:border-brand/40 hover:bg-brand/[0.08]"
          >
            <span className="mt-0.5 flex size-7 flex-shrink-0 items-center justify-center rounded-[9px] bg-brand/10 text-brand">
              <KeyRound size={14} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-[12px] font-semibold text-ink">
                先接上你的模型
                <ArrowUpRight size={12} className="text-brand" />
              </span>
              <span className="mt-0.5 block text-[9.5px] font-normal leading-relaxed text-ink-soft">
                填入任一 OpenAI 兼容服务的 API Key，密钥只保存在本机。
              </span>
            </span>
          </Button>
        )}

        <div className="px-2 text-[9px] font-semibold tracking-[0.2em] text-ink-faint">常用</div>

        <div className="mt-1">
          {SUGGESTIONS.map((suggestion) => (
            <Button
              key={suggestion.title}
              type="button"
              variant="ghost"
              onClick={() => onPick(suggestion.prompt)}
              className="group flex h-auto w-full items-center justify-start gap-3 whitespace-normal rounded-[10px] px-2 py-2.5 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-medium tracking-[0.01em] text-ink">
                  {suggestion.title}
                </span>
                <span className="mt-0.5 block text-[10.5px] font-normal text-ink-faint">
                  {suggestion.hint}
                </span>
              </span>
              <span className="flex-shrink-0 text-[17px] leading-none text-ink-faint/70 transition group-hover:translate-x-0.5 group-hover:text-brand">
                ›
              </span>
            </Button>
          ))}
        </div>

        <div className="mt-3 flex items-center gap-1.5 px-2 text-[9.5px] text-ink-faint">
          <ShieldCheck size={11} className="flex-shrink-0" />
          普通读取和页面操作免确认；高风险动作会先确认
        </div>
      </div>
    </div>
  );
}
