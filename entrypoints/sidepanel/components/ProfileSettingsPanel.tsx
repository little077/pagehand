import { FileText, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { ProfileMeta, ProfileRecord } from '@/lib/profile/types';
import { formatRelativeTime } from '@/lib/sessions/record';
import { t, useI18n } from '../lib/i18n';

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
  useI18n();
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
          <h2 className="text-[13px] font-semibold text-ink">{t('profilePanelTitle')}</h2>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-soft">
            {t('profilePanelDesc')}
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
            className="h-8 px-2 text-[13px]"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw size={11} className={loading ? 'animate-spin' : undefined} />
            {t('refresh')}
          </Button>
          <span className="ml-auto text-[12px] text-ink-faint">
            {t('profileCount', [String(profiles.length)])}
          </span>
        </div>

        {error && <p className="pb-2 text-[13px] leading-relaxed text-danger">{error}</p>}

        {loading ? (
          <p className="rounded-xl bg-app px-3 py-8 text-center text-[13px] leading-relaxed text-ink-faint">
            {t('profileLoading')}
          </p>
        ) : profiles.length === 0 ? (
          <p className="rounded-xl bg-app px-3 py-8 text-center text-[13px] leading-relaxed text-ink-faint">
            {t('profileEmpty')}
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
                      <p className="truncate text-[13px] font-semibold text-ink">{profile.name}</p>
                      <p className="mt-0.5 text-[12px] text-ink-faint">
                        {t('profileChars', [String(profile.chars)])} ·{' '}
                        {t('profileUpdated', [formatRelativeTime(profile.updatedAt, now)])}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[13px]"
                      aria-expanded={open}
                      aria-label={t('profileViewAria', [profile.name])}
                      onClick={() => {
                        if (open) {
                          setOpenName(null);
                          return;
                        }
                        setOpenName(profile.name);
                        onRead(profile.name);
                      }}
                    >
                      {open ? t('collapse') : t('view')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-[13px] hover:bg-danger/10 hover:text-danger"
                      aria-label={t('profileDeleteAria', [profile.name])}
                      onClick={() =>
                        setConfirmName(confirmName === profile.name ? null : profile.name)
                      }
                    >
                      <Trash2 size={11} />
                      {t('delete')}
                    </Button>
                  </div>

                  {open && (
                    <div className="mt-2 rounded-lg border border-line bg-surface p-2">
                      {detailLoading ? (
                        <p className="py-3 text-center text-[13px] text-ink-faint">
                          {t('profileDetailLoading')}
                        </p>
                      ) : visible ? (
                        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-sans text-[13px] leading-[1.65] text-ink">
                          {visible.content}
                        </pre>
                      ) : (
                        <p className="py-3 text-center text-[13px] text-ink-faint">
                          {t('profileGone')}
                        </p>
                      )}
                    </div>
                  )}

                  {confirmName === profile.name && (
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger/[0.05] px-2.5 py-1.5">
                      <span className="text-[13px] text-danger">{t('profileDeleteWarn')}</span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-7 rounded-md px-2 text-[13px]"
                          onClick={() => {
                            setConfirmName(null);
                            setOpenName(null);
                            onDelete(profile.name);
                          }}
                        >
                          {t('confirmDelete')}
                        </Button>
                        <Button
                          type="button"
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
              );
            })}
          </ul>
        )}

        <p className="mt-3 border-t border-line pt-2 text-[12px] leading-relaxed text-ink-faint">
          {t('profileFootnote')}
        </p>
      </div>
    </section>
  );
}
