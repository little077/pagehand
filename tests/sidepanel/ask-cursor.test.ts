import { describe, expect, it } from 'vitest';
import {
  activeOptionIndex,
  moveAskCursor,
  NO_CURSOR,
} from '@/entrypoints/sidepanel/lib/ask-cursor';

describe('提问卡片的光标', () => {
  it('刚出现时不高亮任何选项', () => {
    expect(activeOptionIndex(NO_CURSOR, 3)).toBe(-1);
  });

  it('第一下 ↓ 才落到第一个选项，第一下 ↑ 直接到自由输入行', () => {
    expect(moveAskCursor(NO_CURSOR, 1, 3)).toEqual({ kind: 'option', index: 0 });
    expect(moveAskCursor(NO_CURSOR, -1, 3)).toEqual({ kind: 'free' });
  });

  it('在选项之间逐行移动，走到末尾停在自由输入行', () => {
    const second = moveAskCursor({ kind: 'option', index: 1 }, 1, 3);
    expect(second).toEqual({ kind: 'option', index: 2 });
    expect(moveAskCursor(second, 1, 3)).toEqual({ kind: 'free' });
    expect(moveAskCursor({ kind: 'free' }, 1, 3)).toEqual({ kind: 'free' });
  });

  it('没有选项时只剩自由输入行', () => {
    expect(moveAskCursor(NO_CURSOR, 1, 0)).toEqual({ kind: 'free' });
    expect(moveAskCursor(NO_CURSOR, -1, 0)).toEqual({ kind: 'free' });
    expect(activeOptionIndex({ kind: 'option', index: 0 }, 0)).toBe(-1);
  });

  it('下标越界不算高亮，也不继续往外走', () => {
    expect(activeOptionIndex({ kind: 'option', index: 9 }, 3)).toBe(-1);
    expect(moveAskCursor({ kind: 'option', index: 9 }, -1, 3)).toEqual({
      kind: 'option',
      index: 2,
    });
  });
});
