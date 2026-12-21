import { Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import type { SkillView } from '@/lib/ipc/protocol';
import { formatRelativeTime } from '@/lib/sessions/record';
import { SKILL_TEMPLATES, templateProblem } from '@/lib/skills/templates';
import { cn } from '@/lib/utils';
import { type MessageKey, t, useI18n } from '../lib/i18n';

const ORIGIN_LABEL_KEYS: Record<SkillView['origin'], MessageKey> = {
  user: 'skillOriginUser',
  model: 'skillOriginModel',
  import: 'skillOriginImport',
};

export interface SkillDraftInput {
  name: string;
  title: string;
  description: string;
  body: string;
  /** 手动编辑时省略以保留绑定，覆盖安装普通模板时用空字符串解除旧绑定。 */
  flow?: string;
  overwrite?: boolean;
}

export interface SkillForm {
  name: string;
  title: string;
  description: string;
  body: string;
}

const EMPTY_FORM: SkillForm = { name: '', title: '', description: '', body: '' };

interface SkillSettingsPanelProps {
  skills: SkillView[];
  loading: boolean;
  /** 打开编辑时按名字取回的正文；为空表示还没读到。 */
  detail: (SkillView & { body: string }) | null;
  detailLoading: boolean;
  /** 每成功保存一次加一，用来退出编辑态。 */
  savedTick: number;
  error: string | null;
  onRefresh: () => void;
  onRead: (name: string) => void;
  onSave: (input: SkillDraftInput) => void;
  onToggle: (name: string, enabled: boolean) => void;
  onDelete: (name: string) => void;
}

interface EditorProps {
  form: SkillForm;
  /** 编辑已有技能时名字不可改：它是目录名，改名等于新建一份。 */
  editing: string | null;
  error: string | null;
  onChange: (form: SkillForm) => void;
  onCancel: () => void;
  onSave: (input: SkillDraftInput) => void;
}

export function SkillEditor({ form, editing, error, onChange, onCancel, onSave }: EditorProps) {
  useI18n();
  const ready =
    form.name.trim() !== '' && form.description.trim() !== '' && form.body.trim() !== '';

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="ph-skill-name">{t('skillNameLabel')}</Label>
        <Input
          id="ph-skill-name"
          value={form.name}
          disabled={editing !== null}
          placeholder={t('skillNamePlaceholder')}
          maxLength={64}
          onChange={(event) => onChange({ ...form, name: event.target.value })}
        />
        <p className="text-[12px] leading-relaxed text-ink-faint">{t('skillNameHelp')}</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-skill-title">{t('skillTitleLabel')}</Label>
        <Input
          id="ph-skill-title"
          value={form.title}
          placeholder={t('skillTitlePlaceholder')}
          maxLength={32}
          onChange={(event) => onChange({ ...form, title: event.target.value })}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-skill-description">{t('skillDescLabel')}</Label>
        <Input
          id="ph-skill-description"
          value={form.description}
          placeholder={t('skillDescPlaceholder')}
          maxLength={500}
          aria-invalid={form.description.trim() === ''}
          onChange={(event) => onChange({ ...form, description: event.target.value })}
        />
        <p className="text-[12px] leading-relaxed text-ink-faint">{t('skillDescHelp')}</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-skill-body">{t('skillBodyLabel')}</Label>
        <Textarea
          id="ph-skill-body"
          value={form.body}
          rows={12}
          placeholder={t('skillBodyPlaceholder')}
          aria-invalid={form.body.trim() === ''}
          onChange={(event) => onChange({ ...form, body: event.target.value })}
        />
        <p className="text-[12px] leading-relaxed text-ink-faint">{t('skillBodyHelp')}</p>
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
            onSave({
              name: form.name.trim(),
              title: form.title.trim() || form.name.trim(),
              description: form.description.trim(),
              body: form.body,
              ...(editing ? { overwrite: true } : {}),
            });
          }}
        >
          {editing ? t('saveChanges') : t('skillSave')}
        </Button>
      </div>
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
      <div className="px-3 py-2.5">{children}</div>
    </section>
  );
}

