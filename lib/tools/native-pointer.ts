import { browser } from 'wxt/browser';
import type { InteractPageResult, InteractTargetSummary } from '@/lib/page/interact';

export function nativePointerEnabled(): boolean {
  try {
    return browser.runtime.getManifest().permissions?.includes('debugger') === true;
  } catch {
    return false;
  }
}

/** 仅在已授权的当前标签页发送鼠标输入。协议方法、按钮和坐标都不能由模型直接传入。 */
export async function sendPointer(
  tabId: number,
  url: string,
  action: 'hover' | 'click',
  target: InteractTargetSummary,
  measure: () => Promise<InteractPageResult>,
  signal?: AbortSignal,
): Promise<InteractPageResult> {
  const session = { tabId };
  const ensureCurrent = async () => {
    const [current] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    if (signal?.aborted || current?.id !== tabId || current.url !== url || current.pendingUrl) {
      throw new Error('页面已切换或原生操作已取消，请重新检查。');
    }
  };
  const position = async () => {
    const page = await measure();
    if (!page.ok) throw new Error(page.message);
    const point = page.details.point as { x: number; y: number } | undefined;
    if (
      !target.ref ||
      JSON.stringify(page.target) !== JSON.stringify(target) ||
      page.frame_url !== url ||
      !point ||
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y)
    ) {
      throw new Error('目标在授权后发生变化，请重新 inspect。');
    }
    await ensureCurrent();
    return { point, page };
  };
  await ensureCurrent();
  await browser.debugger.attach(session, '1.3');
  try {
    const { point, page } = await position();
    const send = (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased') =>
      browser.debugger.sendCommand(session, 'Input.dispatchMouseEvent', {
        type,
        x: point.x,
        y: point.y,
        ...(type === 'mouseMoved'
          ? {}
          : { button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0 }),
      });
    await send('mouseMoved');
    if (action === 'click') {
      // 悬停可能展开菜单或替换落点，按下前必须重新命中原控件。
      const next = await position();
      if (next.point.x !== point.x || next.point.y !== point.y)
        throw new Error('悬停后目标已移动，请重新 inspect。');
      await send('mousePressed');
      await send('mouseReleased');
    }
    return { ...page, details: { native: true }, message: '已发送原生鼠标事件。' };
  } finally {
    await browser.debugger.detach(session).catch(() => {
      // 标签页关闭、用户取消调试时浏览器已解除连接。
    });
  }
}
