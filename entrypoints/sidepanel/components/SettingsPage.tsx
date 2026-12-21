import {
  ArrowLeft,
  Check,
  ExternalLink,
  Info,
  KeyRound,
  Lock,
  Palette,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash,
  Wrench,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import type { GrantKey } from '@/lib/agent/grants';
import {
  DEFAULT_SEARCH_SETTINGS,
  loadSearchSettings,
  type SearchSettings,
  saveSearchSettings,
} from '@/lib/config/search';
import {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_UI_SETTINGS,
  ITERATION_LIMIT_MAX,
  ITERATION_LIMIT_MIN,
  type StartupView,
  type UiSettings,
} from '@/lib/config/ui-settings';
import type { MemoryView, ProviderConfig, SkillView } from '@/lib/ipc/protocol';
import type { MemoryLogEntry } from '@/lib/memory/types';
import type { ProfileMeta, ProfileRecord } from '@/lib/profile/types';
import { cn } from '@/lib/utils';
import { t, useI18n } from '../lib/i18n';
import { openAllVfsPage } from '../lib/open-vfs';
import { AboutSettingsPanel } from './AboutSettingsPanel';
import { AppearanceSettingsPanel } from './AppearanceSettingsPanel';
import { BrowserPermissionsPanel } from './BrowserPermissionsPanel';
import { type MemoryDraftInput, MemorySettingsPanel } from './MemorySettingsPanel';
import { ModelSettingsPanel } from './ModelSettingsPanel';
import { ProfileSettingsPanel } from './ProfileSettingsPanel';
import { SearchSettingsPanel } from './SearchSettingsPanel';
import { type SkillDraftInput, SkillSettingsPanel } from './SkillSettingsPanel';

type SectionId = 'connection' | 'appearance' | 'knowledge' | 'safety' | 'about';

interface SkillPanelProps {
  skills: SkillView[];
  skillsLoading: boolean;
  skillDetail: (SkillView & { body: string }) | null;
  skillDetailLoading: boolean;
  skillSavedTick: number;
  skillError: string | null;
  onRefreshSkills: () => void;
  onReadSkill: (name: string) => void;
  onSaveSkill: (input: SkillDraftInput) => void;
  onToggleSkill: (name: string, enabled: boolean) => void;
  onDeleteSkill: (name: string) => void;
}

interface MemoryPanelProps {
  memories: MemoryView[];
  memoriesLoading: boolean;
  memorySavedTick: number;
  memoryError: string | null;
  memoryLogs: MemoryLogEntry[];
  memoryNotice: string | null;
  memoryOrganizing: boolean;
  onOrganizeMemories: () => void;
  onRefreshMemories: () => void;
  onSaveMemory: (input: MemoryDraftInput) => void;
  onDeleteMemory: (id: string) => void;
  onToggleMemory: (id: string, patch: { pinned?: boolean; enabled?: boolean }) => void;
  onClearMemories: () => void;
}

interface ProfilePanelProps {
  profiles: ProfileMeta[];
  profilesLoading: boolean;
  profileDetail: ProfileRecord | null;
  profileDetailLoading: boolean;
  profileError: string | null;
  onRefreshProfiles: () => void;
  onReadProfile: (name: string) => void;
  onDeleteProfile: (name: string) => void;
}

interface SettingsPageProps extends SkillPanelProps, MemoryPanelProps, ProfilePanelProps {
  config: ProviderConfig | null;
  grants: GrantKey[];
  uiSettings: UiSettings | null;
  onClose: () => void;
  onSaveConfig: (config: ProviderConfig) => void;
  onListModels: (baseUrl: string, apiKey: string) => Promise<string[]>;
  onRevokeGrant: (key: GrantKey) => void;
  onSaveUiSettings: (settings: UiSettings) => void;
  onClearLocalData: () => void;
}

function PageHead({
  kicker,
  title,
  description,
}: {
  kicker: string;
  title: string;
  description: string;
}) {
  return (
    <div className="mb-3.5">
      <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-brand-strong">
        <span className="size-1.5 rounded-full bg-success" />
        {kicker}
      </div>
      <h1 className="font-serif text-[19px] font-semibold leading-tight tracking-tight text-ink">
        {title}
      </h1>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">{description}</p>
    </div>
  );
}

function SectionHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="mt-5 mb-2">
      <h2 className="text-[14px] font-semibold text-ink">{title}</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">{description}</p>
    </div>
  );
}

