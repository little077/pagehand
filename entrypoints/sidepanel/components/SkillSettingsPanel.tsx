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

const ORIGIN_LABEL: Record<SkillView['origin'], string> = {
  user: '你写的',
  model: 'Agent 写的',
  import: '导入的',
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
  const ready =
    form.name.trim() !== '' && form.description.trim() !== '' && form.body.trim() !== '';

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="ph-skill-name">名字</Label>
        <Input
          id="ph-skill-name"
          value={form.name}
          disabled={editing !== null}
          placeholder="例如 comment-inventory"
          maxLength={64}
          onChange={(event) => onChange({ ...form, name: event.target.value })}
        />
        <p className="text-[9.5px] leading-relaxed text-ink-faint">
          小写字母、数字和连字符，也是存放的目录名；中文名写到下面。
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-skill-title">显示名</Label>
        <Input
          id="ph-skill-title"
          value={form.title}
          placeholder="例如 评论盘点"
          maxLength={32}
          onChange={(event) => onChange({ ...form, title: event.target.value })}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-skill-description">什么时候用</Label>
        <Input
          id="ph-skill-description"
          value={form.description}
          placeholder="例如 统计页面评论总数并抽样，适用于需要滚动加载评论区时"
          maxLength={500}
          aria-invalid={form.description.trim() === ''}
          onChange={(event) => onChange({ ...form, description: event.target.value })}
        />
        <p className="text-[9.5px] leading-relaxed text-ink-faint">
          这是模型判断「该不该用这条技能」的唯一依据：既写做什么，也写什么时候用。
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-skill-body">正文</Label>
        <Textarea
          id="ph-skill-body"
          value={form.body}
          rows={12}
          placeholder={'1. 先 inspect 找容器\n2. collect 带 scroll 滚到底\n3. 只报总数和前 10 条'}
          aria-invalid={form.body.trim() === ''}
          onChange={(event) => onChange({ ...form, body: event.target.value })}
        />
        <p className="text-[9.5px] leading-relaxed text-ink-faint">
          写步骤、坑和怎么算做完；不要写具体网址、账号或订单号。
        </p>
      </div>

      {error && <p className="text-[10px] leading-relaxed text-danger">{error}</p>}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          取消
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
          {editing ? '保存修改' : '保存技能'}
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
          <h2 className="text-[11.5px] font-semibold text-ink">{title}</h2>
          {description && (
            <p className="mt-0.5 text-[9px] leading-relaxed text-ink-soft">{description}</p>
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
        title={editing ? '编辑技能' : '新建技能'}
        description="保存后它会在以后每个会话的系统提示里出现一行简介，匹配到同类任务时才读正文。"
        icon={<Sparkles size={15} />}
      >
        {detailLoading && editTarget ? (
          <p className="px-1 py-6 text-center text-[10px] leading-relaxed text-ink-faint">
            正在读取技能正文…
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
      title="技能"
      description="把跑通的流程存成技能；以后遇到同类任务，或你在输入框里用 / 引用它时，它会先读这份说明再做。"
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
                    <p className="text-[11px] font-semibold text-ink">
                      内置模板 · {template.title}
                      {template.flow && (
                        <span className="ml-1.5 rounded-full border border-brand/25 bg-surface px-1.5 py-px text-[8px] font-normal text-brand-strong">
                          绑定流程
                        </span>
                      )}
                      {isInstalled && (
                        <span className="ml-1 text-[8px] font-normal text-ink-faint">
                          {current ? '已是最新版' : current === false ? '与内置版不同' : '已安装'}
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[9.5px] leading-relaxed text-ink-soft">
                      {template.hint}
                    </p>
                    {current === false && (
                      <p className="mt-1 text-[10px] text-ink-soft">
                        已安装旧版或自定义版本。覆盖更新会替换本地修改。
                      </p>
                    )}
                    {problem && <p className="mt-1 text-[9.5px] text-danger">{problem}</p>}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 flex-none px-2 text-[10px]"
                    disabled={loading || Boolean(problem) || current === true}
                    aria-label={`${isInstalled ? '覆盖更新' : '安装'}内置技能模板 ${template.title}`}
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
                    {isInstalled ? '覆盖更新' : '安装'}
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
          className="h-8 rounded-lg px-2.5 text-[10.5px]"
          onClick={() => {
            setForm(EMPTY_FORM);
            setEditing(null);
            setEditorOpen(true);
          }}
        >
          <Plus size={12} />
          新建技能
        </Button>
        <Button variant="ghost" size="sm" className="h-8 px-2 text-[10.5px]" onClick={onRefresh}>
          刷新
        </Button>
        <span className="ml-auto text-[9.5px] text-ink-faint">{skills.length} 个</span>
      </div>

      {error && <p className="pb-2 text-[10px] leading-relaxed text-danger">{error}</p>}

      {loading ? (
        <p className="rounded-xl bg-app px-3 py-8 text-center text-[10px] leading-relaxed text-ink-faint">
          正在读取本机技能…
        </p>
      ) : skills.length === 0 ? (
        <p className="rounded-xl bg-app px-3 py-8 text-center text-[10px] leading-relaxed text-ink-faint">
          还没有技能。可以让 Agent 做完一件事后说「把这个流程存成技能」，也可以在这里手写一份。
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
                  <p className="truncate text-[11.5px] font-semibold text-ink" title={skill.name}>
                    {skill.title}
                    {skill.flow && (
                      <span className="ml-1.5 rounded-full border border-brand/25 bg-brand/[0.06] px-1.5 py-px text-[8px] font-normal text-brand-strong">
                        流程技能
                      </span>
                    )}
                    {!skill.enabled && (
                      <span className="ml-1 text-[9px] text-ink-faint">已停用</span>
                    )}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[10px] leading-relaxed text-ink-soft">
                    {skill.description}
                  </p>
                  <p className="mt-1 text-[9px] text-ink-faint">
                    {ORIGIN_LABEL[skill.origin]} · {formatRelativeTime(skill.updatedAt, now)}
                  </p>
                </div>
                <Switch
                  label={`启用技能 ${skill.title}`}
                  checked={skill.enabled}
                  onCheckedChange={(checked) => onToggle(skill.name, checked)}
                />
              </div>

              <div className="mt-1.5 flex items-center justify-end gap-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[10px]"
                  aria-label={`编辑技能 ${skill.title}`}
                  onClick={() => {
                    setEditTarget(skill.name);
                    onRead(skill.name);
                  }}
                >
                  <Pencil size={11} />
                  编辑
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[10px] hover:bg-danger/10 hover:text-danger"
                  aria-label={`删除技能 ${skill.title}`}
                  onClick={() => setConfirmName(confirmName === skill.name ? null : skill.name)}
                >
                  <Trash2 size={11} />
                  删除
                </Button>
              </div>

              {confirmName === skill.name && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
                  <span className="text-[10px] text-danger">删除后不再出现在以后的会话里</span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="destructive"
                      size="sm"
                      className="h-7 rounded-md px-2 text-[10px]"
                      onClick={() => {
                        setConfirmName(null);
                        onDelete(skill.name);
                      }}
                    >
                      确认删除
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[10px]"
                      onClick={() => setConfirmName(null)}
                    >
                      取消
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 border-t border-line pt-2 text-[9px] leading-relaxed text-ink-faint">
        技能存在这台电脑的浏览器里，和会话文件分开保存；最多 50
        个。停用只是让它不自动命中，在输入框里用 / 仍然可以手动引用。
      </p>
    </Panel>
  );
}
