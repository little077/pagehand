import { Mail, QrCode, Tv } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { copyToClipboard } from '../lib/clipboard';
import { t, useI18n } from '../lib/i18n';
import { openExternalUrl } from '../lib/open-external';
import { Toast } from './Toast';

export const ABOUT_LINKS = {
  site: 'https://zixi-jushi-g5moyonk8f1.qoder.zone/',
  repo: 'https://github.com/little077/pagehand',
  issues: 'https://github.com/little077/pagehand/issues',
  license: 'https://github.com/little077/pagehand/blob/main/LICENSE',
  bilibili: 'https://space.bilibili.com/191826288',
  email: '1837687575@qq.com',
} as const;

/** 公众号二维码，放在 public/ 下，由扩展页直接引用。 */
export const WECHAT_QR_SRC = '/wechat-official-qr.jpg';

const CARD_CLASS =
  'group flex min-w-0 items-center gap-2 rounded-[11px] border border-line bg-surface px-2.5 py-2 transition hover:border-brand-strong/50 hover:bg-brand/[0.05]';

const ICON_CLASS =
  'flex size-7 flex-shrink-0 items-center justify-center rounded-[8px] border border-line bg-app text-ink-soft transition group-hover:text-brand';

/**
 * 外部链接保留 href（可右键复制地址），点击时阻止默认导航并统一走 tabs.create；
 * 不调用 window 的 open，符合扩展页的跳转约束。
 */
function ExternalLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      className={className}
      onClick={(event) => {
        event.preventDefault();
        openExternalUrl(href);
      }}
    >
      {children}
    </a>
  );
}

function CardBody({ icon, label, handle }: { icon: ReactNode; label: string; handle: string }) {
  return (
    <>
      <span className={ICON_CLASS}>{icon}</span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-[13px] font-medium text-ink">{label}</span>
        <span className="block truncate text-[12px] text-ink-soft">{handle}</span>
      </span>
    </>
  );
}

const LINK_CLASS = 'underline underline-offset-2 hover:text-ink';

export function AboutSettingsPanel({ version }: { version: string }) {
  useI18n();
  const [qrOpen, setQrOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function copyEmail() {
    const ok = await copyToClipboard(ABOUT_LINKS.email);
    setToast(
      ok
        ? t('aboutEmailCopied', [ABOUT_LINKS.email])
        : t('aboutEmailCopyFailed', [ABOUT_LINKS.email]),
    );
  }

  return (
    <>
      <div className="mb-3.5">
        <div className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-brand-strong">
          <span className="size-1.5 rounded-full bg-success" />
          Version {version}
        </div>
        <h1 className="font-serif text-[19px] font-semibold leading-tight tracking-tight text-ink">
          {t('aboutTitle')}
        </h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-soft">{t('aboutDesc')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-soft">
        <ExternalLink href={ABOUT_LINKS.site} className={LINK_CLASS}>
          {t('aboutSite')}
        </ExternalLink>
        <span>·</span>
        <ExternalLink href={ABOUT_LINKS.repo} className={LINK_CLASS}>
          GitHub
        </ExternalLink>
        <span>·</span>
        <ExternalLink href={ABOUT_LINKS.license} className={LINK_CLASS}>
          AGPL-3.0-only
        </ExternalLink>
        <span>·</span>
        <ExternalLink href={ABOUT_LINKS.issues} className={LINK_CLASS}>
          {t('aboutIssues')}
        </ExternalLink>
      </div>
      <p className="mt-1.5 text-[12px] text-ink-faint">{t('aboutLicenseNote')}</p>

      <div className="mt-5 space-y-2.5">
        <div className="flex items-center gap-3">
          <p className="text-[13px] font-medium text-ink">{t('aboutFollowAuthor')}</p>
          <div className="h-px flex-1 bg-line" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button
            type="button"
            variant="ghost"
            aria-label={t('aboutWechatAria')}
            className={cn(CARD_CLASS, 'h-auto w-full justify-start whitespace-normal font-normal')}
            onClick={() => setQrOpen(true)}
          >
            <CardBody
              icon={<QrCode size={16} />}
              label={t('aboutWechatLabel')}
              handle={t('aboutWechatHandle')}
            />
          </Button>

          <ExternalLink href={ABOUT_LINKS.bilibili} className={CARD_CLASS}>
            <CardBody
              icon={<Tv size={16} />}
              label={t('aboutBilibiliLabel')}
              handle={t('aboutBilibiliHandle')}
            />
          </ExternalLink>

          <Button
            type="button"
            variant="ghost"
            aria-label={t('aboutCopyEmailAria', [ABOUT_LINKS.email])}
            className={cn(CARD_CLASS, 'h-auto w-full justify-start whitespace-normal font-normal')}
            onClick={() => {
              void copyEmail();
            }}
          >
            <CardBody
              icon={<Mail size={16} />}
              label={t('aboutEmailLabel')}
              handle={ABOUT_LINKS.email}
            />
          </Button>
        </div>
      </div>

      <Dialog open={qrOpen} title={t('aboutWechatLabel')} onClose={() => setQrOpen(false)}>
        <div className="flex flex-col items-center gap-2.5">
          <img
            src={WECHAT_QR_SRC}
            alt={t('aboutWechatAlt')}
            width={208}
            height={208}
            className="size-52 rounded-[12px] border border-line object-contain"
          />
          <p className="text-center text-[13px] leading-relaxed text-ink-soft">
            {t('aboutWechatScan')}
          </p>
        </div>
      </Dialog>
      <Toast message={toast} onDismiss={() => setToast(null)} />
    </>
  );
}
