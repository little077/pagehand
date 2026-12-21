import tailwindcss from '@tailwindcss/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: '__MSG_appName__',
    description: '__MSG_appDesc__',
    default_locale: 'zh_CN',
    version: '0.2.0',
    permissions: [
      'sidePanel',
      'storage',
      'activeTab',
      'scripting',
      'offscreen',
      'clipboardWrite',
      'debugger',
    ],
    // 书签 / 历史 / 下载等属于「用到才申请」：安装时不弹这些提示，由设置 →「浏览器权限」按需开启。
    // 名单与 lib/tools/chrome-api-whitelist.ts 的 OPTIONAL_PERMISSION_IDS 保持一致。
    optional_permissions: ['bookmarks', 'history', 'downloads', 'sessions', 'topSites'],
    host_permissions: ['<all_urls>'],
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      96: 'icon/96.png',
      128: 'icon/128.png',
    },
    action: {
      default_title: '__MSG_actionTitle__',
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
        48: 'icon/48.png',
      },
    },
  },
  vite: (env) => {
    const debug = env.mode === 'debug' && env.command === 'serve';
    const loaded = debug ? loadEnv(env.mode, process.cwd(), '') : {};
    return {
      plugins: [tailwindcss()],
      define: {
        __PAGEHAND_DEBUG_ENV__: JSON.stringify(
          debug
            ? {
                baseUrl: loaded.VITE_DEBUG_MODEL_BASE_URL ?? '',
                apiKey: loaded.VITE_DEBUG_MODEL_API_KEY ?? '',
                modelId: loaded.VITE_DEBUG_MODEL_ID ?? '',
                supportsImages: loaded.VITE_DEBUG_MODEL_SUPPORTS_IMAGES ?? '',
              }
            : null,
        ),
      },
    };
  },
});
