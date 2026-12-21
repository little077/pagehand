import { Brain, Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { MemoryView } from '@/lib/ipc/protocol';
import {
  MEMORY_CONTENT_MAX_CHARS,
  MEMORY_KINDS,
  MEMORY_MAX_COUNT,
  type MemoryKind,
  type MemoryLogEntry,
} from '@/lib/memory/types';
import { formatRelativeTime } from '@/lib/sessions/record';
import { cn } from '@/lib/utils';
import { type MessageKey, t, useI18n } from '../lib/i18n';

const ORIGIN_LABEL_KEYS: Record<MemoryView['origin'], MessageKey> = {
  user: 'memoryOriginUser',
  model: 'memoryOriginModel',
};

const KIND_LABEL_KEYS: Record<MemoryKind, MessageKey> = {
  preference: 'memoryKindPreference',
  profile: 'memoryKindProfile',
  fact: 'memoryKindFact',
  site: 'memoryKindSite',
};

export interface MemoryDraftInput {
  /** 传入表示编辑已有记忆；不传表示新建。 */
  id?: string;
  content: string;
  kind: MemoryKind;
  /** `global` 或 `site:<域名>`。 */
  scope: string;
  pinned: boolean;
}

type ScopeMode = 'global' | 'site';

interface MemoryForm {
  content: string;
  kind: MemoryKind;
  scopeMode: ScopeMode;
  host: string;
  pinned: boolean;
}

const EMPTY_FORM: MemoryForm = {
  content: '',
  kind: 'preference',
  scopeMode: 'global',
  host: '',
  pinned: false,
};

interface MemorySettingsPanelProps {
  memories: MemoryView[];
  loading: boolean;
  /** 每成功保存一次加一，用来退出编辑态。 */
  savedTick: number;
  error: string | null;
  memoryEnabled: boolean;
  onToggleMemoryEnabled: (enabled: boolean) => void;
  logs: MemoryLogEntry[];
  notice: string | null;
  organizing: boolean;
  onOrganize: () => void;
  onRefresh: () => void;
  onSave: (input: MemoryDraftInput) => void;
  onDelete: (id: string) => void;
  onToggle: (id: string, patch: { pinned?: boolean; enabled?: boolean }) => void;
  onClear: () => void;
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
      <div className="px-3 py-2.5">{children}</div>
    </section>
  );
}

function scopeLabel(scope: MemoryView['scope']): string {
  return scope === 'global'
    ? t('memoryScopeGlobal')
    : t('memoryScopeSite', [scope.slice('site:'.length)]);
}

function formFromMemory(memory: MemoryView): MemoryForm {
  const site = memory.scope.startsWith('site:');
  return {
    content: memory.content,
    kind: memory.kind,
    scopeMode: site ? 'site' : 'global',
    host: site ? memory.scope.slice('site:'.length) : '',
    pinned: memory.pinned,
  };
}

