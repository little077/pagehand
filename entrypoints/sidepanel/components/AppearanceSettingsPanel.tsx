import { Check, Eye, Globe, Palette, RotateCcw, Type } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import {
  CHAT_FONT_SCALE_MAX,
  CHAT_FONT_SCALE_MIN,
  CHAT_FONT_SCALE_STEP,
  DEFAULT_APPEARANCE,
  type FontPreset,
  type ThemePreference,
  toCssFontName,
} from '@/lib/config/appearance';
import {
  isLocalFontAccessSupported,
  loadLocalFontFamilies,
  queryLocalFontsAccess,
} from '@/lib/config/local-fonts';
import type { LanguagePref, UiSettings } from '@/lib/config/ui-settings';
import { cn } from '@/lib/utils';
import { useI18n } from '../lib/i18n';

interface AppearanceSettingsPanelProps {
  settings: UiSettings;
  onChange: (patch: Partial<UiSettings>) => void;
  onNotice?: (text: string) => void;
}

const MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

type FontLoad =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; families: string[] }
  | { status: 'empty' }
  | { status: 'needs-permission' }
  | { status: 'denied' }
  | { status: 'failed' };

function Card({
  title,
  description,
  icon,
  children,
}: {
  title?: string;
  description?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-[13px] border border-line bg-surface">
      {title && (
        <div className="flex items-start justify-between gap-3 border-b border-line px-3 py-2.5">
          <div>
            <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
            {description && (
              <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">{description}</p>
            )}
          </div>
          {icon && <span className="mt-0.5 flex-shrink-0 text-ink-faint">{icon}</span>}
        </div>
      )}
      <div className="space-y-3 px-3 py-3">{children}</div>
    </section>
  );
}

/**
 * 外观设置：主题、界面语言、界面字体（全局）、对话字号（只缩对话区）、实时预览。
 * 字体是全局的：设置页和对话一起换字族；字号只走 --ph-chat-scale，设置页微排版不动。
 */
