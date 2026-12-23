import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BackupSettingsPanel } from '@/entrypoints/sidepanel/components/backup/BackupSettingsPanel';
import { CreateBackupDialog } from '@/entrypoints/sidepanel/components/backup/CreateBackupDialog';
import { RestoreBackupDialog } from '@/entrypoints/sidepanel/components/backup/RestoreBackupDialog';
import type { BackupManifest } from '@/lib/backup/types';

const noop = () => {};
const post = () => true;

function manifest(encrypted: boolean): BackupManifest {
  return {
    formatVersion: 1,
    app: 'pagehand',
    appVersion: '0.2.3',
    createdAt: 1_700_000_000_000,
    name: '我的备份',
    description: '',
    encrypted,
    ...(encrypted
      ? {
          encryption: {
            algo: 'AES-GCM' as const,
            kdf: 'PBKDF2' as const,
            hash: 'SHA-256' as const,
            iterations: 600_000,
            salt: 'c2FsdA==',
            iv: 'aXY=',
          },
        }
      : {}),
    categories: {
      sessions: { included: true, count: 2, files: true, cache: false },
      library: { included: true, count: 3 },
      memories: { included: false, count: 0 },
      settings: { included: true, count: 3 },
      credentials: { included: false, count: 0 },
    },
  };
}

describe('备份与恢复设置面板', () => {
  it('渲染本地备份、WebDAV 两个区块，不出现底部状态条', () => {
    const html = renderToStaticMarkup(createElement(BackupSettingsPanel, { post }));
    expect(html).toContain('本地备份');
    expect(html).toContain('创建备份');
    expect(html).toContain('从文件恢复');
    expect(html).toContain('WebDAV 备份');
    expect(html).not.toContain('<footer');
  });

  it('创建备份弹窗：默认不含模型密钥，只有勾选密钥并开启加密才出现口令框', () => {
    const local = renderToStaticMarkup(
      createElement(CreateBackupDialog, {
        target: 'local',
        busy: false,
        error: null,
        onCancel: noop,
        onSubmit: noop,
      }),
    );
    expect(local).toContain('导出备份');
    expect(local).toContain('会话记录');
    expect(local).toContain('包含会话产物（files/）');
    expect(local).toContain('模型密钥（API Key）');
    expect(local).not.toContain('加密口令');
    expect(local).not.toContain('未开启加密');

    const webdav = renderToStaticMarkup(
      createElement(CreateBackupDialog, {
        target: 'webdav',
        busy: false,
        error: null,
        onCancel: noop,
        onSubmit: noop,
      }),
    );
    expect(webdav).toContain('上传到 WebDAV');
  });

  it('恢复弹窗：加密包要求口令并展示清单；默认合并，可切到替换', () => {
    const html = renderToStaticMarkup(
      createElement(RestoreBackupDialog, {
        manifest: manifest(true),
        busy: false,
        error: null,
        onCancel: noop,
        onConfirm: noop,
      }),
    );
    expect(html).toContain('我的备份');
    expect(html).toContain('已加密');
    expect(html).toContain('备份口令');
    expect(html).toContain('会话记录');
    expect(html).toContain('2 项');
    expect(html).toContain('合并');
    expect(html).toContain('替换');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('开始恢复');
    expect(html).not.toContain('跨会话记忆');
  });

  it('恢复弹窗：未加密包不显示口令框', () => {
    const html = renderToStaticMarkup(
      createElement(RestoreBackupDialog, {
        manifest: manifest(false),
        busy: false,
        error: null,
        onCancel: noop,
        onConfirm: noop,
      }),
    );
    expect(html).not.toContain('备份口令');
    expect(html).not.toContain('已加密');
  });
});
