import { Check, Plus, Trash } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  createCustomEngineId,
  isValidUrlTemplate,
  MAX_CUSTOM_ENGINES,
  type SearchSettings,
} from '@/lib/config/search';
import {
  BUILTIN_ENGINE_OPTIONS,
  resolveTemplateUrl,
  templateHasPlaceholder,
} from '@/lib/search/engines';
import type { CustomSearchEngineConfig } from '@/lib/search/types';
import { cn } from '@/lib/utils';

interface SearchSettingsPanelProps {
  settings: SearchSettings;
  onUpdate: (patch: Partial<SearchSettings>) => void;
}

/** 预览用的样例词：让用户当场看到查询词被塞进了 URL 的哪个位置。 */
const PREVIEW_QUERY = '示例关键词';

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function SearchSettingsPanel({ settings, onUpdate }: SearchSettingsPanelProps) {
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('');

  const customs = settings.customEngines;
  const trimmedTemplate = template.trim();
  const hasPlaceholder = templateHasPlaceholder(trimmedTemplate);
  const isUrlValid = isValidUrlTemplate(trimmedTemplate);
  const canAdd = name.trim().length > 0 && hasPlaceholder && isUrlValid;
  const reachedLimit = customs.length >= MAX_CUSTOM_ENGINES;

  const previewUrl = useMemo(() => {
    if (!hasPlaceholder || !isUrlValid) return '';
    return resolveTemplateUrl(trimmedTemplate, PREVIEW_QUERY) ?? '';
  }, [trimmedTemplate, hasPlaceholder, isUrlValid]);

  const defaultOptions = [
    ...BUILTIN_ENGINE_OPTIONS.map((option) => ({
      value: option.value,
      label: option.label,
      hint: option.hint,
    })),
    ...customs.map((engine) => ({
      value: engine.id,
      label: engine.name || hostOf(engine.urlTemplate),
      hint: hostOf(engine.urlTemplate),
    })),
  ];

  function selectEngine(id: string) {
    onUpdate({ engine: id });
  }

  function addCustom() {
    if (!canAdd) return;
    const engine: CustomSearchEngineConfig = {
      id: createCustomEngineId(),
      name: name.trim(),
      urlTemplate: trimmedTemplate,
    };
    onUpdate({ customEngines: [...customs, engine] });
    setName('');
    setTemplate('');
  }

  function removeCustom(id: string) {
    const nextCustoms = customs.filter((engine) => engine.id !== id);
    const patch: Partial<SearchSettings> = { customEngines: nextCustoms };
    if (settings.engine === id) patch.engine = 'bing';
    onUpdate(patch);
  }

  return (
    <div className="space-y-2.5">
      <div>
        <div className="text-[11px] font-medium text-ink">默认搜索引擎</div>
        <p className="mt-0.5 text-[9px] leading-relaxed text-ink-soft">
          搜索词会发给你选择的引擎；主引擎被拦截时自动降级到其它内置引擎。换引擎只影响之后的搜索。
        </p>
      </div>
      <div className="grid w-full grid-cols-2 gap-1.5">
        {defaultOptions.map((option) => {
          const active = option.value === settings.engine;
          return (
            <Button
              key={option.value}
              type="button"
              variant={active ? 'secondary' : 'outline'}
              aria-pressed={active}
              onClick={() => selectEngine(option.value)}
              className={cn(
                'h-auto min-w-0 flex-col gap-0 whitespace-normal py-[7px]',
                active && 'border-brand/45 bg-brand/[0.07] text-ink',
              )}
            >
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold">
                {active && <Check size={10} />}
                {option.label}
              </span>
              <span className="mt-0.5 truncate text-[8.5px] font-normal text-ink-faint">
                {option.hint}
              </span>
            </Button>
          );
        })}
      </div>

      {customs.length > 0 && (
        <div className="mt-1 space-y-1">
          {customs.map((engine) => (
            <div
              key={engine.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-soft px-2.5 py-1.5"
            >
              <div className="min-w-0">
                <div className="truncate text-[10.5px] font-medium text-ink">{engine.name}</div>
                <div className="truncate text-[8.5px] text-ink-faint">{engine.urlTemplate}</div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`删除 ${engine.name}`}
                onClick={() => removeCustom(engine.id)}
              >
                <Trash size={12} />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-1 space-y-1.5 rounded-lg border border-line bg-surface p-2.5">
        <div className="text-[10.5px] font-medium text-ink">添加自定义引擎</div>
        <p className="text-[9px] leading-relaxed text-ink-soft">
          把结果页地址里的查询词位置写成 <code className="text-brand-strong">{'{query}'}</code>
          ，例如 <code className="text-brand-strong">https://example.com/search?q={'{query}'}</code>
          。也认 <code className="text-brand-strong">%s</code>、
          <code className="text-brand-strong">{'{searchTerms}'}</code>。
        </p>
        <Input
          aria-label="引擎名称"
          placeholder="名称，如「站内文档」"
          value={name}
          maxLength={30}
          onChange={(event) => setName(event.target.value)}
        />
        <Input
          aria-label="结果页地址模板"
          placeholder="结果页地址，含 {query}"
          value={template}
          onChange={(event) => setTemplate(event.target.value)}
          aria-invalid={trimmedTemplate.length > 0 && !(hasPlaceholder && isUrlValid)}
        />
        {previewUrl && (
          <p className="break-all text-[8.5px] leading-relaxed text-ink-faint">
            实际访问：<span className="text-ink-soft">{previewUrl}</span>
          </p>
        )}
        {trimmedTemplate.length > 0 && !isUrlValid && (
          <p className="text-[8.5px] text-danger">地址无效：需要是 http(s) 开头的完整链接。</p>
        )}
        {trimmedTemplate.length > 0 && isUrlValid && !hasPlaceholder && (
          <p className="text-[8.5px] text-danger">
            地址里要包含 <code>{'{query}'}</code>，用来说明查询词填在哪里。
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addCustom}
          disabled={!canAdd || reachedLimit}
        >
          <Plus size={12} />
          添加引擎
        </Button>
        {reachedLimit && (
          <p className="text-[8.5px] text-ink-faint">
            自定义引擎已达上限 {MAX_CUSTOM_ENGINES} 个。
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
        <div className="min-w-0">
          <div className="text-[10.5px] font-medium text-ink">搜索后关闭标签页</div>
          <p className="mt-0.5 text-[9px] leading-relaxed text-ink-soft">
            {settings.closeTab
              ? '每次搜索现开现关（同时最多 3 个）'
              : '保留最多 3 个后台标签页复用（可并行搜索）'}
          </p>
        </div>
        <Switch
          label="搜索完成后关闭后台标签页"
          checked={settings.closeTab}
          onCheckedChange={(checked) => onUpdate({ closeTab: checked })}
        />
      </div>
    </div>
  );
}
