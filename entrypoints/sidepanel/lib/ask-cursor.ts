/**
 * 提问卡片的键盘光标。初始不落在任何一行上：卡片刚出现时按 Enter
 * 不应该替用户选中第一项，只有用户真的移动过光标或按了数字才提交。
 */
export type AskCursor = { kind: 'option'; index: number } | { kind: 'free' } | { kind: 'none' };

export const NO_CURSOR: AskCursor = { kind: 'none' };

/** 当前高亮的是第几个选项；没落在选项上（未选或自由输入行）返回 -1。 */
export function activeOptionIndex(cursor: AskCursor, optionCount: number): number {
  if (cursor.kind !== 'option') return -1;
  return cursor.index >= 0 && cursor.index < optionCount ? cursor.index : -1;
}

/** ↑↓ 在「选项行 → 自由输入行」之间移动；没有光标时第一次按键才落位。 */
export function moveAskCursor(cursor: AskCursor, delta: number, optionCount: number): AskCursor {
  const freeRow = Math.max(0, optionCount);

  if (cursor.kind === 'none') {
    return delta > 0 && optionCount > 0 ? { kind: 'option', index: 0 } : { kind: 'free' };
  }

  const current = cursor.kind === 'free' ? freeRow : Math.min(cursor.index, freeRow);
  const next = Math.max(0, Math.min(freeRow, current + delta));
  return next >= optionCount ? { kind: 'free' } : { kind: 'option', index: next };
}
