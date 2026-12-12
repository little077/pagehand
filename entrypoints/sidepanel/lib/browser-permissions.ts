import { browser } from 'wxt/browser';
import { optionalPermissions } from '@/lib/tools/chrome-api-whitelist';

/**
 * 浏览器权限：安装时不申请，用到再开。
 *
 * 名单与文案都从 `chrome-api-whitelist.ts` 派生，避免设置页与工具白名单各维护一份；
 * 新增需要申请的命名空间时只改那两处（白名单 + manifest 的 `optional_permissions`）。
 */
export const BROWSER_PERMISSIONS = optionalPermissions();

/**
 * 声明文件里这三个方法各有 Promise 与 callback 两个重载，只取 Promise 那个。
 * `permissions.request` 必须在用户手势里调用，所以只能在侧边栏（扩展页面）里调，
 * 不能从后台 Service Worker 转发。
 */
interface PermissionsApi {
  contains(query: { permissions: string[] }): Promise<boolean>;
  request(query: { permissions: string[] }): Promise<boolean>;
  remove(query: { permissions: string[] }): Promise<boolean>;
}

function api(): PermissionsApi | null {
  const permissions = (browser as unknown as { permissions?: PermissionsApi }).permissions;
  return permissions ?? null;
}

export async function containsBrowserPermission(id: string): Promise<boolean> {
  const permissions = api();
  if (!permissions) return false;
  try {
    return await permissions.contains({ permissions: [id] });
  } catch {
    return false;
  }
}

export async function requestBrowserPermission(id: string): Promise<boolean> {
  const permissions = api();
  if (!permissions) return false;
  try {
    return await permissions.request({ permissions: [id] });
  } catch {
    return false;
  }
}

export async function removeBrowserPermission(id: string): Promise<boolean> {
  const permissions = api();
  if (!permissions) return false;
  try {
    return await permissions.remove({ permissions: [id] });
  } catch {
    return false;
  }
}
