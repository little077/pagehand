import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  type BackupBundle,
  packBackupArchive,
  readBackupManifest,
  unpackBackupArchive,
} from '@/lib/backup/archive';
import { BackupError } from '@/lib/backup/types';

function manifestBundle(): BackupBundle {
  return {
    manifest: {
      formatVersion: 1,
      app: 'pagehand',
      appVersion: '0.2.3',
      createdAt: 1_700_000_000_000,
      name: '测试备份',
      description: '',
      encrypted: false,
      categories: {
        sessions: { included: true, count: 1, files: true, cache: false },
        library: { included: false, count: 0 },
        memories: { included: false, count: 0 },
        settings: { included: false, count: 0 },
        credentials: { included: false, count: 0 },
      },
    },
    files: {
      'sessions/s-1.json': strToU8('{"ok":true}'),
      'blobs/abc': new Uint8Array([1, 2, 3, 4]),
    },
  };
}

describe('备份归档格式', () => {
  it('明文包可以读 manifest 并完整往返 payload', async () => {
    const { bytes, manifest } = await packBackupArchive(manifestBundle());
    expect(manifest.encrypted).toBe(false);
    expect(readBackupManifest(bytes).name).toBe('测试备份');

    const unpacked = await unpackBackupArchive(bytes);
    expect(unpacked.manifest.encrypted).toBe(false);
    expect(new TextDecoder().decode(unpacked.files['sessions/s-1.json'])).toBe('{"ok":true}');
    expect(unpacked.files['blobs/abc']).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('口令加密只隐藏 payload，manifest 保持可读；错口令被拒绝', async () => {
    const { bytes, manifest } = await packBackupArchive(manifestBundle(), 'correct horse');
    expect(manifest.encrypted).toBe(true);
    expect(manifest.encryption?.algo).toBe('AES-GCM');

    const preview = readBackupManifest(bytes);
    expect(preview.encrypted).toBe(true);
    expect(preview.name).toBe('测试备份');
    expect(preview.categories.sessions.count).toBe(1);

    await expect(unpackBackupArchive(bytes)).rejects.toMatchObject({ code: 'passwordRequired' });
    await expect(unpackBackupArchive(bytes, 'wrong')).rejects.toMatchObject({
      code: 'wrongPassword',
    });

    const unpacked = await unpackBackupArchive(bytes, 'correct horse');
    expect(new TextDecoder().decode(unpacked.files['sessions/s-1.json'])).toBe('{"ok":true}');
    expect(unpacked.files['blobs/abc']).toEqual(new Uint8Array([1, 2, 3, 4]));
  });

  it('拒绝不安全的 payload 路径与损坏的压缩包', async () => {
    const bundle = manifestBundle();
    bundle.files['../escape.txt'] = strToU8('x');
    await expect(packBackupArchive(bundle)).rejects.toBeInstanceOf(BackupError);

    await expect(unpackBackupArchive(strToU8('not a zip'))).rejects.toMatchObject({
      code: 'invalidArchive',
    });
  });

  it('加密包里出现额外文件视为损坏的容器', async () => {
    const { bytes } = await packBackupArchive(manifestBundle(), 'pw');
    const entries = (await import('fflate')).unzipSync(bytes);
    const tampered = zipSync({
      ...entries,
      'payload/evil.json': strToU8('{}'),
    });
    await expect(unpackBackupArchive(tampered, 'pw')).rejects.toMatchObject({
      code: 'invalidArchive',
    });
  });
});
