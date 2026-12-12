import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { ExportTable } from '@/lib/export/tables';
import { tablesToXlsx } from '@/lib/export/xlsx';

function unzip(tables: ExportTable[]): Record<string, string> {
  const files = unzipSync(tablesToXlsx(tables));
  return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

const trips: ExportTable = {
  name: '行程',
  header: ['天', '地点', '花费'],
  rows: [
    ['1', '漠河', '800'],
    ['2', '北极村', '500.5'],
  ],
};

describe('xlsx 写出', () => {
  it('生成 Excel 打开需要的部件', () => {
    const files = unzip([trips]);

    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    expect(files['[Content_Types].xml']).toContain('/xl/worksheets/sheet1.xml');
    expect(files['xl/workbook.xml']).toContain('name="行程"');
    expect(files['xl/_rels/workbook.xml.rels']).toContain('Target="worksheets/sheet1.xml"');
  });

  it('表头加粗冻结，文本用 inlineStr，整数用数值', () => {
    const sheet = unzip([trips])['xl/worksheets/sheet1.xml'] ?? '';

    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain(
      '<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">天</t></is></c>',
    );
    expect(sheet).toContain('<c r="A2" s="0"><v>1</v></c>');
    expect(sheet).toContain('<c r="C3" s="0"><v>500.5</v></c>');
  });

  it('像数字但不是规范写法的内容保持文本', () => {
    const sheet =
      unzip([{ name: 'a', header: ['编号'], rows: [['007'], ['1e5'], ['+12'], [' 8 ']] }])[
        'xl/worksheets/sheet1.xml'
      ] ?? '';

    expect(sheet).toBeTypeOf('string');
    expect(sheet).not.toMatch(/<v>007<\/v>/);
    expect(sheet).not.toMatch(/<v>1e5<\/v>/);
    expect(sheet).not.toMatch(/<v>\+12<\/v>/);
    expect(sheet).toContain('007');
  });

  it('XML 特殊字符与控制字符被转义', () => {
    const sheet =
      unzip([{ name: 'a', header: ['列'], rows: [['a<b&c"d'], ['\u0007ok']] }])[
        'xl/worksheets/sheet1.xml'
      ] ?? '';

    expect(sheet).toContain('a&lt;b&amp;c&quot;d');
    expect(sheet).toContain('>ok<');
    expect(sheet).not.toContain('\u0007');
  });

  it('工作表名去重、去非法字符并截到 31 字', () => {
    const files = unzip([
      { name: 'a/b:c', header: ['x'], rows: [] },
      { name: 'a/b:c', header: ['x'], rows: [] },
      { name: '很长'.repeat(20), header: ['x'], rows: [] },
    ]);
    const workbook = files['xl/workbook.xml'] ?? '';

    expect(workbook).toContain('name="a b c"');
    expect(workbook).toContain('name="a b c (2)"');
    const names = [...workbook.matchAll(/name="([^"]+)"/g)].map((match) => match[1] ?? '');
    expect(names.every((name) => [...name].length <= 31)).toBe(true);
    expect(files['[Content_Types].xml']).toContain('sheet3.xml');
  });

  it('超过 26 列时列名继续进位', () => {
    const header = Array.from({ length: 28 }, (_value, index) => `列${index + 1}`);
    const sheet = unzip([{ name: 'wide', header, rows: [] }])['xl/worksheets/sheet1.xml'] ?? '';

    expect(sheet).toContain('r="AA1"');
    expect(sheet).toContain('r="AB1"');
  });

  it('中文列宽按两格计算，空表也能写出', () => {
    const sheet =
      unzip([{ name: 'a', header: ['地点'], rows: [] }])['xl/worksheets/sheet1.xml'] ?? '';

    expect(sheet).toContain('<col min="1" max="1" width="8" customWidth="1"/>');
    expect(() => tablesToXlsx([])).toThrow('没有可写出的表格');
  });
});
