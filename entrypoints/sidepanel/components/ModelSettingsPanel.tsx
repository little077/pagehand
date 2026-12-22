import { ChevronDown, Eye, EyeOff, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  MAX_CONTEXT_WINDOW,
  MAX_MAX_OUTPUT,
  MIN_CONTEXT_WINDOW,
  MIN_MAX_OUTPUT,
  resolveContextWindow,
  resolveMaxOutputTokens,
} from '@/lib/config/model-capabilities';
import {
  DEFAULT_PROVIDER_PRESET,
  findPreset,
  isLikelyApiKey,
  normalizeBaseUrl,
  PROVIDER_PRESETS,
  type ProviderPreset,
} from '@/lib/config/presets';
import type { ProviderConfig } from '@/lib/ipc/protocol';
import { cn } from '@/lib/utils';
import { type MessageKey, t, useI18n } from '../lib/i18n';
import { SettingsPanel, SettingsRow, settingsSelectTriggerClass } from './SettingsLayout';

const PRESET_LABEL_KEYS: Record<string, MessageKey> = {
  zhipu: 'modelProviderZhipuLabel',
  dashscope: 'modelProviderDashscopeLabel',
  custom: 'modelProviderCustom',
};

const PRESET_KEY_HINT_KEYS: Record<string, MessageKey> = {
  zhipu: 'modelZhipuKeyHint',
  custom: 'modelCustomKeyHint',
};

function presetLabel(id: string, fallback: string): string {
  const key = PRESET_LABEL_KEYS[id];
  return key ? t(key) : fallback;
}

function presetKeyHint(id: string): string {
  const key = PRESET_KEY_HINT_KEYS[id];
  if (key) return t(key);
  return findPreset(id)?.keyHint ?? 'sk-...';
}

