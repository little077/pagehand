import {
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Type,
} from 'lucide-react';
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
    <section className="overflow-hidden rounded-[13px] border border-line bg-surface">
      <div className="flex items-start justify-between gap-3 border-b border-line px-3 py-2.5">
        <div>
          <h2 className="text-[13px] font-semibold text-ink">{t('modelPanelTitle')}</h2>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">{t('modelPanelDesc')}</p>
        </div>
        <KeyRound size={15} className="mt-0.5 flex-shrink-0 text-ink-faint" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-3 px-3 py-3">
        <div>
          <span className="mb-1.5 block text-[13px] font-semibold text-ink">
            {t('modelProviderLabel')}
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {PROVIDER_PRESETS.map((preset) => {
              const active = preset.id === presetId;
              return (
                <Button
                  key={preset.id}
                  type="button"
                  variant={active ? 'secondary' : 'outline'}
                  onClick={() => selectPreset(preset)}
                  className={cn(
                    'h-auto min-w-0 flex-col items-start gap-0 whitespace-normal px-2.5 py-2 text-left',
                    active && 'border-brand/45 bg-brand/[0.07] text-ink',
                  )}
                >
                  <span className="block w-full text-[13px] font-semibold">
                    {presetLabel(preset.id, preset.label)}
                  </span>
                  <span className="mt-0.5 block w-full truncate text-[12px] font-normal text-ink-faint">
                    {preset.id === 'custom' ? t('modelCustomEndpoint') : preset.modelId}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>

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

        <div>
          <div className="mb-1 flex items-baseline justify-between gap-2">
            <Label>{t('modelCapabilityLabel')}</Label>
            <span className="text-[12px] font-normal text-ink-faint">
              {t('modelCapabilityHint')}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-app p-1">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSupportsImages(false)}
              aria-pressed={!supportsImages}
              className={cn(
                'h-7 rounded-lg text-[12px]',
                !supportsImages ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft',
              )}
            >
              <Type size={12} />
              {t('modelTextOnly')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSupportsImages(true)}
              aria-pressed={supportsImages}
              className={cn(
                'h-7 rounded-lg text-[12px]',
                supportsImages ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft',
              )}
            >
              <ImageIcon size={12} />
              {t('modelSupportsImages')}
            </Button>
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-faint">
            {t('modelCapabilityNote')}
          </p>
        </div>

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

        <div className="flex items-start gap-2 rounded-xl bg-app px-3 py-2.5 text-[13px] leading-relaxed text-ink-soft">
          <ShieldCheck size={14} className="mt-0.5 flex-shrink-0 text-success" />
          <span>{t('modelPrivacyNote')}</span>
        </div>

        {error && (
          <p className="rounded-xl border border-danger/25 bg-danger/[0.05] px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        )}

        <Button type="submit" className="w-full">
          <KeyRound size={14} />
          {config ? t('modelSaveAndNewSession') : t('modelSaveConfig')}
        </Button>
      </form>
    </section>
  );
}