function Panel({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-[13px] border border-line bg-surface">
      <div className="flex items-start justify-between gap-3 border-b border-line px-3 py-2.5">
        <div>
          <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
          {description && (
            <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">{description}</p>
          )}
        </div>
        {icon && <span className="mt-0.5 flex-shrink-0 text-ink-faint">{icon}</span>}
      </div>
      <div className="divide-y divide-line px-3">{children}</div>
    </section>
  );
}

function Row({
  name,
  help,
  stacked = false,
  children,
}: {
  name: string;
  help?: string;
  stacked?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'py-[11px]',
        stacked ? 'space-y-2.5' : 'flex items-center justify-between gap-3',
      )}
    >
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{name}</div>
        {help && <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">{help}</p>}
      </div>
      <div className={cn('flex items-center gap-2', !stacked && 'flex-shrink-0')}>{children}</div>
    </div>
  );
}

function Boundary({ title, help }: { title: string; help: string }) {
  return (
    <div className="flex items-start justify-between gap-3 py-[11px]">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{title}</div>
        <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">{help}</p>
      </div>
      <Lock size={14} className="mt-0.5 flex-shrink-0 text-success" />
    </div>
  );
}

export function SettingsPage({
  config,
  grants,
  uiSettings,
  skills,
  skillsLoading,
  skillDetail,
  skillDetailLoading,
  skillSavedTick,
  skillError,
  onRefreshSkills,
  onReadSkill,
  onSaveSkill,
  onToggleSkill,
  onDeleteSkill,
  profiles,
  profilesLoading,
  profileDetail,
  profileDetailLoading,
  profileError,
  onRefreshProfiles,
  onReadProfile,
  onDeleteProfile,
  memories,
  memoriesLoading,
  memorySavedTick,
  memoryError,
  memoryLogs,
  memoryNotice,
  memoryOrganizing,
  onOrganizeMemories,
  onRefreshMemories,
  onSaveMemory,
  onDeleteMemory,
  onToggleMemory,
  onClearMemories,
  onClose,
  onSaveConfig,
  onListModels,
  onRevokeGrant,
  onSaveUiSettings,
  onClearLocalData,
}: SettingsPageProps) {
  useI18n();
  const sections: { id: SectionId; label: string; icon: typeof SlidersHorizontal }[] = [
    { id: 'connection', label: t('settingsSectionConnection'), icon: KeyRound },
    { id: 'appearance', label: t('settingsSectionAppearance'), icon: Palette },
    { id: 'knowledge', label: t('settingsSectionKnowledge'), icon: Sparkles },
    { id: 'safety', label: t('settingsSectionSafety'), icon: ShieldCheck },
    { id: 'about', label: t('settingsSectionAbout'), icon: Info },
  ];
  const startupOptions: { value: StartupView; label: string; hint: string }[] = [
    { value: 'resume', label: t('settingsStartupResume'), hint: t('settingsStartupResumeHint') },
    { value: 'new', label: t('settingsStartupNew'), hint: t('settingsStartupNewHint') },
    { value: 'history', label: t('settingsStartupHistory'), hint: t('settingsStartupHistoryHint') },
  ];
  const toolLabels: Record<string, string> = {
    read_tab: t('settingsToolReadTab'),
    interact: t('settingsToolInteract'),
    tab: t('settingsToolTab'),
    screenshot: t('settingsToolScreenshot'),
    pdf: t('settingsToolPdf'),
  };
  const [section, setSection] = useState<SectionId>('connection');
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const version = browser.runtime.getManifest().version;
  const startupView = uiSettings?.startupView ?? DEFAULT_UI_SETTINGS.startupView;
  const memoryEnabled = uiSettings?.memoryEnabled ?? DEFAULT_UI_SETTINGS.memoryEnabled;
  const iterationLimitEnabled =
    uiSettings?.iterationLimitEnabled ?? DEFAULT_UI_SETTINGS.iterationLimitEnabled;
  const maxIterations = uiSettings?.maxIterations ?? DEFAULT_UI_SETTINGS.maxIterations;
  const memoryAutoExtract = uiSettings?.memoryAutoExtract ?? DEFAULT_UI_SETTINGS.memoryAutoExtract;
  const [maxIterDraft, setMaxIterDraft] = useState(String(maxIterations));
  const [search, setSearch] = useState<SearchSettings>(DEFAULT_SEARCH_SETTINGS);

  useEffect(() => {
    setMaxIterDraft(String(maxIterations));
  }, [maxIterations]);

  useEffect(() => {
    let alive = true;
    void loadSearchSettings().then((next) => {
      if (alive) setSearch(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  function updateSearch(patch: Partial<SearchSettings>) {
    const next = { ...search, ...patch };
    setSearch(next);
    void saveSearchSettings(next);
    setNotice(t('noticeSearchUpdated'));
  }

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !confirmClear) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmClear, onClose]);

  function openSection(id: SectionId) {
    setSection(id);
    mainRef.current?.scrollTo({ top: 0 });
  }

  function selectStartup(value: StartupView) {
    if (value === startupView) return;
    onSaveUiSettings({ ...(uiSettings ?? DEFAULT_UI_SETTINGS), startupView: value });
    setNotice(t('noticeStartupUpdated'));
  }

  function revokeGrant(key: GrantKey) {
    onRevokeGrant(key);
    setNotice(t('noticeGrantRevoked', [key.origin]));
  }

  function clearLocalData() {
    onClearLocalData();
    setConfirmClear(false);
    setNotice(t('noticeLocalDataCleared'));
  }

  function resetPreferences() {
    const current = uiSettings ?? DEFAULT_UI_SETTINGS;
    onSaveUiSettings({
      ...DEFAULT_UI_SETTINGS,
      memoryEnabled: current.memoryEnabled,
      theme: current.theme,
      language: current.language,
      fontPreset: current.fontPreset,
      customFontName: current.customFontName,
      chatFontScale: current.chatFontScale,
    });
    setNotice(t('noticePrefsReset'));
  }

  function toggleIterationLimit(enabled: boolean) {
    onSaveUiSettings({ ...(uiSettings ?? DEFAULT_UI_SETTINGS), iterationLimitEnabled: enabled });
    setNotice(
      enabled ? t('noticeIterationLimitOn', [String(maxIterations)]) : t('noticeIterationLimitOff'),
    );
  }

  function commitMaxIterations() {
    const parsed = Number.parseInt(maxIterDraft, 10);
    const value = Number.isFinite(parsed)
      ? Math.min(ITERATION_LIMIT_MAX, Math.max(ITERATION_LIMIT_MIN, parsed))
      : DEFAULT_MAX_ITERATIONS;
    setMaxIterDraft(String(value));
    if (value === maxIterations) return;
    onSaveUiSettings({ ...(uiSettings ?? DEFAULT_UI_SETTINGS), maxIterations: value });
    setNotice(t('noticeMaxIterations', [String(value)]));
  }

  function toggleMemoryAutoExtract(enabled: boolean) {
    onSaveUiSettings({ ...(uiSettings ?? DEFAULT_UI_SETTINGS), memoryAutoExtract: enabled });
    setNotice(enabled ? t('noticeAutoExtractOn') : t('noticeAutoExtractOff'));
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-app text-ink">
      <header className="flex-shrink-0 border-b border-line bg-app/[0.96] backdrop-blur">
        <div className="flex items-center gap-2.5 px-3.5 py-2.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label={t('settingsBackToChat')}
            title={t('settingsBackToChat')}
            className="size-8 rounded-[10px]"
          >
            <ArrowLeft size={16} />
          </Button>
          <div className="min-w-0 flex-1">
            <h2 className="font-serif text-[16px] font-semibold leading-none tracking-tight text-ink">
              {t('settingsTitle')}
            </h2>
            <p className="mt-1 text-[13px] leading-none text-ink-soft">{t('settingsSubtitle')}</p>
          </div>
          <span className="rounded-full border border-line bg-app px-1.5 py-px text-[12px] font-medium text-ink-soft">
            {t('settingsBrandBadge')}
          </span>
        </div>
        <nav
          className="flex gap-1 overflow-x-auto px-3 pb-2.5"
          aria-label={t('settingsNavAriaLabel')}
        >
          {sections.map(({ id, label, icon: Icon }) => {
            const active = id === section;
            return (
              <Button
                key={id}
                type="button"
                variant="ghost"
                onClick={() => openSection(id)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'h-8 flex-shrink-0 gap-1 rounded-full border px-2.5 text-[12px]',
                  active
                    ? 'border-brand/[0.28] bg-brand/[0.07] font-semibold text-brand-strong'
                    : 'border-transparent text-ink-soft',
                )}
              >
                <Icon size={14} />
                {label}
              </Button>
            );
          })}
        </nav>
      </header>

      <main
        ref={mainRef}
        className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-[13px] py-[13px] pb-4"
      >
        {section === 'connection' && (
          <>
            <PageHead
              kicker={t('settingsConnectionKicker')}
              title={t('settingsConnectionTitle')}
              description={t('settingsConnectionDesc')}
            />
            <ModelSettingsPanel config={config} onSave={onSaveConfig} onListModels={onListModels} />
          </>
        )}

        {section === 'connection' && (
          <>
            <SectionHeading
              title={t('settingsPrefsHeading')}
              description={t('settingsPrefsDesc')}
            />
            <Panel
              title={t('settingsStartupPanelTitle')}
              description={t('settingsStartupPanelDesc')}
              icon={<SlidersHorizontal size={15} />}
            >
              <Row stacked name={t('settingsStartupRowName')} help={t('settingsStartupRowHelp')}>
                <div className="grid w-full grid-cols-3 gap-1.5">
                  {startupOptions.map((option) => {
                    const active = option.value === startupView;
                    return (
                      <Button
                        key={option.value}
                        type="button"
                        variant={active ? 'secondary' : 'outline'}
                        aria-pressed={active}
                        onClick={() => selectStartup(option.value)}
                        className={cn(
                          'h-auto min-w-0 flex-col gap-0 whitespace-normal py-[7px]',
                          active && 'border-brand/45 bg-brand/[0.07] text-ink',
                        )}
                      >
                        <span className="text-[13px] font-semibold">{option.label}</span>
                        <span className="mt-0.5 text-[12px] font-normal text-ink-faint">
                          {option.hint}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </Row>
              <Row stacked name={t('settingsConfirmRowName')} help={t('settingsConfirmRowHelp')}>
                <div className="w-full space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-success">
                      <Lock size={10} />
                      {t('settingsConfirmAlwaysOn')}
                    </span>
                    <Switch label={t('settingsConfirmSwitchLabel')} checked disabled />
                  </div>
                  <p className="text-[13px] leading-relaxed text-ink-soft">
                    {t('settingsConfirmExplanation')}
                  </p>
                </div>
              </Row>
            </Panel>
            <details className="rounded-[13px] border border-line bg-surface">
              <summary className="cursor-pointer px-3 py-3 text-[13px] font-semibold text-ink">
                {t('settingsAdvancedSummary')}
              </summary>
              <Panel
                title={t('settingsGuardrailPanelTitle')}
                description={t('settingsGuardrailPanelDesc')}
                icon={<ShieldCheck size={15} />}
              >
                <Row
                  stacked
                  name={t('settingsIterationRowName')}
                  help={t('settingsIterationRowHelp')}
                >
                  <div className="w-full space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-ink-soft">
                        {iterationLimitEnabled
                          ? t('settingsIterationStatusOn')
                          : t('settingsIterationStatusOff')}
                      </span>
                      <Switch
                        label={t('settingsIterationSwitchLabel')}
                        checked={iterationLimitEnabled}
                        onCheckedChange={toggleIterationLimit}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] text-ink-soft">
                        {t('settingsIterationMaxPrefix')}
                      </span>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={ITERATION_LIMIT_MIN}
                        max={ITERATION_LIMIT_MAX}
                        step={1}
                        aria-label={t('settingsIterationMaxAria')}
                        value={maxIterDraft}
                        disabled={!iterationLimitEnabled}
                        onChange={(event) => setMaxIterDraft(event.target.value)}
                        onBlur={commitMaxIterations}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                        className="h-8 w-[74px] text-center tabular-nums"
                      />
                      <span className="text-[13px] text-ink-soft">
                        {t('settingsIterationMaxSuffix', [
                          String(ITERATION_LIMIT_MIN),
                          String(ITERATION_LIMIT_MAX),
                          String(DEFAULT_MAX_ITERATIONS),
                        ])}
                      </span>
                    </div>
                    <p className="text-[12px] leading-relaxed text-ink-faint">
                      {t('settingsIterationFootnote')}
                    </p>
                  </div>
                </Row>
              </Panel>
            </details>
            <Panel
              title={t('settingsSearchPanelTitle')}
              description={t('settingsSearchPanelDesc')}
              icon={<Search size={15} />}
            >
              <div className="py-[11px]">
                <SearchSettingsPanel settings={search} onUpdate={updateSearch} />
              </div>
            </Panel>
          </>
        )}

        {section === 'appearance' && (
          <>
            <PageHead
              kicker={t('settingsAppearanceKicker')}
              title={t('settingsAppearanceTitle')}
              description={t('settingsAppearanceDesc')}
            />
            <AppearanceSettingsPanel
              settings={uiSettings ?? DEFAULT_UI_SETTINGS}
              onChange={(patch) =>
                onSaveUiSettings({ ...(uiSettings ?? DEFAULT_UI_SETTINGS), ...patch })
              }
              onNotice={setNotice}
            />
          </>
        )}

        {section === 'knowledge' && (
          <>
            <PageHead
              kicker={t('settingsSkillKicker')}
              title={t('settingsSkillTitle')}
              description={t('settingsSkillDesc')}
            />
            <SkillSettingsPanel
              skills={skills}
              loading={skillsLoading}
              detail={skillDetail}
              detailLoading={skillDetailLoading}
              savedTick={skillSavedTick}
              error={skillError}
              onRefresh={onRefreshSkills}
              onRead={onReadSkill}
              onSave={onSaveSkill}
              onToggle={onToggleSkill}
              onDelete={onDeleteSkill}
            />
          </>
        )}

        {section === 'knowledge' && (
          <>
            <SectionHeading
              title={t('settingsProfileHeading')}
              description={t('settingsProfileDesc')}
            />
            <ProfileSettingsPanel
              profiles={profiles}
              loading={profilesLoading}
              detail={profileDetail}
              detailLoading={profileDetailLoading}
              error={profileError}
              onRefresh={onRefreshProfiles}
              onRead={onReadProfile}
              onDelete={onDeleteProfile}
            />
          </>
        )}

        {section === 'knowledge' && (
          <>
            <SectionHeading
              title={t('settingsMemoryHeading')}
              description={t('settingsMemoryDesc')}
            />
            <MemorySettingsPanel
              memories={memories}
              loading={memoriesLoading}
              savedTick={memorySavedTick}
              error={memoryError}
              memoryEnabled={memoryEnabled}
              onToggleMemoryEnabled={(enabled) => {
                onSaveUiSettings({
                  ...(uiSettings ?? DEFAULT_UI_SETTINGS),
                  memoryEnabled: enabled,
                });
                setNotice(enabled ? t('noticeMemoryOn') : t('noticeMemoryOff'));
              }}
              logs={memoryLogs}
              notice={memoryNotice}
              organizing={memoryOrganizing}
              onOrganize={onOrganizeMemories}
              onRefresh={onRefreshMemories}
              onSave={onSaveMemory}
              onDelete={onDeleteMemory}
              onToggle={onToggleMemory}
              onClear={onClearMemories}
            />
            <Panel title={t('settingsMemoryOrganizePanelTitle')}>
              <Row
                stacked
                name={t('settingsAutoExtractRowName')}
                help={t('settingsAutoExtractRowHelp')}
              >
                <div className="flex w-full items-center justify-between gap-3">
                  <span className="text-[12px] text-ink-soft">
                    {!memoryEnabled
                      ? t('settingsAutoExtractNeedMemory')
                      : memoryAutoExtract
                        ? t('settingsAutoExtractStatusOn')
                        : t('settingsAutoExtractStatusOff')}
                  </span>
                  <Switch
                    label={t('settingsAutoExtractSwitchLabel')}
                    checked={memoryAutoExtract}
                    disabled={!memoryEnabled}
                    onCheckedChange={toggleMemoryAutoExtract}
                  />
                </div>
              </Row>
            </Panel>
          </>
        )}

        {section === 'safety' && (
          <>
            <PageHead
              kicker={t('settingsPermissionsKicker')}
              title={t('settingsPermissionsTitle')}
              description={t('settingsPermissionsDesc')}
            />
            <BrowserPermissionsPanel />
          </>
        )}

        {section === 'safety' && (
          <>
            <SectionHeading
              title={t('settingsFilesHeading')}
              description={t('settingsFilesDesc')}
            />
            <Button
              variant="outline"
              className="h-10 w-full justify-start gap-2 px-3 text-[13px]"
              onClick={openAllVfsPage}
            >
              <ExternalLink size={13} />
              {t('settingsOpenFilesPage')}
            </Button>
          </>
        )}

        {section === 'safety' && (
          <>
            <SectionHeading
              title={t('settingsGrantsHeading')}
              description={t('settingsGrantsDesc')}
            />
            <Panel
              title={t('settingsGrantsPanelTitle')}
              description={t('settingsGrantsPanelDesc')}
              icon={<ShieldCheck size={15} />}
            >
              {grants.length === 0 ? (
                <p className="py-4 text-[13px] leading-relaxed text-ink-soft">
                  {t('settingsGrantsEmpty')}
                </p>
              ) : (
                grants.map((grant) => (
                  <div
                    key={`${grant.origin}::${grant.toolName}`}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[12px] text-ink">{grant.origin}</div>
                      <p className="mt-0.5 text-[12px] text-ink-soft">
                        {toolLabels[grant.toolName] ?? grant.toolName}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => revokeGrant(grant)}
                      className="text-danger hover:bg-danger/[0.06] hover:text-danger"
                    >
                      {t('settingsGrantRevoke')}
                    </Button>
                  </div>
                ))
              )}
            </Panel>
            <Panel
              title={t('settingsBoundaryPanelTitle')}
              description={t('settingsBoundaryPanelDesc')}
            >
              <Boundary
                title={t('settingsBoundaryCredentialsTitle')}
                help={t('settingsBoundaryCredentialsHelp')}
              />
              <Boundary
                title={t('settingsBoundaryUploadTitle')}
                help={t('settingsBoundaryUploadHelp')}
              />
              <Boundary
                title={t('settingsBoundaryTelemetryTitle')}
                help={t('settingsBoundaryTelemetryHelp')}
              />
            </Panel>
          </>
        )}

        {section === 'safety' && (
          <>
            <SectionHeading
              title={t('settingsLocalDataHeading')}
              description={t('settingsLocalDataDesc')}
            />
            <Panel
              title={t('settingsLocalDataPanelTitle')}
              description={t('settingsLocalDataPanelDesc')}
              icon={<Wrench size={15} />}
            >
              <Row name={t('settingsClearSessionsName')} help={t('settingsClearSessionsHelp')}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmClear(true)}
                  className="border-danger/40 text-danger hover:bg-danger/[0.06] hover:text-danger"
                >
                  <Trash size={13} />
                  {t('settingsClearButton')}
                </Button>
              </Row>
              <Row name={t('settingsResetPrefsName')} help={t('settingsResetPrefsHelp')}>
                <Button type="button" variant="outline" size="sm" onClick={resetPreferences}>
                  <RotateCcw size={13} />
                  {t('settingsResetButton')}
                </Button>
              </Row>
            </Panel>
          </>
        )}

        {section === 'about' && <AboutSettingsPanel version={version} />}
      </main>

      <footer className="flex flex-shrink-0 items-center gap-3 border-t border-line bg-surface/[0.96] px-3 py-2 backdrop-blur">
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-[13px] text-ink">
            {notice ?? t('settingsFooterSaved')}
          </strong>
          <span className="text-[12px] text-ink-soft">
            {t('settingsFooterLocalFirst', [version])}
          </span>
        </div>
        <Button type="button" onClick={onClose} className="min-w-[92px]">
          <Check size={14} />
          {t('settingsFooterDone')}
        </Button>
      </footer>

      <ConfirmDialog
        open={confirmClear}
        title={t('settingsClearDialogTitle')}
        description={t('settingsClearDialogDesc')}
        confirmLabel={t('settingsClearDialogConfirm')}
        destructive
        onConfirm={clearLocalData}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}
