import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FileList, type VfsEntry } from '@/entrypoints/vfs/FileList';

function entry(path: string, source: 'fetch' | 'model' | 'tool' | 'upload' = 'model'): VfsEntry {
  return {
    sessionId: 's-1',
    title: '会话',
    file: {
      path,
      mime: 'text/markdown',
      bytes: 10,
      kind: 'text',
      source,
      createdAt: 0,
      updatedAt: 0,
    },
  };
}

function render(entries: VfsEntry[], withActions = true) {
  return renderToStaticMarkup(
    createElement(FileList, {
      entries,
      showSource: false,
      onOpen: () => {},
      onRename: withActions ? () => {} : undefined,
      onDelete: withActions ? () => {} : undefined,
      empty: '没有文件',
    }),
  );
}

describe('文件列表的操作入口', () => {
  it('交付物有「更多操作」，工作材料没有', () => {
    const html = render([entry('files/职位汇总.md'), entry('cache/页面正文.md')]);
    expect(html.match(/aria-label="更多操作"/g)?.length).toBe(1);
    expect(html).toContain('files/职位汇总.md');
    expect(html).toContain('cache/页面正文.md');
  });

  it('抓取来的 files/ 文件也不算交付物', () => {
    const html = render([entry('files/抓取页.md', 'fetch')]);
    expect(html).not.toContain('aria-label="更多操作"');
  });

  it('没传回调时任何一行都不出操作按钮', () => {
    expect(render([entry('files/职位汇总.md')], false)).not.toContain('aria-label="更多操作"');
  });
});