export function SkillSettingsPanel({
  skills,
  loading,
  detail,
  detailLoading,
  savedTick,
  error,
  onRefresh,
  onRead,
  onSave,
  onToggle,
  onDelete,
}: SkillSettingsPanelProps) {
  useI18n();
  const [form, setForm] = useState<SkillForm>(EMPTY_FORM);
  const [editing, setEditing] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState<string | null>(null);
  const lastSavedRef = useRef(savedTick);

  // 进入分区时拉一次：onRefresh 在 App 里每次渲染都会重建，不能进依赖数组，
  // 否则 setSkillsLoading(true) → App 重渲染 → 新 onRefresh → 再拉，形成死循环。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在挂载时刷新一次
  useEffect(() => {
    onRefresh();
  }, []);

  useEffect(() => {
    if (!editTarget || detail?.name !== editTarget) return;
    setForm({
      name: detail.name,
      title: detail.title,
      description: detail.description,
      body: detail.body,
    });
    setEditing(detail.name);
    setEditorOpen(true);
    setEditTarget(null);
  }, [detail, editTarget]);

  useEffect(() => {
    if (savedTick === lastSavedRef.current) return;
    lastSavedRef.current = savedTick;
    setEditorOpen(false);
    setEditing(null);
    setForm(EMPTY_FORM);
  }, [savedTick]);

  useEffect(() => {
    // 读正文失败时不要卡在“等下一条 detail”，回到列表并把原因留在 error 里。
    if (error) setEditTarget(null);
  }, [error]);

  if (editorOpen) {
    return (
      <Panel
        title={editing ? t('skillEditTitle') : t('skillNew')}
        description={t('skillEditorDesc')}
        icon={<Sparkles size={15} />}
      >
        {detailLoading && editTarget ? (
          <p className="px-1 py-6 text-center text-[13px] leading-relaxed text-ink-faint">
            {t('skillLoadingBody')}
          </p>
        ) : (
          <SkillEditor
            form={form}
            editing={editing}
            error={error}
            onChange={setForm}
            onCancel={() => {
              setEditorOpen(false);
              setEditing(null);
              setForm(EMPTY_FORM);
            }}
            onSave={onSave}
          />
        )}
      </Panel>
    );
  }

  const now = Date.now();
  const installed = new Map(skills.map((skill) => [skill.name, skill]));

  return (
    <Panel
      title={t('skillPanelTitle')}
      description={t('skillPanelDesc')}
      icon={<Sparkles size={15} />}
    >
      {SKILL_TEMPLATES.length > 0 && (
        <div className="space-y-2 pb-2">
          {SKILL_TEMPLATES.map((template) => {
            const problem = templateProblem(template);
            const isInstalled = installed.has(template.name);
            const current = installed.get(template.name)?.templateCurrent;
            return (
              <div
                key={template.name}
                className="rounded-[11px] border border-brand/25 bg-brand/[0.04] px-2.5 py-2"
              >
                <div className="flex items-start gap-2">
                  <Sparkles size={13} className="mt-0.5 flex-shrink-0 text-brand" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-ink">
                      {t('skillTemplatePrefix', [template.title])}
                      {template.flow && (
                        <span className="ml-1.5 rounded-full border border-brand/25 bg-surface px-1.5 py-px text-[12px] font-normal text-brand-strong">
                          {t('skillBoundFlow')}
                        </span>
                      )}
                      {isInstalled && (
                        <span className="ml-1 text-[12px] font-normal text-ink-faint">
                          {current
                            ? t('skillUpToDate')
                            : current === false
                              ? t('skillModified')
                              : t('skillInstalled')}
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
                      {template.hint}
                    </p>
                    {current === false && (
                      <p className="mt-1 text-[13px] text-ink-soft">{t('skillModifiedWarn')}</p>
                    )}
                    {problem && <p className="mt-1 text-[12px] text-danger">{problem}</p>}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 flex-none px-2 text-[13px]"
                    disabled={loading || Boolean(problem) || current === true}
                    aria-label={
                      isInstalled
                        ? t('skillTemplateUpdateAria', [template.title])
                        : t('skillTemplateInstallAria', [template.title])
                    }
                    onClick={() => {
                      if (problem) return;
                      onSave({
                        name: template.name,
                        title: template.title,
                        description: template.description,
                        body: template.body,
                        flow: template.flow ?? '',
                        ...(isInstalled ? { overwrite: true } : {}),
                      });
                    }}
                  >
                    {isInstalled ? t('skillOverwriteUpdate') : t('skillInstall')}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-2 pb-2">
        <Button
          size="sm"
          className="h-8 rounded-lg px-2.5 text-[13px]"
          onClick={() => {
            setForm(EMPTY_FORM);
            setEditing(null);
            setEditorOpen(true);
          }}
        >
          <Plus size={12} />
          {t('skillNew')}
        </Button>
        <Button variant="ghost" size="sm" className="h-8 px-2 text-[13px]" onClick={onRefresh}>
          {t('refresh')}
        </Button>
        <span className="ml-auto text-[12px] text-ink-faint">
          {t('skillCount', [String(skills.length)])}
        </span>
      </div>

      {error && <p className="pb-2 text-[13px] leading-relaxed text-danger">{error}</p>}

      {loading ? (
        <p className="rounded-xl bg-app px-3 py-8 text-center text-[13px] leading-relaxed text-ink-faint">
          {t('skillLoading')}
        </p>
      ) : skills.length === 0 ? (
        <p className="rounded-xl bg-app px-3 py-8 text-center text-[13px] leading-relaxed text-ink-faint">
          {t('skillEmpty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {skills.map((skill) => (
            <li
              key={skill.name}
              className={cn(
                'rounded-[11px] border border-line bg-app px-2.5 py-2',
                !skill.enabled && 'opacity-70',
              )}
            >
              <div className="flex items-start gap-2">
                <Sparkles
                  size={13}
                  className="mt-0.5 flex-shrink-0 text-ink-soft"
                  strokeWidth={1.7}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold text-ink" title={skill.name}>
                    {skill.title}
                    {skill.flow && (
                      <span className="ml-1.5 rounded-full border border-brand/25 bg-brand/[0.06] px-1.5 py-px text-[12px] font-normal text-brand-strong">
                        {t('skillFlowBadge')}
                      </span>
                    )}
                    {!skill.enabled && (
                      <span className="ml-1 text-[12px] text-ink-faint">{t('skillDisabled')}</span>
                    )}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[13px] leading-relaxed text-ink-soft">
                    {skill.description}
                  </p>
                  <p className="mt-1 text-[12px] text-ink-faint">
                    {t(ORIGIN_LABEL_KEYS[skill.origin])} ·{' '}
                    {formatRelativeTime(skill.updatedAt, now)}
                  </p>
                </div>
                <Switch
                  label={t('skillEnableAria', [skill.title])}
                  checked={skill.enabled}
                  onCheckedChange={(checked) => onToggle(skill.name, checked)}
                />
              </div>

              <div className="mt-1.5 flex items-center justify-end gap-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[13px]"
                  aria-label={t('skillEditAria', [skill.title])}
                  onClick={() => {
                    setEditTarget(skill.name);
                    onRead(skill.name);
                  }}
                >
                  <Pencil size={11} />
                  {t('edit')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[13px] hover:bg-danger/10 hover:text-danger"
                  aria-label={t('skillDeleteAria', [skill.title])}
                  onClick={() => setConfirmName(confirmName === skill.name ? null : skill.name)}
                >
                  <Trash2 size={11} />
                  {t('delete')}
                </Button>
              </div>

              {confirmName === skill.name && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
                  <span className="text-[13px] text-danger">{t('skillDeleteWarn')}</span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="destructive"
                      size="sm"
                      className="h-7 rounded-md px-2 text-[13px]"
                      onClick={() => {
                        setConfirmName(null);
                        onDelete(skill.name);
                      }}
                    >
                      {t('confirmDelete')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[13px]"
                      onClick={() => setConfirmName(null)}
                    >
                      {t('cancel')}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 border-t border-line pt-2 text-[12px] leading-relaxed text-ink-faint">
        {t('skillFootnote')}
      </p>
    </Panel>
  );
}
