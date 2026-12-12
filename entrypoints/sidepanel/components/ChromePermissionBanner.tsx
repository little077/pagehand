import { Check, ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { requestBrowserPermission } from '../lib/browser-permissions';

interface ChromePermissionBannerProps {
  /** 缺的权限 id，例如 `bookmarks`。 */
  permission: string;
  label: string;
  /** 授权成功后继续刚才那一轮；由调用方决定怎么续跑。 */
  onGranted: () => void;
  onDismiss: () => void;
}

/**
 * 工具报 `permission_missing` 时出现的一条授权条。
 *
 * 弹的是浏览器原生确认框：`permissions.request` 必须在用户手势里调用，所以按钮只能在这里，
 * 不能由后台工具代申请。授权后把控制权交回给调用方续跑。
 */
export function ChromePermissionBanner({
  permission,
  label,
  onGranted,
  onDismiss,
}: ChromePermissionBannerProps) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function grant() {
    setBusy(true);
    setFailed(false);
    const granted = await requestBrowserPermission(permission);
    setBusy(false);
    if (granted) {
      onGranted();
      return;
    }
    setFailed(true);
  }

  return (
    <div className="mb-2 rounded-[12px] border border-brand/25 bg-brand/[0.06] px-3 py-2.5">
      <div className="flex items-start gap-2">
        <ShieldAlert size={13} className="mt-px flex-none text-brand-strong" />
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[11px] font-semibold leading-snug text-ink">
            继续需要「{label}」权限
          </p>
          <p className="mt-0.5 text-[10px] leading-relaxed text-ink-soft">
            点「允许并继续」会弹出浏览器的原生确认框；只授权这一项，之后可以在 设置 → 浏览器权限
            里撤销。
          </p>
          {failed ? (
            <p className="mt-1 text-[10px] leading-relaxed text-danger">
              没有获得权限，任务会停在这里。需要时再点一次，或者先去 设置 → 浏览器权限 打开。
            </p>
          ) : null}
        </div>
        <div className="flex flex-none items-center gap-1">
          <Button
            size="sm"
            className="h-7 gap-1 px-2 text-[10px]"
            disabled={busy}
            onClick={() => void grant()}
          >
            <Check size={11} />
            {busy ? '等待确认…' : '允许并继续'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="size-7 p-0"
            aria-label="稍后再说"
            onClick={onDismiss}
          >
            <X size={12} />
          </Button>
        </div>
      </div>
    </div>
  );
}
