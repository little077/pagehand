import type { OffscreenCropRequest } from './offscreen-protocol';

export interface ScreenshotViewport {
  width: number;
  height: number;
  dpr: number;
}

export interface ScreenshotRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenshotMeasure {
  found: boolean;
  viewport: ScreenshotViewport;
  rect?: ScreenshotRect;
  rows?: { index: number; rect: ScreenshotRect }[];
  in_viewport?: boolean;
  clipped?: boolean;
  error?: 'invalid_selector' | 'zero_size' | 'too_many';
}

/**
 * 注入到页面里执行。只量当前视口大小和缩放比例。
 * 函数会被序列化，不能引用模块级变量。
 */
export function measureScreenshotViewport(): ScreenshotViewport {
  return {
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
  };
}

/**
 * 注入到页面里执行。只量当前视口内的位置，不滚动页面。
 * 函数会被序列化，不能引用模块级变量。
 */
export function measureScreenshotTarget(
  selector: string | string[],
  all = false,
): ScreenshotMeasure {
  const viewport: ScreenshotViewport = {
    width: window.innerWidth,
    height: window.innerHeight,
    dpr: window.devicePixelRatio || 1,
  };

  let element: Element | null = null;
  try {
    if (all || Array.isArray(selector)) {
      const matches = Array.isArray(selector)
        ? selector.map((s) => {
            const list = document.querySelectorAll(s);
            return list.length === 1 ? list[0] : null;
          })
        : document.querySelectorAll(selector);
      const rows: NonNullable<ScreenshotMeasure['rows']> = [];
      if (matches.length > 500) return { found: true, viewport, error: 'too_many' };
      for (const [index, item] of matches.entries()) {
        if (!item) continue;
        const box = item.getBoundingClientRect();
        if (
          box.bottom <= 0 ||
          box.right <= 0 ||
          box.top >= viewport.height ||
          box.left >= viewport.width ||
          box.width <= 0 ||
          box.height <= 0 ||
          box.left < 0 ||
          box.top < 0 ||
          box.right > viewport.width ||
          box.bottom > viewport.height
        )
          continue;
        if (item.matches('input,textarea,iframe') || item.querySelector('input[type=password]'))
          continue;
        if (
          item.checkVisibility &&
          !item.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
          continue;
        // 不把被浮层或粘性标题遮住的行误当作目标。
        const visible = [0.1, 0.5, 0.9].every((y) =>
          [0.1, 0.5, 0.9].every((x) =>
            item.contains(
              document.elementFromPoint(box.left + box.width * x, box.top + box.height * y),
            ),
          ),
        );
        if (!visible) continue;
        if (rows.length === 12) return { found: true, viewport, error: 'too_many' };
        rows.push({
          index: index + 1,
          rect: { x: box.left, y: box.top, width: box.width, height: box.height },
        });
      }
      return { found: matches.length > 0, viewport, rows, in_viewport: rows.length > 0 };
    }
    element = document.querySelector(selector);
  } catch {
    return { found: false, viewport, error: 'invalid_selector' };
  }
  if (!element) return { found: false, viewport };

  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { found: false, viewport, error: 'zero_size' };
  }

  const left = Math.max(0, rect.left);
  const top = Math.max(0, rect.top);
  const right = Math.min(viewport.width, rect.right);
  const bottom = Math.min(viewport.height, rect.bottom);

  if (right <= left || bottom <= top) {
    return { found: true, viewport, in_viewport: false };
  }

  const clipped =
    Math.abs(left - rect.left) > 1 ||
    Math.abs(top - rect.top) > 1 ||
    Math.abs(right - rect.right) > 1 ||
    Math.abs(bottom - rect.bottom) > 1;

  return {
    found: true,
    viewport,
    in_viewport: true,
    clipped,
    rect: { x: left, y: top, width: right - left, height: bottom - top },
  };
}

/** 把 CSS 像素矩形换算成截图里的像素矩形，并夹在图片范围内。 */
export function pixelCrop(
  rect: ScreenshotRect,
  viewport: ScreenshotViewport,
  dpr: number,
): { x: number; y: number; width: number; height: number } {
  const imageWidth = Math.max(1, Math.round(viewport.width * dpr));
  const imageHeight = Math.max(1, Math.round(viewport.height * dpr));
  const x = Math.min(Math.max(Math.round(rect.x * dpr), 0), imageWidth - 1);
  const y = Math.min(Math.max(Math.round(rect.y * dpr), 0), imageHeight - 1);
  const width = Math.min(Math.max(Math.round(rect.width * dpr), 1), imageWidth - x);
  const height = Math.min(Math.max(Math.round(rect.height * dpr), 1), imageHeight - y);
  return { x, y, width, height };
}

/** Service Worker 和离屏页使用相同的裁剪坐标与上限。整屏原图只在尺寸合规时复用。 */
export async function processScreenshot(request: OffscreenCropRequest, canvas?: HTMLCanvasElement) {
  const blob = await (await fetch(request.dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  try {
    const rows = request.rows;
    if (
      rows &&
      (!rows.length ||
        rows.some(
          (r) =>
            r.x < 0 ||
            r.y < 0 ||
            r.width < 1 ||
            r.height < 1 ||
            r.x + r.width > bitmap.width ||
            r.y + r.height > bitmap.height,
        ))
    )
      throw new Error('局部截图超出可见区域，请重新定位。');
    const source = rows
      ? {
          x: 0,
          y: 0,
          width: Math.max(...rows.map((r) => r.width)),
          height: rows.reduce((sum, r) => sum + r.height + 4, 0),
        }
      : (request.crop ?? { x: 0, y: 0, width: bitmap.width, height: bitmap.height });
    const max = request.maxDimension ?? 0;
    const scale = max > 0 ? Math.min(1, max / Math.max(source.width, source.height)) : 1;
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    if (
      !rows &&
      !request.crop &&
      scale === 1 &&
      request.dataUrl.startsWith('data:image/jpeg;base64,')
    ) {
      return { dataUrl: request.dataUrl, width, height };
    }
    const target = canvas ?? new OffscreenCanvas(width, height);
    target.width = width;
    target.height = height;
    const context = target.getContext('2d');
    if (!context || !('drawImage' in context)) throw new Error('Canvas 不可用');
    if (rows) {
      context.fillStyle = '#f3f4f6';
      context.fillRect(0, 0, width, height);
      let top = 0;
      for (const r of rows) {
        if (r.height * scale < 6) throw new Error('拼图缩放后文字太小，请缩小匹配范围。');
        context.drawImage(
          bitmap,
          r.x,
          r.y,
          r.width,
          r.height,
          0,
          top * scale,
          r.width * scale,
          r.height * scale,
        );
        top += r.height + 4;
      }
    } else
      context.drawImage(
        bitmap,
        source.x,
        source.y,
        source.width,
        source.height,
        0,
        0,
        width,
        height,
      );
    const quality = request.quality ?? 0.8;
    if ('toDataURL' in target)
      return { dataUrl: target.toDataURL('image/jpeg', quality), width, height };
    const jpeg = await target.convertToBlob({ type: 'image/jpeg', quality });
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(jpeg);
    });
    return { dataUrl, width, height };
  } finally {
    bitmap.close();
  }
}
