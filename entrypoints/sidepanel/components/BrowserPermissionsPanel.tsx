import { Check, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  BROWSER_PERMISSIONS,
  containsBrowserPermission,
  removeBrowserPermission,
  requestBrowserPermission,
} from '../lib/browser-permissions';

/**
 * 浏览器权限面板：书签 / 历史 / 下载这类权限安装时不申请，这里按需开、可随时撤。
 * 授权必须在用户点击里发起（`permissions.request` 要求用户手势），所以按钮放在这里，
 * 不能由工具在后台代申请。
 */
export function BrowserPermissionsPanel() {
  const [granted, setGranted] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const entries = await Promise.all(
      BROWSER_PERMISSIONS.map(
        async (entry) => [entry.id, await containsBrowserPermission(entry.id)] as const,
      ),
    );
    setGranted(Object.fromEntries(entries));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function toggle(id: string, label: string, grantedNow: boolean) {
    setBusy(id);
    setMessage(null);
    const changed = grantedNow
      ? await removeBrowserPermission(id)
      : await requestBrowserPermission(id);
    setBusy(null);
    if (!grantedNow && !changed) {
      // 用户点了浏览器原生弹窗的「取消」时也会走到这里，不当作错误。
      setMessage(`没有获得「${label}」权限。需要用到时再点一次就行。`);
      await refresh();
      return;
    }
    await refresh();
    setMessage(grantedNow ? `已撤销「${label}」权限` : `已允许「${label}」`);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-[10px] border border-line bg-surface px-3 py-2.5 text-[10px] leading-relaxed text-ink-soft">
        <ShieldCheck size={13} className="mt-px flex-none text-brand-strong" />
        <p className="m-0">
          这些权限只给 <span className="font-medium text-ink">chrome_api</span> 用：读浏览器数据、
          整理书签、看下载。安装时不会申请，第一次用到某项时才需要点「允许」；授权按浏览器记住，
          随时可以在这里撤销。
        </p>
      </div>

      {BROWSER_PERMISSIONS.map((entry) => {
        const allowed = granted[entry.id] === true;
        return (
          <div
            key={entry.id}
            className="flex items-start justify-between gap-3 rounded-[10px] border border-line bg-surface px-3 py-2.5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-ink">
                {entry.label}
                {allowed ? <Check size={11} className="text-success" /> : null}
              </div>
              <p className="mt-0.5 text-[10px] leading-relaxed text-ink-soft">{entry.summary}</p>
            </div>
            <Button
              variant={allowed ? 'ghost' : 'outline'}
              size="sm"
              className={cn(
                'h-7 flex-none px-2 text-[10px]',
                !allowed && 'border-brand/30 text-brand-strong',
              )}
              disabled={busy === entry.id}
              onClick={() => void toggle(entry.id, entry.label, allowed)}
            >
              {busy === entry.id ? '处理中…' : allowed ? '撤销' : '允许'}
            </Button>
          </div>
        );
      })}

      {message ? <p className="m-0 text-[10px] leading-relaxed text-ink-soft">{message}</p> : null}
    </div>
  );
}