function MemoryEditor({
  form,
  editing,
  error,
  onChange,
  onCancel,
  onSave,
}: {
  form: MemoryForm;
  editing: boolean;
  error: string | null;
  onChange: (form: MemoryForm) => void;
  onCancel: () => void;
  onSave: (input: MemoryDraftInput) => void;
}) {
  useI18n();
  const chars = [...form.content].length;
  const ready =
    form.content.trim() !== '' && (form.scopeMode === 'global' || form.host.trim() !== '');

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="ph-memory-content">{t('memoryContentLabel')}</Label>
          <span className="text-[12px] text-ink-faint">
            {chars} / {MEMORY_CONTENT_MAX_CHARS}
          </span>
        </div>
        <Textarea
          id="ph-memory-content"
          value={form.content}
          rows={4}
          placeholder={t('memoryContentPlaceholder')}
          maxLength={MEMORY_CONTENT_MAX_CHARS}
          aria-invalid={form.content.trim() === ''}
          onChange={(event) => onChange({ ...form, content: event.target.value })}
        />
        <p className="text-[12px] leading-relaxed text-ink-faint">{t('memoryContentHelp')}</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-memory-kind">{t('memoryKindLabel')}</Label>
        <Select
          value={form.kind}
          onValueChange={(value) => onChange({ ...form, kind: value as MemoryKind })}
        >
          <SelectTrigger id="ph-memory-kind" aria-label={t('memoryKindAria')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MEMORY_KINDS.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {t(KIND_LABEL_KEYS[kind])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-memory-scope">{t('memoryScopeLabel')}</Label>
        <Select
          value={form.scopeMode}
          onValueChange={(value) => onChange({ ...form, scopeMode: value as ScopeMode })}
        >
          <SelectTrigger id="ph-memory-scope" aria-label={t('memoryScopeAria')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="global">{t('memoryScopeGlobal')}</SelectItem>
            <SelectItem value="site">{t('memoryScopeSiteOption')}</SelectItem>
          </SelectContent>
        </Select>
        {form.scopeMode === 'site' && (
          <Input
            id="ph-memory-host"
            value={form.host}
            placeholder={t('memoryHostPlaceholder')}
            aria-label={t('memoryHostAria')}
            aria-invalid={form.host.trim() === ''}
            onChange={(event) => onChange({ ...form, host: event.target.value })}
          />
        )}
        <p className="text-[12px] leading-relaxed text-ink-faint">{t('memoryScopeHelp')}</p>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-[11px] border border-line bg-app px-2.5 py-2">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-ink">{t('memoryPinnedTitle')}</p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
            {t('memoryPinnedHelp')}
          </p>
        </div>
        <Switch
          label={t('memoryPinnedTitle')}
          checked={form.pinned}
          onCheckedChange={(checked) => onChange({ ...form, pinned: checked })}
        />
      </div>

      {error && <p className="text-[13px] leading-relaxed text-danger">{error}</p>}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button
          size="sm"
          disabled={!ready}
          onClick={() => {
            if (!ready) return;
            const scope = form.scopeMode === 'global' ? 'global' : `site:${form.host.trim()}`;
            onSave({
              content: form.content.trim(),
              kind: form.kind,
              scope,
              pinned: form.pinned,
            });
          }}
        >
          {editing ? t('saveChanges') : t('memorySave')}
        </Button>
      </div>
    </div>
  );
}

export function MemorySettingsPanel({
  memories,
  loading,
  savedTick,
  error,
  memoryEnabled,
  onToggleMemoryEnabled,
  logs,
  notice,
  organizing,
  onOrganize,
  onRefresh,
  onSave,
  onDelete,
  onToggle,
  onClear,
}: MemorySettingsPanelProps) {
  useI18n();
  const [form, setForm] = useState<MemoryForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const lastSavedRef = useRef(savedTick);

  // 进入分区时拉一次；onRefresh 每次渲染都会重建，不进依赖数组（同技能页）。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在挂载时刷新一次
  useEffect(() => {
    onRefresh();
  }, []);

  useEffect(() => {
    if (savedTick === lastSavedRef.current) return;
    lastSavedRef.current = savedTick;
    setEditorOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  }, [savedTick]);

  if (editorOpen) {
    return (
      <Panel
        title={editingId ? t('memoryEditorTitleEdit') : t('memoryAdd')}
        description={t('memoryEditorDesc')}
        icon={<Brain size={15} />}
      >
        <MemoryEditor
          form={form}
          editing={editingId !== null}
          error={error}
          onChange={setForm}
          onCancel={() => {
            setEditorOpen(false);
            setEditingId(null);
            setForm(EMPTY_FORM);
          }}
          onSave={(input) => onSave({ ...input, ...(editingId ? { id: editingId } : {}) })}
        />
      </Panel>
    );
  }

  const now = Date.now();

  return (
    <Panel
      title={t('memoryPanelTitle')}
      description={t('memoryPanelDesc')}
      icon={<Brain size={15} />}
    >
      <div className="flex items-start justify-between gap-3 border-b border-line pb-2.5">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-ink">{t('memoryEnabledLabel')}</p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
            {t('memoryEnabledHelp')}
          </p>
        </div>
        <Switch
          label={t('memoryEnabledLabel')}
          checked={memoryEnabled}
          onCheckedChange={onToggleMemoryEnabled}
        />
      </div>

      <div className="flex items-center gap-2 py-2">
        <Button
          size="sm"
          className="h-8 rounded-lg px-2.5 text-[13px]"
          onClick={() => {
            setForm(EMPTY_FORM);
            setEditingId(null);
            setEditorOpen(true);
          }}
        >
          <Plus size={12} />
          {t('memoryAdd')}
        </Button>
        <Button variant="ghost" size="sm" className="h-8 px-2 text-[13px]" onClick={onRefresh}>
          {t('refresh')}
        </Button>
        <span className="ml-auto text-[12px] text-ink-faint">
          {memories.length} / {MEMORY_MAX_COUNT}
        </span>
      </div>

      <div className="mb-2 flex items-center gap-2 rounded-[11px] border border-line bg-app px-2.5 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-ink">{t('memoryOrganizeTitle')}</p>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
            {t('memoryOrganizeDesc')}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-7 flex-shrink-0 px-2 text-[13px]"
          disabled={organizing}
          aria-label={t('memoryOrganizeAria')}
          onClick={onOrganize}
        >
          {organizing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
          {organizing ? t('memoryOrganizing') : t('memoryOrganizeNow')}
        </Button>
      </div>

      {error && <p className="pb-2 text-[13px] leading-relaxed text-danger">{error}</p>}
      {notice && !error && (
        <p className="pb-2 text-[13px] leading-relaxed text-ink-soft">{notice}</p>
      )}

      {loading ? (
        <p className="rounded-xl bg-app px-3 py-8 text-center text-[13px] leading-relaxed text-ink-faint">
          {t('memoryLoading')}
        </p>
      ) : memories.length === 0 ? (
        <p className="rounded-xl bg-app px-3 py-8 text-center text-[13px] leading-relaxed text-ink-faint">
          {t('memoryEmpty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {memories.map((memory) => {
            const label = memory.content.slice(0, 16);
            return (
              <li
                key={memory.id}
                className={cn(
                  'rounded-[11px] border border-line bg-app px-2.5 py-2',
                  !memory.enabled && 'opacity-70',
                )}
              >
                <div className="flex items-start gap-2">
                  <Brain
                    size={13}
                    className="mt-0.5 flex-shrink-0 text-ink-soft"
                    strokeWidth={1.7}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[13px] leading-relaxed text-ink">
                      {memory.content}
                      {!memory.enabled && (
                        <span className="ml-1 text-[12px] text-ink-faint">
                          {memory.disabledReason
                            ? t('memoryDisabledReason', [memory.disabledReason])
                            : t('memoryDisabled')}
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-[12px] text-ink-faint">
                      {t(KIND_LABEL_KEYS[memory.kind])} · {scopeLabel(memory.scope)} ·{' '}
                      {t(ORIGIN_LABEL_KEYS[memory.origin])} ·{' '}
                      {formatRelativeTime(memory.updatedAt, now)}
                      {memory.auto
                        ? ` · ${
                            memory.auto.kind === 'extract'
                              ? t('memoryAutoExtractAt', [formatRelativeTime(memory.auto.at, now)])
                              : t('memoryAutoOrganizeAt', [formatRelativeTime(memory.auto.at, now)])
                          }`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="flex items-center gap-1.5 text-[12px] text-ink-soft">
                    {t('memoryPinnedShort')}
                    <Switch
                      label={t('memoryPinSwitchAria', [label])}
                      checked={memory.pinned}
                      onCheckedChange={(checked) => onToggle(memory.id, { pinned: checked })}
                    />
                  </span>
                  <span className="flex items-center gap-1.5 text-[12px] text-ink-soft">
                    {t('memoryEnabledShort')}
                    <Switch
                      label={t('memoryEnabledSwitchAria', [label])}
                      checked={memory.enabled}
                      onCheckedChange={(checked) => onToggle(memory.id, { enabled: checked })}
                    />
                  </span>
                  <div className="ml-auto flex items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[13px]"
                      aria-label={t('memoryEditAria', [label])}
                      onClick={() => {
                        setForm(formFromMemory(memory));
                        setEditingId(memory.id);
                        setEditorOpen(true);
                      }}
                    >
                      <Pencil size={11} />
                      {t('edit')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[13px] hover:bg-danger/10 hover:text-danger"
                      aria-label={t('memoryDeleteAria', [label])}
                      onClick={() => setConfirmId(confirmId === memory.id ? null : memory.id)}
                    >
                      <Trash2 size={11} />
                      {t('delete')}
                    </Button>
                  </div>
                </div>

                {confirmId === memory.id && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
                    <span className="text-[13px] text-danger">{t('memoryDeleteWarn')}</span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="destructive"
                        size="sm"
                        className="h-7 rounded-md px-2 text-[13px]"
                        onClick={() => {
                          setConfirmId(null);
                          onDelete(memory.id);
                        }}
                      >
                        {t('confirmDelete')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-[13px]"
                        onClick={() => setConfirmId(null)}
                      >
                        {t('cancel')}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {memories.length > 0 && (
        <div className="mt-3 border-t border-line pt-2">
          {confirmClear ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
              <span className="text-[13px] text-danger">
                {t('memoryClearConfirm', [String(memories.length)])}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-7 rounded-md px-2 text-[13px]"
                  onClick={() => {
                    setConfirmClear(false);
                    onClear();
                  }}
                >
                  {t('memoryConfirmClear')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[13px]"
                  onClick={() => setConfirmClear(false)}
                >
                  {t('cancel')}
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[13px] text-danger hover:bg-danger/[0.06] hover:text-danger"
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={11} />
              {t('memoryClearAll')}
            </Button>
          )}
        </div>
      )}

      {logs.length > 0 && (
        <div className="mt-3 border-t border-line pt-2">
          <p className="text-[13px] font-medium text-ink">{t('memoryLogsTitle')}</p>
          <ul className="mt-1.5 space-y-1.5">
            {logs.slice(0, 3).map((log) => (
              <li key={log.id} className="rounded-[10px] border border-line bg-app px-2.5 py-2">
                <p className="text-[12px] leading-relaxed text-ink-soft">
                  {formatRelativeTime(log.at, now)} ·{' '}
                  {log.kind === 'extract' ? t('memoryLogExtract') : t('memoryOrganizeNow')} ·{' '}
                  {log.summary}
                </p>
                {log.details.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {log.details.map((detail) => (
                      <li
                        key={`${log.id}:${detail}`}
                        className="break-words text-[12px] leading-relaxed text-ink-faint"
                      >
                        {detail}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-3 border-t border-line pt-2 text-[12px] leading-relaxed text-ink-faint">
        {t('memoryFootnote')}
      </p>
    </Panel>
  );
}
