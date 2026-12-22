import { Plus, Trash } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { t, useI18n } from '../lib/i18n';
import { SettingsPanel, SettingsRow, settingsSelectTriggerClass } from './SettingsLayout';

/** 下拉框里的「添加自定义引擎」哨兵值，不会写入设置。 */
const ADD_CUSTOM_VALUE = '__add_custom__';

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
  const [adding, setAdding] = useState(false);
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

  const options = [
    ...BUILTIN_ENGINE_OPTIONS.map((option) => ({
      value: option.value as string,
      label: option.value === 'baidu' ? t('searchEngineLabelBaidu') : option.label,
    })),
    ...customs.map((engine) => ({
      value: engine.id,
      label: engine.name || hostOf(engine.urlTemplate),
    })),
  ];
  const selectedCustom = customs.find((engine) => engine.id === settings.engine) ?? null;

  function handleEngineChange(value: string) {
    if (value === ADD_CUSTOM_VALUE) {
      setAdding(true);
      return;
    }
    closeAddForm();
    onUpdate({ engine: value });
  }

  function closeAddForm() {
    setAdding(false);
    setName('');
    setTemplate('');
  }

  function addCustom() {
    if (!canAdd) return;
    const engine: CustomSearchEngineConfig = {
      id: createCustomEngineId(),
      name: name.trim(),
      urlTemplate: trimmedTemplate,
    };
    onUpdate({ customEngines: [...customs, engine], engine: engine.id });
    closeAddForm();
  }

  function removeCustom(id: string) {
    const nextCustoms = customs.filter((engine) => engine.id !== id);
    const patch: Partial<SearchSettings> = { customEngines: nextCustoms };
    if (settings.engine === id) patch.engine = 'bing';
    onUpdate(patch);
  }

  return (
    <SettingsPanel>
      <SettingsRow
        title={t('searchDefaultEngine')}
        help={t('searchDefaultEngineDesc')}
        className={cn((selectedCustom || adding) && 'pb-2.5')}
      >
        <Select value={settings.engine} onValueChange={handleEngineChange}>
          <SelectTrigger
            aria-label={t('searchDefaultEngine')}
            className={settingsSelectTriggerClass}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
            <SelectSeparator />
            <SelectItem value={ADD_CUSTOM_VALUE}>
              <span className="inline-flex items-center gap-1.5">
                <Plus size={12} />
                {t('searchAddEngine')}
              </span>
            </SelectItem>
          </SelectContent>
        </Select>
      </SettingsRow>

      {selectedCustom && (
        <div className="mx-3.5 mb-3 flex items-center justify-between gap-2 rounded-[10px] border border-line bg-app px-3 py-2">
          <span
            className="min-w-0 truncate font-mono text-[12px] text-ink-soft"
            title={selectedCustom.urlTemplate}
          >
            {selectedCustom.urlTemplate}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 flex-shrink-0 rounded-lg px-2 text-[12px] text-danger hover:bg-danger/[0.06] hover:text-danger"
            aria-label={t('searchDeleteEngineAria', [
              selectedCustom.name || hostOf(selectedCustom.urlTemplate),
            ])}
            onClick={() => removeCustom(selectedCustom.id)}
          >
            <Trash size={12} />
            {t('delete')}
          </Button>
        </div>
      )}

      {adding && (
        <div className="mx-3.5 mb-3 space-y-2 rounded-[10px] border border-line bg-app p-3">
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
            autoFocus
            onChange={(event) => setName(event.target.value)}
            className="h-8 text-[12px]"
          />
          <Input
            aria-label={t('searchEngineTemplateAria')}
            placeholder={t('searchEngineTemplatePlaceholder')}
            value={template}
            onChange={(event) => setTemplate(event.target.value)}
            aria-invalid={trimmedTemplate.length > 0 && !(hasPlaceholder && isUrlValid)}
            className="h-8 text-[12px]"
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
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              className="h-7 rounded-lg px-2.5 text-[12px]"
              onClick={addCustom}
              disabled={!canAdd || reachedLimit}
            >
              <Plus size={12} />
              {t('searchAddEngineButton')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 rounded-lg px-2.5 text-[12px]"
              onClick={closeAddForm}
            >
              {t('cancel')}
            </Button>
          </div>
          {reachedLimit && (
            <p className="text-[12px] text-ink-faint">
              {t('searchEngineLimitReached', [String(MAX_CUSTOM_ENGINES)])}
            </p>
          )}
        </div>
      )}

      <div className="border-t border-line">
        <SettingsRow
          title={t('searchCloseTabTitle')}
          help={settings.closeTab ? t('searchCloseTabOn') : t('searchCloseTabOff')}
        >
          <Switch
            label={t('searchCloseTabSwitchLabel')}
            checked={settings.closeTab}
            onCheckedChange={(checked) => onUpdate({ closeTab: checked })}
          />
        </SettingsRow>
      </div>
    </SettingsPanel>
  );
}
