import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { base64ToBytes, concatBytes } from '@/lib/backup/binary';
import { handleBackupRequest } from '@/lib/backup/service';
import type { BgToUi, UiToBg } from '@/lib/ipc/protocol';
import { listMemories, saveMemory } from '@/lib/memory/store';
import { clearAllSessions } from '@/lib/sessions/store';

beforeEach(async () => {
  fakeBrowser.reset();
  await clearAllSessions();
});

function deps(emit: (message: BgToUi) => void) {
  return {
    emit,
    beforeRestore: vi.fn(async () => {}),
    afterRestore: vi.fn(async () => {}),
  };
}

describe('后台备份消息', () => {
  it('本地导出按块返回 zip，恢复按块上传并在写库前停会话', async () => {
    await saveMemory({ content: '需要备份的记忆', kind: 'fact', scope: 'global' });
    const emitted: BgToUi[] = [];
    const serviceDeps = deps((message) => emitted.push(message));

    const options = {
      name: '测试',
      categories: ['memories' as const],
      includeFiles: false,
      includeCache: false,
      password: 'pw',
    };
    await handleBackupRequest(
      { type: 'backup_create_local', requestId: 'r1', options } as UiToBg,
      serviceDeps,
    );

    const start = emitted.find((message) => message.type === 'backup_export_start');
    expect(start).toMatchObject({ type: 'backup_export_start', requestId: 'r1' });
    const chunks = emitted
      .filter((message) => message.type === 'backup_export_chunk')
      .map((message) => base64ToBytes((message as { base64: string }).base64));
    expect(emitted.at(-1)).toMatchObject({ type: 'backup_export_done', requestId: 'r1' });
    const bytes = concatBytes(chunks);

    await clearAllSessions();
    expect(await listMemories()).toEqual([]);

    const requestId = 'r2';
    const chunkSize = 64;
    await handleBackupRequest(
      {
        type: 'backup_restore_begin',
        requestId,
        totalBytes: bytes.length,
        categories: ['memories'],
        strategy: 'merge',
        password: 'pw',
      },
      serviceDeps,
    );
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      const chunk = bytes.subarray(offset, offset + chunkSize);
      let base64 = '';
      for (const byte of chunk) base64 += String.fromCharCode(byte);
      await handleBackupRequest(
        { type: 'backup_restore_chunk', requestId, base64: btoa(base64) },
        serviceDeps,
      );
    }
    emitted.length = 0;
    await handleBackupRequest({ type: 'backup_restore_commit', requestId }, serviceDeps);

    expect(serviceDeps.beforeRestore).toHaveBeenCalledTimes(1);
    expect(serviceDeps.afterRestore).toHaveBeenCalledTimes(1);
    expect(emitted).toContainEqual(expect.objectContaining({ type: 'backup_restore_result' }));
    expect((await listMemories()).map((item) => item.content)).toEqual(['需要备份的记忆']);
  });

  it('损坏的恢复数据在写库前被拒绝并回传错误码', async () => {
    const emitted: BgToUi[] = [];
    const serviceDeps = deps((message) => emitted.push(message));
    await saveMemory({ content: '不能丢', kind: 'fact', scope: 'global' });

    await handleBackupRequest(
      {
        type: 'backup_restore_begin',
        requestId: 'bad',
        totalBytes: 3,
        categories: ['sessions'],
        strategy: 'replace',
      },
      serviceDeps,
    );
    await handleBackupRequest(
      { type: 'backup_restore_chunk', requestId: 'bad', base64: btoa('abc') },
      serviceDeps,
    );
    await handleBackupRequest({ type: 'backup_restore_commit', requestId: 'bad' }, serviceDeps);

    expect(serviceDeps.beforeRestore).not.toHaveBeenCalled();
    expect(emitted).toContainEqual(
      expect.objectContaining({ type: 'backup_error', requestId: 'bad', code: 'invalidArchive' }),
    );
    expect((await listMemories()).map((item) => item.content)).toEqual(['不能丢']);
  });
});
