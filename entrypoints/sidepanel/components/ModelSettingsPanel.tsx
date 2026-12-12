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
        {hint && <span className="text-[9.5px] font-normal text-ink-faint">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function ModelSettingsPanel({ config, onSave, onListModels }: ModelSettingsPanelProps) {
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
      setError('Base URL 需要以 http:// 或 https:// 开头。');
      return;
    }
    if (!isLikelyApiKey(apiKey)) {
      setError('API Key 看起来太短，请检查是否粘贴完整。');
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
      setError('Base URL 需要以 http:// 或 https:// 开头。');
      return;
    }
    if (!modelId.trim()) {
      setError('请选择模型，没有可选项时先获取模型列表。');
      return;
    }
    if (!isLikelyApiKey(apiKey)) {
      setError('API Key 看起来太短，请检查是否粘贴完整。');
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
        `上下文窗口要在 ${MIN_CONTEXT_WINDOW.toLocaleString('en-US')}–${MAX_CONTEXT_WINDOW.toLocaleString(
          'en-US',
        )} 之间的数字；不确定就留空，由 Pagehand 按模型名判断。`,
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
        `最大输出要在 ${MIN_MAX_OUTPUT.toLocaleString('en-US')}–${MAX_MAX_OUTPUT.toLocaleString(
          'en-US',
        )} 之间的数字；不确定就留空，由 Pagehand 按模型名判断。`,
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
          <h2 className="text-[11.5px] font-semibold text-ink">模型连接</h2>
          <p className="mt-0.5 text-[9px] leading-relaxed text-ink-soft">
            Bring your own key。密钥只保存在这台电脑的浏览器里。
          </p>
        </div>
        <KeyRound size={15} className="mt-0.5 flex-shrink-0 text-ink-faint" />
      </div>

      <form onSubmit={handleSubmit} className="space-y-3 px-3 py-3">
        <div>
          <span className="mb-1.5 block text-[10px] font-semibold text-ink">服务商</span>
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
                  <span className="block w-full text-[10px] font-semibold">{preset.label}</span>
                  <span className="mt-0.5 block w-full truncate text-[8.5px] font-normal text-ink-faint">
                    {preset.id === 'custom' ? '任意兼容端点' : preset.modelId}
                  </span>
                </Button>
              );
            })}
          </div>
        </div>

        <Field label="Base URL" hint="OpenAI 兼容端点" htmlFor="ph-base-url">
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

        <Field label="API Key" hint="只写本机" htmlFor="ph-api-key">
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
              placeholder={findPreset(presetId)?.keyHint ?? 'sk-...'}
              spellCheck={false}
              autoComplete="off"
            />
            <InputGroupAddon className="pl-0 pr-1.5">
              <InputGroupButton
                size="icon-sm"
                className="px-0"
                onClick={() => setShowKey((value) => !value)}
                aria-label={showKey ? '隐藏密钥' : '显示密钥'}
              >
                {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </InputGroupButton>
              <span className="h-4 w-px bg-line" />
              <InputGroupButton
                onClick={handleFetchModels}
                disabled={fetchingModels}
                aria-label="获取模型列表"
              >
                <RefreshCw size={12} className={fetchingModels ? 'animate-spin' : undefined} />
                {fetchingModels ? '获取中' : '获取模型'}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          {modelsError && (
            <p className="mt-1.5 rounded-xl border border-danger/25 bg-danger/[0.05] px-3 py-2 text-[10.5px] text-danger">
              {modelsError}
            </p>
          )}
        </Field>

        <Field
          label="模型"
          hint={models.length > 0 ? `已获取 ${models.length} 个` : '先获取模型列表'}
          htmlFor="ph-model-id"
        >
          <Select value={modelId} onValueChange={setModelId} disabled={modelOptions.length === 0}>
            <SelectTrigger id="ph-model-id" aria-label="选择模型">
              <SelectValue placeholder="暂无模型可选" />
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
            <Label>能力</Label>
            <span className="text-[9.5px] font-normal text-ink-faint">模型属性</span>
          </div>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-app p-1">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSupportsImages(false)}
              aria-pressed={!supportsImages}
              className={cn(
                'h-7 rounded-lg text-[9.5px]',
                !supportsImages ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft',
              )}
            >
              <Type size={12} />
              纯文本
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setSupportsImages(true)}
              aria-pressed={supportsImages}
              className={cn(
                'h-7 rounded-lg text-[9.5px]',
                supportsImages ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft',
              )}
            >
              <ImageIcon size={12} />
              支持图片
            </Button>
          </div>
          <p className="mt-1.5 text-[9px] leading-relaxed text-ink-faint">
            不确定就选纯文本；切换模型后请重新确认一次能力。
          </p>
        </div>

        <Field
          label="上下文窗口"
          hint={
            contextWindow.trim()
              ? '按填写值'
              : `自动：${effectiveWindow.toLocaleString('en-US')}（保守值）`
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
          <p className="mt-1.5 text-[9px] leading-relaxed text-ink-faint">
            模型单次请求最多能装多少 token，不是本轮的累计用量；128K 一般指
            131,072。它只决定什么时候压缩上下文，也不会让模型变强。留空按模型名给保守值（deepseek-v4
            / deepseek-flash 按 1,000,000，老款 deepseek 按 64,000），实际不同就填实际值。
          </p>
        </Field>

        <Field
          label="最大输出"
          hint={
            maxOutputTokens.trim()
              ? '按填写值'
              : `自动：${effectiveMaxOutput.toLocaleString('en-US')}（保守值）`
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
          <p className="mt-1.5 text-[9px] leading-relaxed text-ink-faint">
            模型单次回复最多能生成多少
            token，思考过程与正文共用这一份额度。太小会让回答说到一半就断、工具参数写不完；太大只是上限，不代表一定用满。留空按模型名给保守值（deepseek-v4
            / deepseek-flash 按 384,000，老款 deepseek 按
            65,536）。端点自己的上限更低时，填端点的值。
          </p>
        </Field>

        <div className="flex items-start gap-2 rounded-xl bg-app px-3 py-2.5 text-[10px] leading-relaxed text-ink-soft">
          <ShieldCheck size={14} className="mt-0.5 flex-shrink-0 text-success" />
          <span>Pagehand 不设服务器、不上报遥测。模型请求由扩展后台直接发往你填写的端点。</span>
        </div>

        {error && (
          <p className="rounded-xl border border-danger/25 bg-danger/[0.05] px-3 py-2 text-[10.5px] text-danger">
            {error}
          </p>
        )}

        <Button type="submit" className="w-full">
          <KeyRound size={14} />
          {config ? '保存并开始新会话' : '保存配置'}
        </Button>
      </form>
    </section>
  );
}
