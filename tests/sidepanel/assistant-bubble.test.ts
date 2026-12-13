import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { AssistantBubble } from '@/entrypoints/sidepanel/components/AssistantBubble';

const files = [{ path: 'files/peppa-pig.excalidraw' }, { path: 'files/攻略.md' }];

function render(text: string, withFiles = true) {
  return renderToStaticMarkup(
    createElement(AssistantBubble, {
      item: { kind: 'assistant', id: 'a1', text, status: 'done' },
      files: withFiles ? files : [],
      sessionId: 's-1',
    }),
  );
}

describe('回答里的文件链接', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.runtime, 'getURL').mockImplementation((path: string) => {
      return `chrome-extension://test${path}`;
    });
  });

  it('反引号里的会话文件变成文件页链接', () => {
    const html = render('文件：`files/peppa-pig.excalidraw`');
    expect(html).toContain('ph-file-link');
    expect(html).toContain('chrome-extension://test/vfs.html#/s/s-1/files/peppa-pig.excalidraw');
  });

  it('只写文件名也能认，前提是会话里唯一', () => {
    const html = render('看 `peppa-pig.excalidraw`');
    expect(html).toContain('files/peppa-pig.excalidraw');
  });

  it('对不上文件的代码保持普通 code，不变成链接', () => {
    expect(render('`read_file`')).not.toContain('ph-file-link');
    expect(render('`files/missing.md`')).not.toContain('ph-file-link');
  });

  it('没有当前会话文件清单时不做猜测', () => {
    expect(render('`files/peppa-pig.excalidraw`', false)).not.toContain('ph-file-link');
  });

  it('markdown 链接形式的 vfs 句柄也能打开', () => {
    const html = render('[佩奇](vfs://s-2/files/攻略.md)');
    expect(html).toContain('chrome-extension://test/vfs.html#/s/s-2/files/');
  });

  it('加粗的路径也变成链接', () => {
    const html = render('结果存到 **files/攻略.md**。');
    expect(html).toContain('ph-file-link');
    expect(html).toContain('title="打开 files/攻略.md"');
    expect(html).toContain('<strong>');
  });

  it('正文里夹在句子中间的路径变成链接', () => {
    const html = render('先看 files/攻略.md，再看别的。');
    expect(html).toContain('ph-file-link');
    expect(html).toContain('，再看别的。');
  });

  it('表格单元格里的路径变成链接', () => {
    const html = render('| 交付物 |\n| --- |\n| files/攻略.md |');
    expect(html).toContain('ph-file-link');
    expect(html).toContain('<td>');
  });

  it('代码块里的路径保持原样', () => {
    expect(render('```\nfiles/攻略.md\n```')).not.toContain('ph-file-link');
  });

  it('已有链接的文字不重复包装', () => {
    const html = render('[files/攻略.md](https://example.com/a)');
    expect(html).toContain('href="https://example.com/a"');
    expect(html).not.toContain('ph-file-link');
  });

  it('对不上真实文件的文本不变成链接', () => {
    expect(render('结果存到 **files/missing.md**。')).not.toContain('ph-file-link');
    expect(render('正文里的 read_file 是工具名')).not.toContain('ph-file-link');
  });

  it('外部链接仍然是普通外链', () => {
    const html = render('[官网](https://example.com/a)');
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain('target="_blank"');
    expect(html).not.toContain('ph-file-link');
  });

  it('javascript: 之类危险协议仍然被清空', () => {
    const html = render('[坏](javascript:alert(1))');
    expect(html).not.toContain('javascript:');
  });
});

describe('改名与删除后的正文引用', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.spyOn(fakeBrowser.runtime, 'getURL').mockImplementation((path: string) => {
      return `chrome-extension://test${path}`;
    });
  });

  function renderWith(props: Record<string, unknown>) {
    return renderToStaticMarkup(
      createElement(AssistantBubble, {
        item: { kind: 'assistant', id: 'a1', text: '见 files/职位汇总.md', status: 'done' },
        sessionId: 's-1',
        ...props,
      } as never),
    );
  }

  it('改名前的旧路径指向改名后的文件', () => {
    const html = renderWith({
      files: [{ path: 'files/职位汇总-西安.md', previousPaths: ['files/职位汇总.md'] }],
    });
    expect(html).toContain(
      'chrome-extension://test/vfs.html#/s/s-1/files/%E8%81%8C%E4%BD%8D%E6%B1%87%E6%80%BB-%E8%A5%BF%E5%AE%89.md',
    );
  });

  it('删掉的文件渲染成灰字，而不是点不开的链接', () => {
    const html = renderWith({ files: [], deleted: ['files/职位汇总.md'] });
    expect(html).not.toContain('ph-file-link');
    expect(html).toContain('line-through');
    expect(html).toContain('文件已删除');
  });

  it('同名文件重新生成后恢复成正常链接', () => {
    const html = renderWith({
      files: [{ path: 'files/职位汇总.md' }],
      deleted: ['files/职位汇总.md'],
    });
    expect(html).toContain('ph-file-link');
    expect(html).not.toContain('文件已删除');
  });
});