interface ModelSettingsPanelProps {
  config: ProviderConfig | null;
  onSave: (config: ProviderConfig) => void;
  onListModels: (baseUrl: string, apiKey: string) => Promise<string[]>;
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <Label htmlFor={htmlFor}>{label}</Label>
        {hint && <span className="text-[12px] font-normal text-ink-faint">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function ModelSettingsPanel({ config, onSave, onListModels }: ModelSettingsPanelProps) {
  useI18n();
  const [presetId, setPresetId] = useState('deepseek');
  const [baseUrl, setBaseUrl] = useState('');
  const [modelId, setModelId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [supportsImages, setSupportsImages] = useState(false);
  const [contextWindow, setContextWindow] = useState('');
  const [maxOutputTokens, setMaxOutputTokens] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);

  useEffect(() => {
    const preset = findPreset(config?.presetId ?? 'deepseek') ?? DEFAULT_PROVIDER_PRESET;
    setPresetId(config?.presetId ?? preset.id);
    setBaseUrl(config?.baseUrl ?? preset.baseUrl);
    setModelId(config?.modelId ?? preset.modelId);
    setApiKey(config?.apiKey ?? '');
    setSupportsImages(config?.supportsImages === true);
    setContextWindow(config?.contextWindow ? String(config.contextWindow) : '');
    setMaxOutputTokens(config?.maxOutputTokens ? String(config.maxOutputTokens) : '');
    setShowKey(false);
    setError(null);
    setModels([]);
    setFetchingModels(false);
    setModelsError(null);
  }, [config]);

  const modelOptions = modelId && !models.includes(modelId) ? [modelId, ...models] : models;

  function selectPreset(preset: ProviderPreset) {
    setPresetId(preset.id);
    if (preset.id !== 'custom') {
      setBaseUrl(preset.baseUrl);
      setModelId(preset.modelId);
    }
    setModels([]);
    setModelsError(null);
    setError(null);
  }

  async function handleFetchModels() {
    if (!/^https?:\/\//i.test(baseUrl.trim())) {
      setError(t('modelErrorBaseUrl'));
      return;
    }
    if (!isLikelyApiKey(apiKey)) {
      setError(t('modelErrorApiKey'));
      return;
    }

    setError(null);
    setModelsError(null);
    setFetchingModels(true);
    try {
      const list = await onListModels(normalizeBaseUrl(baseUrl), apiKey.trim());
      setModels(list);
      setModelId((current) => (list.includes(current) ? current : (list[0] ?? '')));
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : String(err));
    } finally {
      setFetchingModels(false);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!/^https?:\/\//i.test(baseUrl.trim())) {
      setError(t('modelErrorBaseUrl'));
      return;
    }
    if (!modelId.trim()) {
      setError(t('modelErrorModelId'));
      return;
    }
    if (!isLikelyApiKey(apiKey)) {
      setError(t('modelErrorApiKey'));
      return;
    }
    const digits = Number(contextWindow.replace(/[,_\s]/g, ''));
    const contextWindowValue = contextWindow.trim() ? digits : undefined;
    if (
      contextWindowValue !== undefined &&
      (!Number.isFinite(contextWindowValue) ||
        contextWindowValue < MIN_CONTEXT_WINDOW ||
        contextWindowValue > MAX_CONTEXT_WINDOW)
    ) {
      setError(
        t('modelErrorContextWindow', [
          MIN_CONTEXT_WINDOW.toLocaleString('en-US'),
          MAX_CONTEXT_WINDOW.toLocaleString('en-US'),
        ]),
      );
      return;
    }
    const outputDigits = Number(maxOutputTokens.replace(/[,_\s]/g, ''));
    const maxOutputValue = maxOutputTokens.trim() ? outputDigits : undefined;
    if (
      maxOutputValue !== undefined &&
      (!Number.isFinite(maxOutputValue) ||
        maxOutputValue < MIN_MAX_OUTPUT ||
        maxOutputValue > MAX_MAX_OUTPUT)
    ) {
      setError(
        t('modelErrorMaxOutput', [
          MIN_MAX_OUTPUT.toLocaleString('en-US'),
          MAX_MAX_OUTPUT.toLocaleString('en-US'),
        ]),
      );
      return;
    }
    onSave({
      presetId,
      baseUrl: normalizeBaseUrl(baseUrl),
      modelId: modelId.trim(),
      apiKey: apiKey.trim(),
      supportsImages,
      ...(contextWindowValue !== undefined
        ? { contextWindow: Math.round(contextWindowValue) }
        : {}),
      ...(maxOutputValue !== undefined ? { maxOutputTokens: Math.round(maxOutputValue) } : {}),
    });
  }

  const windowDigits = Number(contextWindow.replace(/[,_\s]/g, ''));
  const effectiveWindow = resolveContextWindow({
    modelId,
    override: contextWindow.trim() ? windowDigits : undefined,
  });
  const effectiveMaxOutput = resolveMaxOutputTokens({
    modelId,
    override: maxOutputTokens.trim() ? Number(maxOutputTokens.replace(/[,_\s]/g, '')) : undefined,
  });

  return (
    <SettingsPanel
      title={t('modelPanelTitle')}
      description={t('modelPanelDesc')}
      icon={<KeyRound size={15} />}
    >
      <form onSubmit={handleSubmit} className="space-y-3 px-3.5 py-3">
        <SettingsRow className="px-0 py-0" title={t('modelProviderLabel')}>
          <Select
            value={presetId}
            onValueChange={(value) => {
              const preset = findPreset(value);
              if (preset) selectPreset(preset);
            }}
          >
            <SelectTrigger
              id="ph-provider"
              aria-label={t('modelProviderLabel')}
              className={cn(settingsSelectTriggerClass, 'w-[148px]')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROVIDER_PRESETS.map((preset) => (
                <SelectItem key={preset.id} value={preset.id}>
                  {presetLabel(preset.id, preset.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>

        <Field label="Base URL" hint={t('modelBaseUrlHint')} htmlFor="ph-base-url">
          <Input
            id="ph-base-url"
            value={baseUrl}
            onChange={(event) => {
              setBaseUrl(event.target.value);
              setModels([]);
              setModelsError(null);
            }}
            placeholder="https://api.deepseek.com/v1"
            spellCheck={false}
            autoComplete="off"
          />
        </Field>

        <Field label="API Key" hint={t('modelApiKeyHint')} htmlFor="ph-api-key">
          <InputGroup>
            <InputGroupInput
              id="ph-api-key"
              value={apiKey}
              onChange={(event) => {
                setApiKey(event.target.value);
                setModels([]);
                setModelsError(null);
              }}
              type={showKey ? 'text' : 'password'}
              placeholder={presetKeyHint(presetId)}
              spellCheck={false}
              autoComplete="off"
            />
            <InputGroupAddon className="pl-0 pr-1.5">
              <InputGroupButton
                size="icon-sm"
                className="px-0"
                onClick={() => setShowKey((value) => !value)}
                aria-label={showKey ? t('modelHideKey') : t('modelShowKey')}
              >
                {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </InputGroupButton>
              <span className="h-4 w-px bg-line" />
              <InputGroupButton
                onClick={handleFetchModels}
                disabled={fetchingModels}
                aria-label={t('modelFetchModelsAria')}
              >
                <RefreshCw size={12} className={fetchingModels ? 'animate-spin' : undefined} />
                {fetchingModels ? t('modelFetching') : t('modelFetchModels')}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          {modelsError && (
            <p className="mt-1.5 rounded-xl border border-danger/25 bg-danger/[0.05] px-3 py-2 text-[13px] text-danger">
              {modelsError}
            </p>
          )}
        </Field>

        <Field
          label={t('modelModelLabel')}
          hint={
            models.length > 0
              ? t('modelFetchedCount', [String(models.length)])
              : t('modelFetchFirst')
          }
          htmlFor="ph-model-id"
        >
          <Select value={modelId} onValueChange={setModelId} disabled={modelOptions.length === 0}>
            <SelectTrigger id="ph-model-id" aria-label={t('modelSelectModelAria')}>
              <SelectValue placeholder={t('modelNoModels')} />
            </SelectTrigger>
            <SelectContent>
              {modelOptions.map((id) => (
                <SelectItem key={id} value={id}>
                  {id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        <SettingsRow
          className="px-0 py-0"
          title={t('modelSupportsImages')}
          help={t('modelCapabilityNote')}
        >
          <Switch
            label={t('modelSupportsImages')}
            checked={supportsImages}
            onCheckedChange={setSupportsImages}
          />
        </SettingsRow>

        <details className="group rounded-[10px] border border-line bg-app/60">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-[12px] font-medium text-ink-soft">
            {t('modelAdvancedSummary')}
            <ChevronDown size={13} className="flex-shrink-0 transition group-open:rotate-180" />
          </summary>
          <div className="space-y-3 border-t border-line px-3 py-3">
            <Field
              label={t('modelContextWindowLabel')}
              hint={
                contextWindow.trim()
                  ? t('modelCustomValue')
                  : t('modelAutoValue', [effectiveWindow.toLocaleString('en-US')])
              }
              htmlFor="ph-context-window"
            >
              <Input
                id="ph-context-window"
                value={contextWindow}
                onChange={(event) => setContextWindow(event.target.value)}
                placeholder={String(effectiveWindow)}
                inputMode="numeric"
                spellCheck={false}
                autoComplete="off"
              />
              <p className="mt-1.5 text-[12px] leading-relaxed text-ink-faint">
                {t('modelContextWindowHelp')}
              </p>
            </Field>

            <Field
              label={t('modelMaxOutputLabel')}
              hint={
                maxOutputTokens.trim()
                  ? t('modelCustomValue')
                  : t('modelAutoValue', [effectiveMaxOutput.toLocaleString('en-US')])
              }
              htmlFor="ph-max-output"
            >
              <Input
                id="ph-max-output"
                value={maxOutputTokens}
                onChange={(event) => setMaxOutputTokens(event.target.value)}
                placeholder={String(effectiveMaxOutput)}
                inputMode="numeric"
                spellCheck={false}
                autoComplete="off"
              />
              <p className="mt-1.5 text-[12px] leading-relaxed text-ink-faint">
                {t('modelMaxOutputHelp')}
              </p>
            </Field>
          </div>
        </details>

        <div className="flex items-start gap-2 rounded-[10px] bg-app px-3 py-2.5 text-[12px] leading-relaxed text-ink-soft">
          <ShieldCheck size={14} className="mt-0.5 flex-shrink-0 text-success" />
          <span>{t('modelPrivacyNote')}</span>
        </div>

        {error && (
          <p className="rounded-[10px] border border-danger/25 bg-danger/[0.05] px-3 py-2 text-[12px] text-danger">
            {error}
          </p>
        )}

        <Button type="submit" className="w-full">
          <KeyRound size={14} />
          {config ? t('modelSaveAndNewSession') : t('modelSaveConfig')}
        </Button>
      </form>
    </SettingsPanel>
  );
}
