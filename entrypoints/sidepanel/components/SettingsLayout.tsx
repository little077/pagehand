import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface SettingsPageHeadProps {
  title: string;
  description?: string;
}

/** 设置分区页头：标题 + 一句说明，不额外塞装饰性小标题。 */
export function SettingsPageHead({ title, description }: SettingsPageHeadProps) {
  return (
    <div className="mb-3">
      <h1 className="font-serif text-[20px] font-semibold leading-tight tracking-tight text-ink">
        {title}
      </h1>
      {description && (
        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">{description}</p>
      )}
    </div>
  );
}

interface SettingsSectionHeadingProps {
  title: string;
  description?: string;
}

/** 卡片外的小节标题：对应「系统 / 网络 / 隐私」这种分组。 */
export function SettingsSectionHeading({ title, description }: SettingsSectionHeadingProps) {
  return (
    <div className="mt-5 mb-2 first:mt-0">
      <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
      {description && (
        <p className="mt-1 text-[12px] leading-relaxed text-ink-soft">{description}</p>
      )}
    </div>
  );
}
/** 设置行右侧的下拉框：高度与开关对齐，宽度随当前选项收缩。 */
export const settingsSelectTriggerClass =
  'h-8 w-auto min-w-[104px] max-w-[168px] rounded-lg px-2.5 text-[12px]';

interface SettingsPanelProps {
  title?: string;
  description?: string;
  icon?: ReactNode;
  /** 行与行之间画分隔线；整块内容自成一体的面板可以不开。 */
  divided?: boolean;
  className?: string;
  children: ReactNode;
}

/** 设置项分组卡片：圆角浅底容器，可带标题栏；子项默认直接铺在卡片里。 */
export function SettingsPanel({
  title,
  description,
  icon,
  divided = false,
  className,
  children,
}: SettingsPanelProps) {
  return (
    <section
      className={cn('overflow-hidden rounded-[14px] border border-line bg-surface', className)}
    >
      {(title || description) && (
        <div className="flex items-start justify-between gap-3 border-b border-line px-3.5 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-[13px] font-semibold text-ink">{title}</h2>}
            {description && (
              <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">{description}</p>
            )}
          </div>
          {icon && <span className="mt-0.5 flex-shrink-0 text-ink-faint">{icon}</span>}
        </div>
      )}
      <div className={cn(divided && 'divide-y divide-line')}>{children}</div>
    </section>
  );
}

interface SettingsRowProps {
  title: ReactNode;
  help?: ReactNode;
  /** 控件换到标题下方并占满整行（多行输入、滑块、动态表单）。 */
  stacked?: boolean;
  className?: string;
  children?: ReactNode;
}

/** 设置行：左侧标题与副文案，右侧开关/下拉等控件。 */
export function SettingsRow({
  title,
  help,
  stacked = false,
  className,
  children,
}: SettingsRowProps) {
  return (
    <div
      className={cn(
        'px-3.5 py-3',
        stacked ? 'space-y-2.5' : 'flex items-center justify-between gap-3',
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium leading-snug text-ink">{title}</div>
        {help && <p className="mt-1 text-[12px] leading-relaxed text-ink-soft">{help}</p>}
      </div>
      {children != null &&
        (stacked ? (
          children
        ) : (
          <div className="flex flex-shrink-0 items-center gap-2">{children}</div>
        ))}
    </div>
  );
}
