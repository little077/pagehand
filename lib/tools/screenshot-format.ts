export type ScreenshotErrorCode =
  | 'no_tab'
  | 'unsupported_scheme'
  | 'images_unsupported'
  | 'capture_failed'
  | 'selector_miss'
  | 'selector_offscreen'
  | 'selector_size'
  | 'crop_failed'
  | 'unknown';

export interface ScreenshotMeta {
  source: 'viewport' | 'element';
  selector: string | null;
  viewport_width: number;
  viewport_height: number;
  dpr: number;
  image_width: number;
  image_height: number;
  /** 元素截图在 CSS 视口里的位置；整屏截图为 null。 */
  crop: { x: number; y: number; width: number; height: number } | null;
  clipped: boolean;
  bytes: number;
}

export type ScreenshotDetails = ScreenshotMeta | { error: string; code: ScreenshotErrorCode };

export function formatScreenshotForModel(meta: ScreenshotMeta): string {
  const scale = meta.viewport_width > 0 ? meta.image_width / meta.viewport_width : 0;
  const resized = Math.round(meta.viewport_width * meta.dpr) !== meta.image_width;
  const lines = [
    `截图范围：${meta.source === 'element' ? `元素「${meta.selector ?? ''}」` : '当前可见区域'}`,
    `视口：${meta.viewport_width}×${meta.viewport_height} CSS px · DPR ${meta.dpr}`,
    `图片：${meta.image_width}×${meta.image_height} px（JPEG，约 ${Math.round(meta.bytes / 1024)} KB${resized ? '，已缩放' : ''}）`,
  ];
  if (meta.clipped) lines.push('注意：元素只有一部分在当前视口内，截图只包含可见部分。');
  if (scale > 0) {
    if (meta.crop) {
      lines.push(
        `坐标换算：CSS x = ${meta.crop.x} + 图片 x ÷ ${scale.toFixed(2)}；CSS y = ${meta.crop.y} + 图片 y ÷ ${scale.toFixed(2)}`,
      );
    } else {
      lines.push(`坐标换算：CSS x = 图片 x ÷ ${scale.toFixed(2)}（图片宽 ÷ 视口宽）`);
    }
  }
  lines.push('说明：截图只包含当前视口，不滚动、不拼接整页。');
  return lines.join('\n');
}

export function summarizeScreenshot(meta: ScreenshotMeta): string {
  if (meta.source === 'element' && meta.selector) {
    return `已截图元素「${meta.selector}」 · ${meta.image_width}×${meta.image_height}`;
  }
  return `已截图当前视口 · ${meta.image_width}×${meta.image_height}`;
}
