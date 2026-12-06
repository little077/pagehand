/**
 * 页面目标的统一写法：ref 来自 inspect，selector 是 CSS 选择器。
 * 页面工具都接受这两种目标，避免模型在 ref 和 selector 之间自己翻译。
 */
export interface PageTarget {
  ref?: string | null;
  selector?: string | null;
}
