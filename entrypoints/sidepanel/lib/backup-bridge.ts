import type { BgToUi } from '@/lib/ipc/protocol';

type BackupMessageListener = (message: BgToUi) => void;

const listeners = new Set<BackupMessageListener>();

/** 订阅后台发来的备份 / WebDAV 响应消息；App 收到后统一转发到这里。 */
export function subscribeBackupMessages(listener: BackupMessageListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishBackupMessage(message: BgToUi): void {
  for (const listener of [...listeners]) {
    try {
      listener(message);
    } catch (error) {
      console.error('[pagehand] backup message listener failed', error);
    }
  }
}
