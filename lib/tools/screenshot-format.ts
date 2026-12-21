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
  indexed?: boolean;
  rows?: import('@/lib/page/screenshot').ScreenshotMeasure['rows'];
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
  if (meta.rows)
    return [
      `局部拼图：${meta.image_width}×${meta.image_height}px。各行依次为${meta.indexed ? ' selectors 输入序号' : ' selector 的 DOM 匹配序号'}（从 1 起）和原视口位置，跳过缺失、歧义、遮挡或不完整项，勿用拼图坐标点击。`,
      ...meta.rows.map(
        ({ index, rect }, i) =>
          `第${i + 1}行 → #${index}（x=${Math.round(rect.x)}, y=${Math.round(rect.y)}）`,
      ),
    ].join('\n');
  const sourceWidth = meta.crop?.width ?? meta.viewport_width;
  const scale = sourceWidth > 0 ? meta.image_width / sourceWidth : 0;
  const resized = Math.round(sourceWidth * meta.dpr) !== meta.image_width;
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
  if (meta.rows)
    return `已合并 ${meta.rows.length} 个局部 · ${meta.image_width}×${meta.image_height}`;
  if (meta.source === 'element' && meta.selector) {
    return `已截图元素「${meta.selector}」 · ${meta.image_width}×${meta.image_height}`;
  }
  return `已截图当前视口 · ${meta.image_width}×${meta.image_height}`;
}
