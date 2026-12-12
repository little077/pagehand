import { browser } from 'wxt/browser';
import { VFS_PAGE_PATH, vfsPageHash } from '@/lib/vfs/link';

/** 文件页的完整地址；扩展 id 在运行时才确定，所以只能现拼。 */
export function vfsPageUrl(sessionId: string | null, path?: string | null): string {
  return `${browser.runtime.getURL(VFS_PAGE_PATH)}${vfsPageHash(sessionId, path)}`;
}

/** 在新标签页打开会话文件页。不带 path 时停在会话文件列表。 */
export function openVfsPage(sessionId: string | null, path?: string | null): void {
  void browser.tabs.create({ url: vfsPageUrl(sessionId, path) });
}

/** 打开所有会话的文件总览。 */
export function openAllVfsPage(): void {
  openVfsPage(null);
}
