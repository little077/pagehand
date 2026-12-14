import { FileText, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ProfileMeta, ProfileRecord } from '@/lib/profile/types';
import { formatRelativeTime } from '@/lib/sessions/record';

interface ProfileSettingsPanelProps {
  profiles: ProfileMeta[];
  loading: boolean;
  detail: ProfileRecord | null;
  detailLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onRead: (name: string) => void;
  onDelete: (name: string) => void;
}

/**
 * 设置页「档案」分区：Agent 在求职这类流程里跨会话保存的长期资料（如简历档案）。
 * 只读查看 + 删除——写入一律由 Agent 经确认卡片完成，界面不提供绕过确认的编辑入口。
 */
export function ProfileSettingsPanel({
  profiles,
  loading,
  detail,
  detailLoading,
  error,
  onRefresh,
  onRead,
  onDelete,
}: ProfileSettingsPanelProps) {
  const [openName, setOpenName] = useState<string | null>(null);
  const [confirmName, setConfirmName] = useState<string | null>(null);

  // 进入分区时拉一次；onRefresh 每次渲染都会重建，不能进依赖数组。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在挂载时刷新一次
  useEffect(() => {
    onRefresh();
  }, []);

  useEffect(() => {
    if (!error) return;
    setOpenName(null);
  }, [error]);

  const now = Date.now();
  const visible = openName && detail?.name === openName ? detail : null;

  return (
    <section className="overflow-hidden rounded-[13px] border border-line bg-surface">
      <div className="flex items-start justify-between gap-3 border-b border-line px-3 py-2.5">
        <div>
          <h2 className="text-[11.5px] font-semibold text-ink">档案</h2>
          <p className="mt-0.5 text-[9px] leading-relaxed text-ink-soft">
            跨会话复用的长期资料（例如求职流程里的简历档案）。每次写入都要你先确认，这里可以查看或删除。
          </p>
        </div>
        <span className="mt-0.5 flex-shrink-0 text-ink-faint">
          <FileText size={15} />
        </span>
      </div>

      <div className="px-3 py-2.5">
        <div className="flex items-center gap-2 pb-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 px-2 text-[10.5px]"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw size={11} className={loading ? 'animate-spin' : undefined} />
            刷新
          </Button>
          <span className="ml-auto text-[9.5px] text-ink-faint">{profiles.length} 份</span>
        </div>

        {error && <p className="pb-2 text-[10px] leading-relaxed text-danger">{error}</p>}

        {loading ? (
          <p className="rounded-xl bg-app px-3 py-8 text-center text-[10px] leading-relaxed text-ink-faint">
            正在读取本机档案…
          </p>
        ) : profiles.length === 0 ? (
          <p className="rounded-xl bg-app px-3 py-8 text-center text-[10px] leading-relaxed text-ink-faint">
            还没有档案。用「求职投递」这类流程时，Agent
            解析完简历会先给你看摘要，经你确认后才保存到这里。
          </p>
        ) : (
          <ul className="space-y-2">
            {profiles.map((profile) => {
              const open = openName === profile.name;
              return (
                <li
                  key={profile.name}
                  className="rounded-[11px] border border-line bg-app px-2.5 py-2"
                >
                  <div className="flex items-start gap-2">
                    <FileText
                      size={13}
                      className="mt-0.5 flex-shrink-0 text-ink-soft"
                      strokeWidth={1.7}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11.5px] font-semibold text-ink">
                        {profile.name}
                      </p>
                      <p className="mt-0.5 text-[9px] text-ink-faint">
                        {profile.chars} 字 · {formatRelativeTime(profile.updatedAt, now)}更新
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[10px]"
                      aria-expanded={open}
                      aria-label={`查看档案 ${profile.name}`}
                      onClick={() => {
                        if (open) {
                          setOpenName(null);
                          return;
                        }
                        setOpenName(profile.name);
                        onRead(profile.name);
                      }}
                    >
                      {open ? '收起' : '查看'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[10px] hover:bg-danger/10 hover:text-danger"
                      aria-label={`删除档案 ${profile.name}`}
                      onClick={() =>
                        setConfirmName(confirmName === profile.name ? null : profile.name)
                      }
                    >
                      <Trash2 size={11} />
                      删除
                    </Button>
                  </div>

                  {open && (
                    <div className="mt-2 rounded-lg border border-line bg-surface p-2">
                      {detailLoading ? (
                        <p className="py-3 text-center text-[10px] text-ink-faint">
                          正在读取档案正文…
                        </p>
                      ) : visible ? (
                        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-sans text-[10px] leading-[1.65] text-ink">
                          {visible.content}
                        </pre>
                      ) : (
                        <p className="py-3 text-center text-[10px] text-ink-faint">
                          这份档案已经不在了，可能刚被删除。
                        </p>
                      )}
                    </div>
                  )}

                  {confirmName === profile.name && (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
                      <span className="text-[10px] text-danger">
                        删除后不能恢复，以后的新会话读不到它
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-7 rounded-md px-2 text-[10px]"
                          onClick={() => {
                            setConfirmName(null);
                            setOpenName(null);
                            onDelete(profile.name);
                          }}
                        >
                          确认删除
                        </Button>
                        <Button
                          type="button"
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
              );
            })}
          </ul>
        )}

        <p className="mt-3 border-t border-line pt-2 text-[9px] leading-relaxed text-ink-faint">
          档案只保存在这台电脑的浏览器里，读取时会随请求发给你自己配置的模型；写入走确认卡片，界面不提供直接编辑。
        </p>
      </div>
    </section>
  );
}
