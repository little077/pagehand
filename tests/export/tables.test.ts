import { describe, expect, it } from 'vitest';
import { extractTables, stripInline } from '@/lib/export/tables';

describe('导出表格抽取', () => {
  it('从 Markdown 取表格，标题当工作表名', () => {
    const markdown = [
      '# 行程',
      '',
      '| 天 | 地点 | 花费 |',
      '| --- | :-- | --: |',
      '| 1 | 漠河 | 800 |',
      '| 2 | 北极村 | 500 |',
    ].join('\n');

    expect(extractTables('files/攻略.md', markdown)).toEqual([
      {
        name: '行程',
        header: ['天', '地点', '花费'],
        rows: [
          ['1', '漠河', '800'],
          ['2', '北极村', '500'],
        ],
      },
    ]);
  });

  it('转义竖线、行内标记和代码都还原成纯文本', () => {
    const markdown = [
      '| 名称 | 说明 |',
      '| --- | --- |',
      '| **重点** | a \\| b |',
      '| [链接](https://example.com) | `code` |',
    ].join('\n');

    expect(extractTables('files/a.md', markdown)[0]?.rows).toEqual([
      ['重点', 'a | b'],
      ['链接', 'code'],
    ]);
  });

  it('代码块里的竖线不算表格', () => {
    const markdown = ['```', '| a | b |', '| --- | --- |', '```'].join('\n');

    expect(extractTables('files/a.md', markdown)).toEqual([]);
  });

  it('同一标题下的多张表按序号分开', () => {
    const markdown = [
      '## 第一天',
      '',
      '| a |',
      '| --- |',
      '| 1 |',
      '',
      '| b |',
      '| --- |',
      '| 2 |',
    ].join('\n');

    expect(extractTables('files/a.md', markdown).map((table) => table.name)).toEqual([
      '第一天',
      '第一天 2',
    ]);
  });

  it('CSV 支持 BOM、引号内的逗号和换行', () => {
    const csv = '\uFEFF名称,备注\n"漠河, 北极村","含\n换行"\n"引号""双""",普通\n';

    expect(extractTables('files/a.csv', csv)).toEqual([
      {
        name: 'a',
        header: ['名称', '备注'],
        rows: [
          ['漠河, 北极村', '含\n换行'],
          ['引号"双"', '普通'],
        ],
      },
    ]);
  });

  it('TSV 按制表符切分，并补齐短行', () => {
    const tsv = '天\t地点\n1\t漠河\n2\n';

    expect(extractTables('files/a.tsv', tsv)[0]?.rows).toEqual([
      ['1', '漠河'],
      ['2', ''],
    ]);
  });

  it('只有表头没有数据行时不当作表格', () => {
    expect(extractTables('files/a.csv', '名称,备注\n')).toEqual([]);
  });

  it('JSON 对象数组按首次出现顺序合并列', () => {
    const json = JSON.stringify([
      { 天: 1, 地点: '漠河' },
      { 天: 2, 花费: 500 },
    ]);

    expect(extractTables('files/a.json', json)).toEqual([
      {
        name: 'a',
        header: ['天', '地点', '花费'],
        rows: [
          ['1', '漠河', ''],
          ['2', '', '500'],
        ],
      },
    ]);
  });

  it('JSON 支持 columns / rows 与二维数组', () => {
    expect(
      extractTables(
        'files/a.json',
        JSON.stringify({ columns: ['天', '地点'], rows: [[1, '漠河']] }),
      ),
    ).toEqual([{ name: 'a', header: ['天', '地点'], rows: [['1', '漠河']] }]);

    expect(
      extractTables(
        'files/a.json',
        JSON.stringify([
          ['天', '地点'],
          [1, '漠河'],
        ]),
      )[0]?.rows,
    ).toEqual([['1', '漠河']]);
  });

  it('JSON 解析不了或没有行时返回空', () => {
    expect(extractTables('files/a.json', '{不是 JSON')).toEqual([]);
    expect(extractTables('files/a.json', '[]')).toEqual([]);
    expect(extractTables('files/a.json', '{"a":1}')).toEqual([]);
  });

  it('行内标记清理不会吃掉正常文字', () => {
    expect(stripInline('**粗体** 与 `代码` 与 [文字](https://a.b)')).toBe('粗体 与 代码 与 文字');
    expect(stripInline('snake_case_name')).toBe('snake_case_name');
  });
});
