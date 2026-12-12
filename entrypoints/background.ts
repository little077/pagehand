import { type Browser, browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { captureForComposer } from '@/lib/agent/capture';
import { loadGrants, parseGrantKeys, removeGrant } from '@/lib/agent/grants';
import { AgentSession } from '@/lib/agent/session';
import { debugEnvConfig } from '@/lib/config/debug-env';
import { fetchOpenAIModels } from '@/lib/config/models';
import { loadConfig, saveConfig } from '@/lib/config/storage';
import { loadUiSettings, saveUiSettings } from '@/lib/config/ui-settings';
import { type BgToUi, PORT_NAME, type UiToBg } from '@/lib/ipc/protocol';
import { clearAllSessions, listSessions } from '@/lib/sessions/store';

export default defineBackground(() => {
  let port: Browser.runtime.Port | null = null;

  const session = new AgentSession((message: BgToUi) => {
    if (!port) return;
    try {
      port.postMessage(message);
    } catch {
      port = null;
    }
  });

  const envConfig = debugEnvConfig();
  const configReady = loadConfig()
    .then((stored) => {
      // Debug 模式下 ENV 三要素齐全时优先；否则回退到页面保存的配置。
      const config = envConfig ?? stored;
      if (config) session.applyConfig(config);
    })
    .catch((error: unknown) => {
      console.error('[pagehand] failed to load config', error);
    });

  browser.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error: unknown) => console.error('[pagehand] failed to set panel behavior', error));

  async function handleMessage(message: UiToBg): Promise<void> {
    switch (message.type) {
      case 'hello': {
        await configReady;
        try {
          await session.restore();
        } catch (error) {
          // 读历史失败不影响继续对话，降级成内存会话。
          const detail = error instanceof Error ? error.message : String(error);
          console.error('[pagehand] failed to restore session', detail);
        }
        port?.postMessage({ type: 'ready', ...session.snapshot() } satisfies BgToUi);
        return;
      }
      case 'send': {
        await session.send(message.text, message.images ?? []);
        return;
      }
      case 'capture_screenshot': {
        let result: Awaited<ReturnType<typeof captureForComposer>>;
        try {
          result = await captureForComposer();
        } catch (error) {
          result = {
            ok: false,
            error: `截图失败：${error instanceof Error ? error.message : String(error)}`,
          };
        }
        if (port) {
          port.postMessage({
            type: 'screenshot_captured',
            requestId: message.requestId,
            result,
          } satisfies BgToUi);
        }
        return;
      }
      case 'abort': {
        session.abort();
        return;
      }
      case 'compact_context': {
        await session.compactContext();
        return;
      }
      case 'new_thread': {
        await session.newSession();
        return;
      }
      case 'list_sessions': {
        try {
          port?.postMessage({ type: 'sessions', sessions: await listSessions() } satisfies BgToUi);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({
            type: 'error',
            message: `读取历史会话失败：${detail}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'open_session': {
        await session.openSession(message.id);
        return;
      }
      case 'rename_session': {
        await session.renameSession(message.id, message.title);
        return;
      }
      case 'delete_session': {
        await session.deleteSession(message.id);
        return;
      }
      case 'list_grants': {
        port?.postMessage({
          type: 'grants',
          grants: parseGrantKeys(await loadGrants()),
        } satisfies BgToUi);
        return;
      }
      case 'revoke_grant': {
        await removeGrant({ origin: message.origin, toolName: message.toolName });
        port?.postMessage({
          type: 'grants',
          grants: parseGrantKeys(await loadGrants()),
        } satisfies BgToUi);
        return;
      }
      case 'load_ui_settings': {
        port?.postMessage({
          type: 'ui_settings',
          settings: await loadUiSettings(),
        } satisfies BgToUi);
        return;
      }
      case 'save_ui_settings': {
        port?.postMessage({
          type: 'ui_settings',
          settings: await saveUiSettings(message.settings),
        } satisfies BgToUi);
        return;
      }
      case 'clear_local_data': {
        try {
          // 先停下当前轮再清库：运行中的一轮收尾时还会落盘，反过来会把刚删掉的会话写回来。
          await session.newSession();
          await clearAllSessions();
          port?.postMessage({ type: 'local_data_cleared' } satisfies BgToUi);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({
            type: 'error',
            message: `清除本地数据失败：${detail}`,
          } satisfies BgToUi);
        }
        return;
      }
      case 'respond_interaction': {
        session.respondInteraction(message);
        return;
      }
      case 'list_models': {
        try {
          const models = await fetchOpenAIModels(message.baseUrl, message.apiKey);
          port?.postMessage({
            type: 'models',
            requestId: message.requestId,
            models,
          } satisfies BgToUi);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({
            type: 'models_error',
            requestId: message.requestId,
            message: detail,
          } satisfies BgToUi);
        }
        return;
      }
      case 'save_config': {
        try {
          const saved = await saveConfig(message.config);
          await session.newSession();
          session.applyConfig(saved);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          port?.postMessage({ type: 'error', message: `保存配置失败：${detail}` } satisfies BgToUi);
        }
        return;
      }
    }
  }

  browser.runtime.onConnect.addListener((incoming) => {
    if (incoming.name !== PORT_NAME) return;

    port = incoming;
    incoming.onMessage.addListener((raw: unknown) => {
      void handleMessage(raw as UiToBg);
    });
    incoming.onDisconnect.addListener(() => {
      if (port === incoming) port = null;
    });
  });
});
