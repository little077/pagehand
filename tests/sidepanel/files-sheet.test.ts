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
  onOpen: () => {},
  onDownload: () => {},
  onExport: () => {},
  onDelete: () => {},
  onClearWork: () => {},
  onOpenAll: () => {},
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
    expect(html).toContain('成果 · 1 个');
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
    expect(html).toContain('预览只显示开头 2000 字');
    expect(html).toContain('在文件页打开');
  });

  it('预览文本文件时给出导出入口，二进制文件没有', () => {
    const now = Date.now();
    const textFile = { path: 'files/攻略.md', mime: 'text/markdown', bytes: 10, updatedAt: now };
    const html = renderToStaticMarkup(
      createElement(FilesSheet, {
        ...baseProps,
        files: [textFile],
        preview: {
          key: `session-a\u0000${textFile.path}`,
          path: textFile.path,
          text: 'x',
          truncated: false,
        },
      }),
    );

    expect(html).toContain('导出用整份文件');
    expect(html).toContain('aria-label="把文件里的表格导出为 Excel"');
    expect(html).toContain('aria-label="导出为单文件网页，样式已内联"');
    expect(html).toContain('aria-label="打开打印预览，在打印里另存为 PDF"');

    const binary = { path: 'files/截图.png', mime: 'image/png', bytes: 10, updatedAt: now };
    const binaryHtml = renderToStaticMarkup(
      createElement(FilesSheet, {
        ...baseProps,
        files: [binary],
        preview: {
          key: `session-a\u0000${binary.path}`,
          path: binary.path,
          text: '',
          truncated: false,
        },
      }),
    );

    expect(binaryHtml).not.toContain('导出用整份文件');
  });
  it('把成果和抓取原文分层：成果在上，工作文件默认收起', () => {
    const now = Date.now();
    const html = renderToStaticMarkup(
      createElement(FilesSheet, {
        ...baseProps,
        files: [
          { path: 'files/攻略.md', mime: 'text/markdown', bytes: 10, updatedAt: now },
          { path: 'cache/fetch/sohu.md', mime: 'text/markdown', bytes: 900, updatedAt: now },
          { path: 'cache/fetch/gov.md', mime: 'text/markdown', bytes: 900, updatedAt: now },
        ],
      }),
    );

    expect(html).toContain('成果 · 1 个');
    expect(html).toContain('工作文件');
    expect(html).toContain('2 个 · 抓取原文和中间产物');
    // 收起状态下不把抓取原文的文件名摆出来
    expect(html).not.toContain('cache/fetch/sohu.md');
  });

  it('只有工作文件时提示还没有成果', () => {
    const now = Date.now();
    const html = renderToStaticMarkup(
      createElement(FilesSheet, {
        ...baseProps,
        files: [{ path: 'cache/fetch/a.md', mime: 'text/markdown', bytes: 10, updatedAt: now }],
      }),
    );

    expect(html).toContain('还没有成果');
    expect(html).toContain('工作文件');
  });
  it('历史会话里抓取来的文件即使落在 files/ 也算工作文件', () => {
    const now = Date.now();
    const html = renderToStaticMarkup(
      createElement(FilesSheet, {
        ...baseProps,
        files: [
          {
            path: 'files/大兴安岭7天攻略.md',
            mime: 'text/markdown',
            bytes: 10,
            updatedAt: now,
            source: 'model',
          },
          {
            path: 'files/dxal-gov.md',
            mime: 'text/html',
            bytes: 900,
            updatedAt: now,
            source: 'fetch',
          },
        ],
      }),
    );

    expect(html).toContain('成果 · 1 个');
    expect(html).toContain('1 个 · 抓取原文和中间产物');
  });
});
