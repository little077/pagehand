import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { formatTokenCount } from '@/lib/agent/run-stop';
import type { ContextDividerItem } from '@/lib/ipc/protocol';
import { cn } from '@/lib/utils';

function Row({ label, values }: { label: string; values: string[] }) {
  if (values.length === 0) return null;
  return (
    <div className="mt-2">
      <p className="m-0 text-[9px] font-semibold tracking-[0.08em] text-ink-faint">{label}</p>
      <ul className="m-0 mt-1 list-none space-y-0.5 p-0">
        {values.map((value) => (
          <li key={value} className="text-[10px] leading-relaxed text-ink-soft">
            · {value}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ContextDivider({ item }: { item: ContextDividerItem }) {
  const [open, setOpen] = useState(false);
  const released = Math.max(0, item.beforeTokens - item.afterTokens);
  const memory = item.summary;

  return (
    <div className="py-1">
      <div className="flex items-center gap-2">
        <span className="h-px flex-1 bg-line" />
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className={cn(
            'inline-flex flex-none items-center gap-1 rounded-full border px-2.5 py-1 text-[9px] font-semibold transition',
            item.status === 'degraded'
              ? 'border-warning/25 bg-warning/[0.08] text-warning'
              : 'border-line bg-surface-soft text-ink-soft hover:border-line-strong hover:text-ink',
          )}
        >
          {item.status === 'degraded' ? '以上内容已规则压缩' : '以上内容已压缩'}
          <span className="text-ink-faint">
            · {item.coveredItemCount} 条 · 释放 {formatTokenCount(released)} token
          </span>
          {open ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
        </button>
        <span className="h-px flex-1 bg-line" />
      </div>

      {open ? (
        <div className="mx-auto mt-2 max-w-[92%] rounded-xl border border-line bg-surface-soft/70 px-3 py-2.5">
          <p className="m-0 text-[10px] leading-relaxed text-ink-soft">
            模型现在只看到下面这份工作记忆；上方原文仍保存在本机，不会发给模型。
          </p>
          <p className="m-0 mt-2 text-[10.5px] font-semibold text-ink">
            目标：{memory.goal || '（未记录）'}
          </p>
          {memory.page ? (
            <p className="m-0 mt-1 text-[9.5px] text-ink-faint">
              当前页：{memory.page.title || '（无标题）'} · {memory.page.url}
            </p>
          ) : null}
          <Row label="约束" values={memory.constraints} />
          <Row
            label="已完成"
            values={memory.completed.map(
              (entry) =>
                `${entry.action} → ${entry.result}${entry.verified ? '（已验证）' : '（待验证）'}`,
            )}
          />
          <Row label="未完成" values={memory.pending} />
          <Row
            label="踩过的坑"
            values={memory.errors.map((entry) => `${entry.what}；避免：${entry.avoid}`)}
          />
          <p className="m-0 mt-2 text-[9.5px] leading-relaxed text-ink-soft">
            下一步：{memory.nextStep || '（未记录）'}
          </p>
          {memory.refs.length > 0 ? (
            <p className="m-0 mt-2 break-all text-[9px] text-ink-faint">
              原文句柄：{memory.refs.join(' · ')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
