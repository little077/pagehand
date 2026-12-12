import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VfsPage } from '@/entrypoints/vfs/VfsPage';

describe('文件页', () => {
  it('地址不是文件页时给出口指引，而不是空白', () => {
    window.location.hash = '#/nope';
    const html = renderToStaticMarkup(createElement(VfsPage));
    expect(html).toContain('这个地址不是文件页');
    expect(html).toContain('侧边栏');
  });

  it('根地址进入所有文件总览', () => {
    window.location.hash = '#/';
    const html = renderToStaticMarkup(createElement(VfsPage));
    expect(html).not.toContain('这个地址不是文件页');
    expect(html).toContain('个产物');
  });

  it('带会话和路径时进入文件页骨架', () => {
    window.location.hash = '#/s/s-1/files/a.md';
    const html = renderToStaticMarkup(createElement(VfsPage));
    expect(html).not.toContain('这个地址不是文件页');
    expect(html).toContain('个产物');
  });
});
