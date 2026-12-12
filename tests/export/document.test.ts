import { describe, expect, it } from 'vitest';
import { documentBody, renderHtmlDocument, tableToHtml } from '@/lib/export/document';
import { markdownToHtml } from '@/lib/export/markdown';

describe('导出文档', () => {
  it('Markdown 渲染出标题与表格', () => {
    const html = markdownToHtml('# 标题\n\n| a | b |\n| --- | --- |\n| 1 | 2 |');

    expect(html).toContain('<h1>标题</h1>');
    expect(html).toContain('<table>');
    expect(html).toContain('<td>1</td>');
  });

  it('原始 HTML 被转义，javascript: 链接被清空', () => {
    const html = markdownToHtml('<script>alert(1)</script>\n\n[x](javascript:alert(1))');

    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('href=""');
  });

  it('纯文本按原文显示，不把星号当加粗', () => {
    const html = documentBody('files/note.txt', '**不是加粗** <b>也不是标签</b>');

    expect(html).toContain('class="ph-plain"');
    expect(html).toContain('**不是加粗**');
    expect(html).toContain('&lt;b&gt;');
  });

  it('CSV 按表格渲染，解析不出表格时退回纯文本', () => {
    expect(documentBody('files/a.csv', '天,地点\n1,漠河\n')).toContain('<th>天</th>');
    expect(documentBody('files/a.csv', '只有一行')).toContain('ph-plain');
  });

  it('表格 HTML 转义单元格内容', () => {
    const html = tableToHtml({ name: 'a', header: ['列'], rows: [['<b>x</b>']] });

    expect(html).toContain('<th>列</th>');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('整份 HTML 带标题、样式与打印规则', () => {
    const html = renderHtmlDocument({ title: '攻略 <草稿>', body: '<p>x</p>' });

    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>攻略 &lt;草稿&gt;</title>');
    expect(html).toContain('@page { size: A4');
    expect(html).toContain('<main class="ph-page"><p>x</p></main>');
  });
});
