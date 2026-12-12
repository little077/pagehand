// 识别结果的纯文本处理：给定一段字符串就能算出结果，无副作用、无 IPC、无 storage。
// AI 修正涉及读配置 + 跨进程调模型，是有状态逻辑，单独放 correction.ts。

/** 中日韩及全角标点区段，用于「字间空格」清洗与语言边界判断。 */
const CJK_RANGE =
  '\\u3000-\\u303f\\u3040-\\u30ff\\u3100-\\u312f\\u3300-\\u33ff\\u3400-\\u4dbf' +
  '\\u4e00-\\u9fff\\uf900-\\ufaff\\ufe30-\\ufe4f\\uff00-\\uffef';
const CJK_CHAR = new RegExp(`[${CJK_RANGE}]`);
// 「CJK + 空白 + CJK」——本地引擎的中文 final 会在字间塞空格（今 天 天 气），
// 但英文词间空格必须保留，所以只吃这种「两侧都是 CJK」的间隙。
const CJK_GAP = new RegExp(`([${CJK_RANGE}])[ \\t\\u3000]+(?=[${CJK_RANGE}])`, 'g');

/** 去掉 CJK 字符之间的多余空格，保留英文词间空格，并裁剪首尾空白。 */
export function cleanTranscript(text: string): string {
  // 反复套用，处理「字 字 字」里相邻间隙的重叠匹配。
  let prev = text;
  let next = text.replace(CJK_GAP, '$1');
  while (next !== prev) {
    prev = next;
    next = next.replace(CJK_GAP, '$1');
  }
  return next.trim();
}

/** 两段文本之间是否需要插入分隔空格。
 *  规则：任一侧是 CJK → 不分词，不补空格；已有空白 → 不补；否则补一个空格。 */
export function needsSeparator(tail: string, head: string): boolean {
  if (!tail || !head) return false;
  const prev = tail[tail.length - 1] ?? '';
  const next = head[0] ?? '';
  if (!prev || !next) return false;
  if (/\s/.test(prev) || /\s/.test(next)) return false;
  if (CJK_CHAR.test(prev) || CJK_CHAR.test(next)) return false;
  return true;
}

/** 把一段识别文本按语言习惯拼到已有内容尾部，返回拼接后的完整文本。 */
export function appendSegment(base: string, addition: string): string {
  const add = cleanTranscript(addition);
  if (!base) return add;
  if (!add) return base;
  return needsSeparator(base, add) ? `${base} ${add}` : base + add;
}

/** 把一段识别文本拼接到已有内容的纯文本预览（用于 UI 显示「已落定 + 正在说」）。 */
export function joinPreview(committed: string, interim: string): string {
  const head = cleanTranscript(interim);
  if (!committed) return head;
  if (!head) return committed;
  return needsSeparator(committed, head) ? `${committed} ${head}` : committed + head;
}
