import { Check, Plus, Trash } from 'lucide-react';
import { useState } from 'react';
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
import { type MessageKey, t, useI18n } from '../lib/i18n';

const ENGINE_HINT_KEYS: Record<string, MessageKey> = {
  bing: 'searchEngineHintBing',
  baidu: 'searchEngineHintBaidu',
  google: 'searchEngineHintGoogle',
  ddg: 'searchEngineHintDdg',
};

interface SearchSettingsPanelProps {
  settings: SearchSettings;
  onUpdate: (patch: Partial<SearchSettings>) => void;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function SearchSettingsPanel({ settings, onUpdate }: SearchSettingsPanelProps) {
  useI18n();
  const [name, setName] = useState('');
  const [template, setTemplate] = useState('');

  const customs = settings.customEngines;
  const trimmedTemplate = template.trim();
  const hasPlaceholder = templateHasPlaceholder(trimmedTemplate);
  const isUrlValid = isValidUrlTemplate(trimmedTemplate);
  const canAdd = name.trim().length > 0 && hasPlaceholder && isUrlValid;
  const reachedLimit = customs.length >= MAX_CUSTOM_ENGINES;

  const previewUrl =
    !hasPlaceholder || !isUrlValid
      ? ''
      : (resolveTemplateUrl(trimmedTemplate, t('searchPreviewQuery')) ?? '');

  const defaultOptions = [
    ...BUILTIN_ENGINE_OPTIONS.map((option) => ({
      value: option.value,
      label: option.value === 'baidu' ? t('searchEngineLabelBaidu') : option.label,
      hint: t(ENGINE_HINT_KEYS[option.value] ?? 'searchEngineHintBing'),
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
        <div className="text-[13px] font-medium text-ink">{t('searchDefaultEngine')}</div>
        <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
          {t('searchDefaultEngineDesc')}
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
              <span className="inline-flex items-center gap-1 text-[13px] font-semibold">
                {active && <Check size={10} />}
                {option.label}
              </span>
              <span className="mt-0.5 truncate text-[12px] font-normal text-ink-faint">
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
                <div className="truncate text-[13px] font-medium text-ink">{engine.name}</div>
                <div className="truncate text-[12px] text-ink-faint">{engine.urlTemplate}</div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('searchDeleteEngineAria', [engine.name])}
                onClick={() => removeCustom(engine.id)}
              >
                <Trash size={12} />
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-1 space-y-1.5 rounded-lg border border-line bg-surface p-2.5">
        <div className="text-[13px] font-medium text-ink">{t('searchAddEngine')}</div>
        <p className="text-[12px] leading-relaxed text-ink-soft">
          {t('searchEngineHelpA')} <code className="text-brand-strong">{'{query}'}</code>
          {t('searchEngineHelpB')}{' '}
          <code className="text-brand-strong">https://example.com/search?q={'{query}'}</code>
          {t('searchEngineHelpC')} <code className="text-brand-strong">%s</code>
          {t('searchEngineHelpD')}
          <code className="text-brand-strong">{'{searchTerms}'}</code>
          {t('searchEngineHelpE')}
        </p>
        <Input
          aria-label={t('searchEngineNameAria')}
          placeholder={t('searchEngineNamePlaceholder')}
          value={name}
          maxLength={30}
          onChange={(event) => setName(event.target.value)}
        />
        <Input
          aria-label={t('searchEngineTemplateAria')}
          placeholder={t('searchEngineTemplatePlaceholder')}
          value={template}
          onChange={(event) => setTemplate(event.target.value)}
          aria-invalid={trimmedTemplate.length > 0 && !(hasPlaceholder && isUrlValid)}
        />
        {previewUrl && (
          <p className="break-all text-[12px] leading-relaxed text-ink-faint">
            {t('searchPreviewPrefix')} <span className="text-ink-soft">{previewUrl}</span>
          </p>
        )}
        {trimmedTemplate.length > 0 && !isUrlValid && (
          <p className="text-[12px] text-danger">{t('searchErrorInvalidUrl')}</p>
        )}
        {trimmedTemplate.length > 0 && isUrlValid && !hasPlaceholder && (
          <p className="text-[12px] text-danger">
            {t('searchErrorNoPlaceholder')} <code>{'{query}'}</code>
            {t('searchErrorNoPlaceholderB')}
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
          {t('searchAddEngineButton')}
        </Button>
        {reachedLimit && (
          <p className="text-[12px] text-ink-faint">
            {t('searchEngineLimitReached', [String(MAX_CUSTOM_ENGINES)])}
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-line pt-2.5">
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-ink">{t('searchCloseTabTitle')}</div>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
            {settings.closeTab ? t('searchCloseTabOn') : t('searchCloseTabOff')}
          </p>
        </div>
        <Switch
          label={t('searchCloseTabSwitchLabel')}
          checked={settings.closeTab}
          onCheckedChange={(checked) => onUpdate({ closeTab: checked })}
        />
      </div>
    </div>
  );
}
