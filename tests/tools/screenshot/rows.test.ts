import { afterEach, expect, it, vi } from 'vitest';
import { isCropRequest, OFFSCREEN_CROP_MESSAGE } from '@/lib/page/offscreen-protocol';
import { measureScreenshotTarget } from '@/lib/page/screenshot';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
it('保留匹配序号并跳过被遮挡、部分可见和视口外区域', () => {
  document.body.innerHTML =
    '<span>A</span><span>B</span><span>C</span><span>D</span><span>E</span>';
  const tags = [...document.querySelectorAll('span')];
  tags.forEach((node, i) => {
    node.getBoundingClientRect = () => new DOMRect(0, [-5, 25, 50, 75, 2000][i], 100, 20);
  });
  vi.spyOn(document, 'elementFromPoint').mockImplementation((_, y) =>
    y < 50 ? (tags[1] ?? null) : y < 75 ? document.body : (tags[3] ?? null),
  );
  expect(measureScreenshotTarget('span', true).rows?.map((row) => row.index)).toEqual([2, 4]);
  expect(
    measureScreenshotTarget([
      'span:nth-child(4)',
      '#missing',
      'span',
      'span:nth-child(2)',
    ]).rows?.map((row) => row.index),
  ).toEqual([1, 4]);
  expect(measureScreenshotTarget('span:bad(', true).error).toBe('invalid_selector');
});
it('离屏页拒绝空拼图、非法区域及混合裁剪', () => {
  const row = { x: 0, y: 1, width: 20, height: 20 };
  const base = { type: OFFSCREEN_CROP_MESSAGE, dataUrl: 'data:image/jpeg;base64,aaa', rows: [row] };
  expect(isCropRequest(base)).toBe(true);
  expect(isCropRequest({ ...base, rows: [] })).toBe(false);
  expect(isCropRequest({ ...base, rows: [{ ...row, width: 0 }] })).toBe(false);
  expect(isCropRequest({ ...base, crop: row })).toBe(false);
});
