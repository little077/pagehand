import { Check, Eye, RotateCcw, Type } from 'lucide-react';
import { useState } from 'react';
import { browser } from 'wxt/browser';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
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
import { SettingsPanel, SettingsRow, settingsSelectTriggerClass } from './SettingsLayout';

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
  const themeOptions: { value: ThemePreference; label: string }[] = [
    { value: 'system', label: t('themeFollowSystem') },
    { value: 'light', label: t('themeLight') },
    { value: 'dark', label: t('themeDark') },
  ];
  const fontOptions: { value: FontPreset; label: string }[] = [
    { value: 'default', label: t('fontDefault') },
    { value: 'serif', label: t('fontSerif') },
    { value: 'mono', label: t('fontMono') },
    { value: 'custom', label: t('fontCustom') },
  ];
  const languageOptions: { value: LanguagePref; label: string }[] = [
    { value: 'auto', label: t('langAuto') },
    { value: 'zh-CN', label: t('langZh') },
    { value: 'en', label: t('langEn') },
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

  const customFontOpen = settings.fontPreset === 'custom' && fontsSupported;

  return (
    <div className="space-y-3">
      <SettingsPanel divided>
        <SettingsRow title={t('appearanceThemeTitle')} help={t('appearanceThemeDesc')}>
          <Select
            value={settings.theme}
            onValueChange={(value) => pickTheme(value as ThemePreference)}
          >
            <SelectTrigger
              aria-label={t('appearanceThemeTitle')}
              className={settingsSelectTriggerClass}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {themeOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>

        <SettingsRow title={t('appearanceLanguageTitle')} help={t('appearanceLanguageDesc')}>
          <Select
            value={settings.language}
            onValueChange={(value) => pickLanguage(value as LanguagePref)}
          >
            <SelectTrigger
              aria-label={t('appearanceLanguageTitle')}
              className={cn(settingsSelectTriggerClass, 'min-w-[116px]')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {languageOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>

        <SettingsRow
          title={t('appearanceFontTitle')}
          help={
            <>
              {t('appearanceFontDesc')}
              {!fontsSupported && ` ${t('fontUnsupportedHint')}`}
            </>
          }
          className={cn(customFontOpen && 'pb-2')}
        >
          <Select
            value={settings.fontPreset}
            onValueChange={(value) => pickFontPreset(value as FontPreset)}
          >
            <SelectTrigger
              aria-label={t('appearanceFontTitle')}
              className={settingsSelectTriggerClass}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {fontChoices.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  <span style={{ fontFamily: glyphFont(option.value) }}>{option.label}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingsRow>

        {customFontOpen && (
          <div className="px-3.5 pb-3">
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
              <div className="mt-2 space-y-1.5 rounded-[10px] border border-line bg-app p-2">
                <Input
                  aria-label={t('fontSearchAria')}
                  placeholder={t('fontSearchPlaceholder')}
                  value={fontQuery}
                  onChange={(event) => setFontQuery(event.target.value)}
                  className="h-8 text-[12px]"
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
      </SettingsPanel>

      <SettingsPanel>
        <SettingsRow
          stacked
          title={t('appearanceChatFontTitle')}
          help={t('appearanceChatFontDesc')}
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[12px] text-ink-soft">{t('appearanceChatFontScale')}</span>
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
        </SettingsRow>
      </SettingsPanel>

      <SettingsPanel
        title={t('appearancePreviewTitle')}
        description={t('appearancePreviewDesc')}
        icon={<Eye size={15} />}
      >
        <div className="px-3.5 py-3">
          <div className="rounded-[10px] border border-line bg-app p-3">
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
        </div>
      </SettingsPanel>

      <SettingsPanel>
        <SettingsRow title={t('appearanceResetTitle')} help={t('appearanceResetDesc')}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-[12px]"
            onClick={resetAppearance}
          >
            <RotateCcw size={13} />
            {t('appearanceResetButton')}
          </Button>
        </SettingsRow>
      </SettingsPanel>
    </div>
  );
}