export function AppearanceSettingsPanel({
  settings,
  onChange,
  onNotice,
}: AppearanceSettingsPanelProps) {
  const t = useI18n();
  const themeOptions: { value: ThemePreference; label: string; hint: string }[] = [
    { value: 'system', label: t('themeFollowSystem'), hint: t('themeFollowSystemHint') },
    { value: 'light', label: t('themeLight'), hint: t('themeLightHint') },
    { value: 'dark', label: t('themeDark'), hint: t('themeDarkHint') },
  ];
  const fontOptions: { value: FontPreset; label: string }[] = [
    { value: 'default', label: t('fontDefault') },
    { value: 'serif', label: t('fontSerif') },
    { value: 'mono', label: t('fontMono') },
    { value: 'custom', label: t('fontCustom') },
  ];
  const languageOptions: { value: LanguagePref; label: string; hint: string }[] = [
    { value: 'auto', label: t('langAuto'), hint: t('langAutoHint') },
    { value: 'zh-CN', label: t('langZh'), hint: t('langZhHint') },
    { value: 'en', label: t('langEn'), hint: t('langEnHint') },
  ];
  const [fontsOpen, setFontsOpen] = useState(false);
  const [fontQuery, setFontQuery] = useState('');
  const [fontLoad, setFontLoad] = useState<FontLoad>({ status: 'idle' });
  const fontsSupported = isLocalFontAccessSupported();
  const fontChoices = fontOptions.filter(
    (option) => option.value !== 'custom' || fontsSupported || settings.fontPreset === 'custom',
  );

  async function loadFonts(): Promise<void> {
    setFontLoad({ status: 'loading' });
    const access = await queryLocalFontsAccess();
    if (access === 'prompt') {
      setFontLoad({ status: 'needs-permission' });
      return;
    }
    if (access === 'denied') {
      setFontLoad({ status: 'denied' });
      return;
    }
    try {
      const families = await loadLocalFontFamilies();
      setFontLoad(families.length > 0 ? { status: 'ready', families } : { status: 'empty' });
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setFontLoad({ status: 'needs-permission' });
      } else {
        setFontLoad({ status: 'failed' });
      }
    }
  }

  function toggleFontPicker(): void {
    if (fontsOpen) {
      setFontsOpen(false);
      return;
    }
    setFontsOpen(true);
    void loadFonts();
  }

  function openFontPermissionPage(): void {
    void browser.tabs.create({ url: `${browser.runtime.getURL('/permission.html')}?target=fonts` });
  }

  function pickTheme(value: ThemePreference): void {
    if (value === settings.theme) return;
    onChange({ theme: value });
    onNotice?.(t('noticeThemeUpdated'));
  }

  function pickLanguage(value: LanguagePref): void {
    if (value === settings.language) return;
    onChange({ language: value });
    onNotice?.(t('noticeLanguageUpdated'));
  }

  function pickFontPreset(value: FontPreset): void {
    if (value === settings.fontPreset) return;
    onChange({ fontPreset: value });
    if (value !== 'custom') setFontsOpen(false);
    onNotice?.(t('noticeFontUpdated'));
  }

  function pickFont(family: string): void {
    onChange({ fontPreset: 'custom', customFontName: family });
    onNotice?.(t('noticeFontSwitched', [family]));
  }

  function resetAppearance(): void {
    onChange({ ...DEFAULT_APPEARANCE, language: settings.language });
    setFontsOpen(false);
    onNotice?.(t('noticeAppearanceReset'));
  }

  const glyphFont = (preset: FontPreset): string => {
    if (preset === 'serif') return 'var(--font-serif)';
    if (preset === 'mono') return MONO_STACK;
    if (preset === 'custom' && settings.customFontName) {
      return `${toCssFontName(settings.customFontName)}, var(--font-sans)`;
    }
    return 'var(--font-sans)';
  };

  const filteredFamilies =
    fontLoad.status === 'ready'
      ? fontLoad.families.filter((family) => {
          const query = fontQuery.trim().toLowerCase();
          return !query || family.toLowerCase().includes(query);
        })
      : [];

  return (
    <div className="space-y-3">
      <Card
        title={t('appearanceThemeTitle')}
        description={t('appearanceThemeDesc')}
        icon={<Palette size={15} />}
      >
        <div className="grid grid-cols-3 gap-1.5">
          {themeOptions.map((option) => {
            const active = option.value === settings.theme;
            return (
              <Button
                key={option.value}
                type="button"
                variant={active ? 'secondary' : 'outline'}
                aria-pressed={active}
                onClick={() => pickTheme(option.value)}
                className={cn(
                  'h-auto min-w-0 flex-col gap-0 whitespace-normal py-[7px]',
                  active && 'border-brand/45 bg-brand/[0.07] text-ink',
                )}
              >
                <span className="text-[13px] font-semibold">{option.label}</span>
                <span className="mt-0.5 text-[12px] font-normal text-ink-faint">{option.hint}</span>
              </Button>
            );
          })}
        </div>
      </Card>

      <Card
        title={t('appearanceLanguageTitle')}
        description={t('appearanceLanguageDesc')}
        icon={<Globe size={15} />}
      >
        <div className="grid grid-cols-3 gap-1.5">
          {languageOptions.map((option) => {
            const active = option.value === settings.language;
            return (
              <Button
                key={option.value}
                type="button"
                variant={active ? 'secondary' : 'outline'}
                aria-pressed={active}
                onClick={() => pickLanguage(option.value)}
                className={cn(
                  'h-auto min-w-0 flex-col gap-0 whitespace-normal py-[7px]',
                  active && 'border-brand/45 bg-brand/[0.07] text-ink',
                )}
              >
                <span className="text-[13px] font-semibold">{option.label}</span>
                <span className="mt-0.5 text-[12px] font-normal text-ink-faint">{option.hint}</span>
              </Button>
            );
          })}
        </div>
      </Card>

      <Card
        title={t('appearanceFontTitle')}
        description={t('appearanceFontDesc')}
        icon={<Type size={15} />}
      >
        <div className="grid grid-cols-4 gap-1.5">
          {fontChoices.map((option) => {
            const active = option.value === settings.fontPreset;
            const disabled = option.value === 'custom' && !fontsSupported;
            return (
              <Button
                key={option.value}
                type="button"
                variant={active ? 'secondary' : 'outline'}
                aria-pressed={active}
                disabled={disabled}
                onClick={() => pickFontPreset(option.value)}
                className={cn(
                  'h-auto min-w-0 flex-col gap-0 whitespace-normal px-1 py-[7px]',
                  active && 'border-brand/45 bg-brand/[0.07] text-ink',
                )}
              >
                <span
                  className="text-[15px] leading-tight text-ink"
                  style={{ fontFamily: glyphFont(option.value) }}
                >
                  Aa
                </span>
                <span className="mt-1 text-[12px] font-medium text-ink-soft">{option.label}</span>
              </Button>
            );
          })}
        </div>
        {!fontsSupported && (
          <p className="text-[12px] leading-relaxed text-ink-faint">{t('fontUnsupportedHint')}</p>
        )}
        {settings.fontPreset === 'custom' && fontsSupported && (
          <div className="space-y-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-expanded={fontsOpen}
              onClick={toggleFontPicker}
            >
              <Type size={12} />
              {settings.customFontName || t('fontPickLocal')}
            </Button>
            {fontsOpen && (
              <div className="space-y-1.5 rounded-lg border border-line bg-app p-2">
                <Input
                  aria-label={t('fontSearchAria')}
                  placeholder={t('fontSearchPlaceholder')}
                  value={fontQuery}
                  onChange={(event) => setFontQuery(event.target.value)}
                />
                {fontLoad.status === 'loading' && (
                  <p className="px-1 py-2 text-[12px] text-ink-soft">{t('fontLoading')}</p>
                )}
                {fontLoad.status === 'needs-permission' && (
                  <div className="space-y-1.5 px-1 py-1">
                    <p className="text-[12px] leading-relaxed text-ink-soft">
                      {t('fontNeedsPermission')}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={openFontPermissionPage}
                      >
                        {t('fontOpenPermissionPage')}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void loadFonts()}
                      >
                        {t('fontReload')}
                      </Button>
                    </div>
                  </div>
                )}
                {fontLoad.status === 'denied' && (
                  <div className="space-y-1.5 px-1 py-1">
                    <p className="text-[12px] leading-relaxed text-ink-soft">{t('fontDenied')}</p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void loadFonts()}
                    >
                      {t('fontReload')}
                    </Button>
                  </div>
                )}
                {fontLoad.status === 'failed' && (
                  <div className="space-y-1.5 px-1 py-1">
                    <p className="text-[12px] leading-relaxed text-ink-soft">{t('fontFailed')}</p>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void loadFonts()}
                    >
                      {t('fontRetry')}
                    </Button>
                  </div>
                )}
                {fontLoad.status === 'empty' && (
                  <p className="px-1 py-2 text-[12px] text-ink-soft">{t('fontNoneFound')}</p>
                )}
                {fontLoad.status === 'ready' &&
                  (filteredFamilies.length === 0 ? (
                    <p className="px-1 py-2 text-[12px] text-ink-soft">{t('fontNoMatch')}</p>
                  ) : (
                    <ul className="max-h-[168px] space-y-0.5 overflow-y-auto">
                      {filteredFamilies.map((family) => {
                        const active = settings.customFontName === family;
                        return (
                          <li key={family}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => pickFont(family)}
                              className={cn(
                                'h-auto w-full justify-between gap-2 px-2 py-1.5 text-[13px] font-normal',
                                active ? 'bg-brand/[0.07] text-ink' : 'text-ink-soft',
                              )}
                              style={{ fontFamily: `${toCssFontName(family)}, var(--font-sans)` }}
                            >
                              <span className="min-w-0 truncate">{family}</span>
                              {active && <Check size={12} className="flex-shrink-0 text-brand" />}
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                  ))}
              </div>
            )}
          </div>
        )}
      </Card>

      <Card title={t('appearanceChatFontTitle')} description={t('appearanceChatFontDesc')}>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[13px] text-ink-soft">{t('appearanceChatFontScale')}</span>
            <span className="text-[12px] font-semibold tabular-nums text-ink">
              {settings.chatFontScale}%
            </span>
          </div>
          <Slider
            aria-label={t('appearanceChatFontTitle')}
            aria-valuetext={`${settings.chatFontScale}%`}
            min={CHAT_FONT_SCALE_MIN}
            max={CHAT_FONT_SCALE_MAX}
            step={CHAT_FONT_SCALE_STEP}
            value={settings.chatFontScale}
            onValueChange={(value) => onChange({ chatFontScale: value })}
          />
          <div className="flex justify-between text-[12px] text-ink-faint">
            <span>{CHAT_FONT_SCALE_MIN}%</span>
            <span>100%</span>
            <span>{CHAT_FONT_SCALE_MAX}%</span>
          </div>
        </div>
      </Card>

      <Card
        title={t('appearancePreviewTitle')}
        description={t('appearancePreviewDesc')}
        icon={<Eye size={15} />}
      >
        <div className="rounded-xl border border-line bg-app p-3">
          <div className="flex justify-end">
            <div className="ph-chat-bubble max-w-[86%] rounded-[16px] rounded-br-[4px] bg-bubble px-3.5 py-2.5 text-ink">
              {t('previewUserMessage')}
            </div>
          </div>
          <div className="ph-markdown mt-3">
            <h4>{t('previewHeading')}</h4>
            <p>{t('previewParagraph')}</p>
            <ul>
              <li>{t('previewBulletOne')}</li>
              <li>{t('previewBulletTwo')}</li>
            </ul>
            <pre>
              <code>{t('previewCode')}</code>
            </pre>
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[13px] font-medium text-ink">{t('appearanceResetTitle')}</div>
            <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
              {t('appearanceResetDesc')}
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={resetAppearance}>
            <RotateCcw size={13} />
            {t('appearanceResetButton')}
          </Button>
        </div>
      </Card>
    </div>
  );
}
