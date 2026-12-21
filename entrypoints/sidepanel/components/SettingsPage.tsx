import {
  ArrowLeft,
  Check,
  ExternalLink,
  Info,
  KeyRound,
  Lock,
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
import { openAllVfsPage } from '../lib/open-vfs';
import { AboutSettingsPanel } from './AboutSettingsPanel';
import { BrowserPermissionsPanel } from './BrowserPermissionsPanel';
import { type MemoryDraftInput, MemorySettingsPanel } from './MemorySettingsPanel';
import { ModelSettingsPanel } from './ModelSettingsPanel';
import { ProfileSettingsPanel } from './ProfileSettingsPanel';
import { SearchSettingsPanel } from './SearchSettingsPanel';
import { type SkillDraftInput, SkillSettingsPanel } from './SkillSettingsPanel';

type SectionId = 'connection' | 'knowledge' | 'safety' | 'about';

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

const SECTIONS: { id: SectionId; label: string; icon: typeof SlidersHorizontal }[] = [
  { id: 'connection', label: '模型与使用', icon: KeyRound },
  { id: 'knowledge', label: '技能与资料', icon: Sparkles },
  { id: 'safety', label: '权限与数据', icon: ShieldCheck },
  { id: 'about', label: '关于', icon: Info },
];

const STARTUP_OPTIONS: { value: StartupView; label: string; hint: string }[] = [
  { value: 'resume', label: '继续上次', hint: '恢复最近会话' },
  { value: 'new', label: '新对话', hint: '从空白开始' },
  { value: 'history', label: '历史记录', hint: '打开会话列表' },
];

const TOOL_LABELS: Record<string, string> = {
  read_tab: '读取标签页',
  interact: '页面操作',
  tab: '标签页操作',
  screenshot: '截图',
  pdf: '读取 PDF',
};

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
    setNotice('搜索设置已更新');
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
    setNotice('打开方式已更新');
  }

  function revokeGrant(key: GrantKey) {
    onRevokeGrant(key);
    setNotice(`已撤销 ${key.origin} 的授权`);
  }

  function clearLocalData() {
    onClearLocalData();
    setConfirmClear(false);
    setNotice('本地数据已清除');
  }

  function resetPreferences() {
    onSaveUiSettings({
      ...DEFAULT_UI_SETTINGS,
      memoryEnabled: uiSettings?.memoryEnabled ?? DEFAULT_UI_SETTINGS.memoryEnabled,
    });
    setNotice('已恢复默认偏好');
  }

  function toggleIterationLimit(enabled: boolean) {
    onSaveUiSettings({ ...(uiSettings ?? DEFAULT_UI_SETTINGS), iterationLimitEnabled: enabled });
    setNotice(enabled ? `已开启每轮迭代上限（${maxIterations} 次）` : '已关闭迭代上限');
  }

  function commitMaxIterations() {
    const parsed = Number.parseInt(maxIterDraft, 10);
    const value = Number.isFinite(parsed)
      ? Math.min(ITERATION_LIMIT_MAX, Math.max(ITERATION_LIMIT_MIN, parsed))
      : DEFAULT_MAX_ITERATIONS;
    setMaxIterDraft(String(value));
    if (value === maxIterations) return;
    onSaveUiSettings({ ...(uiSettings ?? DEFAULT_UI_SETTINGS), maxIterations: value });
    setNotice(`每轮最多 ${value} 次模型请求`);
  }

  function toggleMemoryAutoExtract(enabled: boolean) {
    onSaveUiSettings({ ...(uiSettings ?? DEFAULT_UI_SETTINGS), memoryAutoExtract: enabled });
    setNotice(enabled ? '已开启自动提炼经验' : '已关闭自动提炼经验');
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
            aria-label="返回聊天"
            title="返回聊天"
            className="size-8 rounded-[10px]"
          >
            <ArrowLeft size={16} />
          </Button>
          <div className="min-w-0 flex-1">
            <h2 className="font-serif text-[16px] font-semibold leading-none tracking-tight text-ink">
              设置
            </h2>
            <p className="mt-1 text-[13px] leading-none text-ink-soft">浏览器侧边栏 · 个人空间</p>
          </div>
          <span className="rounded-full border border-line bg-app px-1.5 py-px text-[12px] font-medium text-ink-soft">
            页工
          </span>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-2.5" aria-label="设置分区">
          {SECTIONS.map(({ id, label, icon: Icon }) => {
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
              kicker="使用你自己的 API Key"
              title="连接一个模型"
              description="请求由扩展后台直接发往你填写的端点，Pagehand 不设代理服务器。"
            />
            <ModelSettingsPanel config={config} onSave={onSaveConfig} onListModels={onListModels} />
          </>
        )}

        {section === 'connection' && (
          <>
            <SectionHeading
              title="使用偏好"
              description="控制打开方式与安全边界，设置会立即生效。"
            />
            <Panel
              title="启动与运行"
              description="决定面板打开时先给你什么。"
              icon={<SlidersHorizontal size={15} />}
            >
              <Row stacked name="打开侧边栏时" help="每次打开侧边栏默认展示的内容。">
                <div className="grid w-full grid-cols-3 gap-1.5">
                  {STARTUP_OPTIONS.map((option) => {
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
              <Row
                stacked
                name="高风险操作前确认"
                help="付款、删除、发布、提交表单前暂停，等你确认后才执行。"
              >
                <div className="w-full space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-success">
                      <Lock size={10} />
                      始终开启
                    </span>
                    <Switch label="高风险操作前确认，始终开启且不可关闭" checked disabled />
                  </div>
                  <p className="text-[13px] leading-relaxed text-ink-soft">
                    这一项固定在开启状态，无法关闭：付款、删除、发布都无法撤销，关掉确认等于允许模型在你看不到的时候替你动手。不想执行某次操作时，在确认卡片上拒绝即可，这次不会执行。
                  </p>
                </div>
              </Row>
            </Panel>
            <details className="rounded-[13px] border border-line bg-surface">
              <summary className="cursor-pointer px-3 py-3 text-[13px] font-semibold text-ink">
                高级选项 · 运行上限
              </summary>
              <Panel
                title="运行护栏"
                description="控制一轮任务最多跑多少次模型请求，以及完成后是否自动沉淀经验。"
                icon={<ShieldCheck size={15} />}
              >
                <Row
                  stacked
                  name="每轮迭代上限"
                  help="按模型请求次数计：模型每回复一次算 1 次（不管这条回复里带几个工具调用）。到上限后如果还要求继续调工具，就停下并提示你回复「继续」。关闭后不限制次数。"
                >
                  <div className="w-full space-y-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-ink-soft">
                        {iterationLimitEnabled ? '已开启' : '已关闭，不限制迭代次数'}
                      </span>
                      <Switch
                        label="每轮迭代上限"
                        checked={iterationLimitEnabled}
                        onCheckedChange={toggleIterationLimit}
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] text-ink-soft">一轮最多</span>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={ITERATION_LIMIT_MIN}
                        max={ITERATION_LIMIT_MAX}
                        step={1}
                        aria-label="每轮最多模型请求次数"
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
                        次模型请求（{ITERATION_LIMIT_MIN}–{ITERATION_LIMIT_MAX}，默认{' '}
                        {DEFAULT_MAX_ITERATIONS}）
                      </span>
                    </div>
                    <p className="text-[12px] leading-relaxed text-ink-faint">
                      上下文压缩、自动提炼经验的内部调用不计入；用户发「继续」会开始新的一轮，重新计数。
                    </p>
                  </div>
                </Row>
              </Panel>
            </details>
            <Panel
              title="联网搜索"
              description="模型需要查外部资料时，会在后台标签页里用这个引擎搜索"
              icon={<Search size={15} />}
            >
              <div className="py-[11px]">
                <SearchSettingsPanel settings={search} onUpdate={updateSearch} />
              </div>
            </Panel>
          </>
        )}

        {section === 'knowledge' && (
          <>
            <PageHead
              kicker="沉淀下来，下次直接用"
              title="技能"
              description="把跑通的流程存成技能；匹配到同类任务时它会先读正文再做，也可以在输入框里用 / 手动引用。"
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
              title="档案"
              description="求职这类流程会用到的长期资料（例如简历档案）存在这里；每次写入都先让你确认，随时可以查看或删除。"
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
              title="记忆"
              description="用户确认过的偏好、口径和事实跨会话保留；置顶的进常驻提示，其余按需检索。"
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
                setNotice(enabled ? '已开启跨会话记忆' : '已关闭跨会话记忆');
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
            <Panel title="记忆整理">
              <Row
                stacked
                name="自动提炼经验"
                help="每轮正常完成且至少 3 次模型请求时，额外向模型发一次请求，从这一轮里提炼记忆并自动写入（不弹确认卡）。会带上已有记忆清单：同一主题改写原条、相似重复合并、矛盾或过时停用（不删除），变更记进记忆页的整理记录。"
              >
                <div className="flex w-full items-center justify-between gap-3">
                  <span className="text-[12px] text-ink-soft">
                    {!memoryEnabled
                      ? '需要先开启跨会话记忆'
                      : memoryAutoExtract
                        ? '已开启：每轮达标任务多一次模型请求'
                        : '已关闭（默认）'}
                  </span>
                  <Switch
                    label="自动提炼经验"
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
              kicker="用到再开，随时能撤"
              title="浏览器权限"
              description="书签、历史、下载这些数据在浏览器里，不在页面上。安装时不申请，第一次用到时再允许；撤销后 chrome_api 会停下来提示重新授权。"
            />
            <BrowserPermissionsPanel />
          </>
        )}

        {section === 'safety' && (
          <>
            <SectionHeading title="文件" description="所有会话的产物。" />
            <Button
              variant="outline"
              className="h-10 w-full justify-start gap-2 px-3 text-[13px]"
              onClick={openAllVfsPage}
            >
              <ExternalLink size={13} />
              打开文件页
            </Button>
          </>
        )}

        {section === 'safety' && (
          <>
            <SectionHeading
              title="网站授权"
              description="授权按站点和工具分别记录，随时可以撤回。"
            />
            <Panel
              title="网站授权"
              description="读取你正在看的页面之外的内容、或执行页面操作前，需要先授权。"
              icon={<ShieldCheck size={15} />}
            >
              {grants.length === 0 ? (
                <p className="py-4 text-[13px] leading-relaxed text-ink-soft">
                  还没有站点授权。首次读取其他标签页或执行页面操作时会先问你。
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
                        {TOOL_LABELS[grant.toolName] ?? grant.toolName}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => revokeGrant(grant)}
                      className="text-danger hover:bg-danger/[0.06] hover:text-danger"
                    >
                      撤销
                    </Button>
                  </div>
                ))
              )}
            </Panel>
            <Panel title="全局边界" description="这些限制优先于站点授权，不可关闭。">
              <Boundary
                title="密码、验证码与银行卡"
                help="页面提取时主动跳过，不会读取，也不会代填。"
              />
              <Boundary title="文件上传与付款转账" help="这两类操作 Pagehand 不会执行。" />
              <Boundary title="页面内容只发给你配置的模型" help="没有服务器，也不上报遥测。" />
            </Panel>
          </>
        )}

        {section === 'safety' && (
          <>
            <SectionHeading title="本地数据" description="删除后无法恢复。" />
            <Panel
              title="本地数据"
              description="会话、工具截图和页面快照都存在这台电脑的浏览器里。"
              icon={<Wrench size={15} />}
            >
              <Row
                name="清除全部会话"
                help="删除历史会话、附件、页面快照和跨会话记忆；站点授权和模型配置会保留。"
              >
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setConfirmClear(true)}
                  className="border-danger/40 text-danger hover:bg-danger/[0.06] hover:text-danger"
                >
                  <Trash size={13} />
                  清除
                </Button>
              </Row>
              <Row name="恢复默认偏好" help="把「打开侧边栏时」恢复为继续上次。">
                <Button type="button" variant="outline" size="sm" onClick={resetPreferences}>
                  <RotateCcw size={13} />
                  恢复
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
            {notice ?? '所有更改已保存'}
          </strong>
          <span className="text-[12px] text-ink-soft">v{version} · 本地优先</span>
        </div>
        <Button type="button" onClick={onClose} className="min-w-[92px]">
          <Check size={14} />
          完成
        </Button>
      </footer>

      <ConfirmDialog
        open={confirmClear}
        title="清除所有会话？"
        description="本机保存的会话历史、附件和页面快照会被永久删除，此操作无法撤销。站点授权与模型配置会保留。"
        confirmLabel="确认清除"
        destructive
        onConfirm={clearLocalData}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}
