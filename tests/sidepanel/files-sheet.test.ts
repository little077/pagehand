import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FilesSheet } from '@/entrypoints/sidepanel/components/FilesSheet';

const baseProps = {
  open: true,
  currentId: 'session-a',
  files: [],
  others: null,
  loading: false,
  othersLoading: false,
  preview: null,
  onClose: () => {},
  onLoadOthers: () => {},
  onPreview: () => {},
  onDownload: () => {},
  onDelete: () => {},
};

describe('文件抽屉', () => {
  it('空列表给出下一步提示，而不是一片空白', () => {
    const html = renderToStaticMarkup(createElement(FilesSheet, baseProps));

    expect(html).toContain('文件');
    expect(html).toContain('当前会话还没有文件');
    expect(html).toContain('其他会话');
  });

  it('列出文件时带路径、大小和可访问的操作按钮', () => {
    const html = renderToStaticMarkup(
      createElement(FilesSheet, {
        ...baseProps,
        files: [
          { path: 'files/攻略.md', mime: 'text/markdown', bytes: 2048, updatedAt: Date.now() },
        ],
      }),
    );

    expect(html).toContain('files/攻略.md');
    expect(html).toContain('2.0 KB');
    expect(html).toContain('当前会话 · 1 个');
    expect(html).toContain('aria-label="预览文件"');
    expect(html).toContain('aria-label="下载文件"');
    expect(html).toContain('aria-label="删除文件"');
  });

  it('预览展开时显示正文，并说明截断', () => {
    const html = renderToStaticMarkup(
      createElement(FilesSheet, {
        ...baseProps,
        files: [{ path: 'files/a.md', mime: 'text/markdown', bytes: 10, updatedAt: Date.now() }],
        preview: {
          key: `session-a\u0000files/a.md`,
          path: 'files/a.md',
          text: '第一行正文',
          truncated: true,
        },
      }),
    );

    expect(html).toContain('第一行正文');
    expect(html).toContain('只显示开头 2000 字');
  });
});
