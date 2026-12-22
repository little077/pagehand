import { useCallback, useEffect, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import {
  BROWSER_PERMISSIONS,
  containsBrowserPermission,
  removeBrowserPermission,
  requestBrowserPermission,
} from '../lib/browser-permissions';
import { t, useI18n } from '../lib/i18n';
import { SettingsPanel, SettingsRow } from './SettingsLayout';

/**
 * 浏览器权限面板：书签 / 历史 / 下载这类权限安装时不申请，这里按需开、可随时撤。
 * 授权必须在用户点击里发起（`permissions.request` 要求用户手势），所以开关放在这里，
 * 不能由工具在后台代申请。
 */
export function BrowserPermissionsPanel() {
  useI18n();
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
      // 用户关掉了浏览器原生授权弹窗时也会走到这里，不当作错误。
      setMessage(t('permDeniedHint', [label]));
      await refresh();
      return;
    }
    await refresh();
    setMessage(grantedNow ? t('permRevoked', [label]) : t('permGranted', [label]));
  }

  return (
    <div className="space-y-2.5">
      <SettingsPanel divided>
        {BROWSER_PERMISSIONS.map((entry) => {
          const allowed = granted[entry.id] === true;
          return (
            <SettingsRow key={entry.id} title={entry.label} help={entry.summary}>
              <Switch
                label={t('permSwitchLabel', [entry.label])}
                checked={allowed}
                disabled={busy === entry.id}
                onCheckedChange={() => void toggle(entry.id, entry.label, allowed)}
              />
            </SettingsRow>
          );
        })}
      </SettingsPanel>
      {message ? (
        <p className="m-0 px-1 text-[12px] leading-relaxed text-ink-soft">{message}</p>
      ) : null}
    </div>
  );
}
