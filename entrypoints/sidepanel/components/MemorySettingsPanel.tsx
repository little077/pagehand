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
  MEMORY_KIND_LABELS,
  MEMORY_KINDS,
  MEMORY_MAX_COUNT,
  type MemoryKind,
  type MemoryLogEntry,
} from '@/lib/memory/types';
import { formatRelativeTime } from '@/lib/sessions/record';
import { cn } from '@/lib/utils';

const ORIGIN_LABEL: Record<MemoryView['origin'], string> = {
  user: '你添加的',
  model: 'Agent 写的',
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

function scopeLabel(scope: MemoryView['scope']): string {
  return scope === 'global' ? '所有网站' : `仅 ${scope.slice('site:'.length)}`;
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
  const chars = [...form.content].length;
  const ready =
    form.content.trim() !== '' && (form.scopeMode === 'global' || form.host.trim() !== '');

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <Label htmlFor="ph-memory-content">记住什么</Label>
          <span className="text-[9px] text-ink-faint">
            {chars} / {MEMORY_CONTENT_MAX_CHARS}
          </span>
        </div>
        <Textarea
          id="ph-memory-content"
          value={form.content}
          rows={4}
          placeholder="例如：我只投 Agent 相关岗位，回答先给结论"
          maxLength={MEMORY_CONTENT_MAX_CHARS}
          aria-invalid={form.content.trim() === ''}
          onChange={(event) => onChange({ ...form, content: event.target.value })}
        />
        <p className="text-[9.5px] leading-relaxed text-ink-faint">
          写成一句独立可读的话。密码、验证码、银行卡、证件号不要填；步骤和流程请存成技能。
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-memory-kind">类型</Label>
        <Select
          value={form.kind}
          onValueChange={(value) => onChange({ ...form, kind: value as MemoryKind })}
        >
          <SelectTrigger id="ph-memory-kind" aria-label="选择记忆类型">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MEMORY_KINDS.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {MEMORY_KIND_LABELS[kind]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="ph-memory-scope">生效范围</Label>
        <Select
          value={form.scopeMode}
          onValueChange={(value) => onChange({ ...form, scopeMode: value as ScopeMode })}
        >
          <SelectTrigger id="ph-memory-scope" aria-label="选择生效范围">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="global">所有网站</SelectItem>
            <SelectItem value="site">只在某个网站</SelectItem>
          </SelectContent>
        </Select>
        {form.scopeMode === 'site' && (
          <Input
            id="ph-memory-host"
            value={form.host}
            placeholder="例如 zhipin.com"
            aria-label="网站域名"
            aria-invalid={form.host.trim() === ''}
            onChange={(event) => onChange({ ...form, host: event.target.value })}
          />
        )}
        <p className="text-[9.5px] leading-relaxed text-ink-faint">
          只在某个网站成立的口径选「只在某个网站」，别的网站不会看到它，也不会进入常驻提示。
        </p>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-[11px] border border-line bg-app px-2.5 py-2">
        <div className="min-w-0">
          <p className="text-[10.5px] font-medium text-ink">放进常驻段</p>
          <p className="mt-0.5 text-[9px] leading-relaxed text-ink-soft">
            置顶后每次会话都会带上它（全局范围生效）；不置顶时需要时由 Agent 检索。
          </p>
        </div>
        <Switch
          label="放进常驻段"
          checked={form.pinned}
          onCheckedChange={(checked) => onChange({ ...form, pinned: checked })}
        />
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
            const scope = form.scopeMode === 'global' ? 'global' : `site:${form.host.trim()}`;
            onSave({
              content: form.content.trim(),
              kind: form.kind,
              scope,
              pinned: form.pinned,
            });
          }}
        >
          {editing ? '保存修改' : '保存记忆'}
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
        title={editingId ? '编辑记忆' : '添加记忆'}
        description="一句独立可读的话；保存后可在以后会话里被用到，随时能改或删。"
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
      title="记忆"
      description="让 Agent 记住你的偏好和口径；跨会话仍然成立，随时可以改或删。"
      icon={<Brain size={15} />}
    >
      <div className="flex items-start justify-between gap-3 border-b border-line pb-2.5">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-ink">启用跨会话记忆</p>
          <p className="mt-0.5 text-[9px] leading-relaxed text-ink-soft">
            关闭后不再把记忆放进系统提示，Agent 也不能调用 memory
            工具；已保存的记忆仍留在这里，不会被删除。
          </p>
        </div>
        <Switch
          label="启用跨会话记忆"
          checked={memoryEnabled}
          onCheckedChange={onToggleMemoryEnabled}
        />
      </div>

      <div className="flex items-center gap-2 py-2">
        <Button
          size="sm"
          className="h-8 rounded-lg px-2.5 text-[10.5px]"
          onClick={() => {
            setForm(EMPTY_FORM);
            setEditingId(null);
            setEditorOpen(true);
          }}
        >
          <Plus size={12} />
          添加记忆
        </Button>
        <Button variant="ghost" size="sm" className="h-8 px-2 text-[10.5px]" onClick={onRefresh}>
          刷新
        </Button>
        <span className="ml-auto text-[9.5px] text-ink-faint">
          {memories.length} / {MEMORY_MAX_COUNT}
        </span>
      </div>

      <div className="mb-2 flex items-center gap-2 rounded-[11px] border border-line bg-app px-2.5 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-medium text-ink">整理记忆</p>
          <p className="mt-0.5 text-[9px] leading-relaxed text-ink-soft">
            让模型通读启用的记忆：合并相似重复、停用矛盾或过时的条目；不新增，停用不删除。
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-7 flex-shrink-0 px-2 text-[10px]"
          disabled={organizing}
          aria-label="立即整理记忆"
          onClick={onOrganize}
        >
          {organizing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
          {organizing ? '整理中…' : '立即整理'}
        </Button>
      </div>

      {error && <p className="pb-2 text-[10px] leading-relaxed text-danger">{error}</p>}
      {notice && !error && (
        <p className="pb-2 text-[10px] leading-relaxed text-ink-soft">{notice}</p>
      )}

      {loading ? (
        <p className="rounded-xl bg-app px-3 py-8 text-center text-[10px] leading-relaxed text-ink-faint">
          正在读取本机记忆…
        </p>
      ) : memories.length === 0 ? (
        <p className="rounded-xl bg-app px-3 py-8 text-center text-[10px] leading-relaxed text-ink-faint">
          还没有记忆。对 Agent 说「记住…」，或者点上面的「添加记忆」。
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
                    <p className="break-words text-[11.5px] leading-relaxed text-ink">
                      {memory.content}
                      {!memory.enabled && (
                        <span className="ml-1 text-[9px] text-ink-faint">
                          已停用{memory.disabledReason ? `：${memory.disabledReason}` : ''}
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-[9px] text-ink-faint">
                      {MEMORY_KIND_LABELS[memory.kind]} · {scopeLabel(memory.scope)} ·{' '}
                      {ORIGIN_LABEL[memory.origin]} · {formatRelativeTime(memory.updatedAt, now)}
                      {memory.auto
                        ? ` · 最近自动${memory.auto.kind === 'extract' ? '提炼' : '整理'}于 ${formatRelativeTime(memory.auto.at, now)}`
                        : ''}
                    </p>
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="flex items-center gap-1.5 text-[9.5px] text-ink-soft">
                    置顶
                    <Switch
                      label={`置顶记忆：${label}`}
                      checked={memory.pinned}
                      onCheckedChange={(checked) => onToggle(memory.id, { pinned: checked })}
                    />
                  </span>
                  <span className="flex items-center gap-1.5 text-[9.5px] text-ink-soft">
                    启用
                    <Switch
                      label={`启用记忆：${label}`}
                      checked={memory.enabled}
                      onCheckedChange={(checked) => onToggle(memory.id, { enabled: checked })}
                    />
                  </span>
                  <div className="ml-auto flex items-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[10px]"
                      aria-label={`编辑记忆：${label}`}
                      onClick={() => {
                        setForm(formFromMemory(memory));
                        setEditingId(memory.id);
                        setEditorOpen(true);
                      }}
                    >
                      <Pencil size={11} />
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[10px] hover:bg-danger/10 hover:text-danger"
                      aria-label={`删除记忆：${label}`}
                      onClick={() => setConfirmId(confirmId === memory.id ? null : memory.id)}
                    >
                      <Trash2 size={11} />
                      删除
                    </Button>
                  </div>
                </div>

                {confirmId === memory.id && (
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
                    <span className="text-[10px] text-danger">
                      删除后不能恢复，以后会话不会再看到
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="destructive"
                        size="sm"
                        className="h-7 rounded-md px-2 text-[10px]"
                        onClick={() => {
                          setConfirmId(null);
                          onDelete(memory.id);
                        }}
                      >
                        确认删除
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-[10px]"
                        onClick={() => setConfirmId(null)}
                      >
                        取消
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
              <span className="text-[10px] text-danger">
                要清除全部 {memories.length} 条记忆吗？
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-7 rounded-md px-2 text-[10px]"
                  onClick={() => {
                    setConfirmClear(false);
                    onClear();
                  }}
                >
                  确认清除
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[10px]"
                  onClick={() => setConfirmClear(false)}
                >
                  取消
                </Button>
              </div>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[10px] text-danger hover:bg-danger/[0.06] hover:text-danger"
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={11} />
              清除全部记忆
            </Button>
          )}
        </div>
      )}

      {logs.length > 0 && (
        <div className="mt-3 border-t border-line pt-2">
          <p className="text-[10px] font-medium text-ink">最近整理记录</p>
          <ul className="mt-1.5 space-y-1.5">
            {logs.slice(0, 3).map((log) => (
              <li key={log.id} className="rounded-[10px] border border-line bg-app px-2.5 py-2">
                <p className="text-[9.5px] leading-relaxed text-ink-soft">
                  {formatRelativeTime(log.at, now)} ·{' '}
                  {log.kind === 'extract' ? '自动提炼' : '立即整理'} · {log.summary}
                </p>
                {log.details.length > 0 && (
                  <ul className="mt-1 space-y-0.5">
                    {log.details.map((detail) => (
                      <li
                        key={`${log.id}:${detail}`}
                        className="break-words text-[9px] leading-relaxed text-ink-faint"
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

      <p className="mt-3 border-t border-line pt-2 text-[9px] leading-relaxed text-ink-faint">
        记忆只保存在这台电脑的浏览器里，不会上传到 Pagehand
        服务器；但会随请求发给你自己配置的模型。写入、修改、删除都会立即生效。
      </p>
    </Panel>
  );
}
