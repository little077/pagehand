import { describe, expect, it } from 'vitest';
import { verifyRecords } from '@/lib/agent/result-verifier';

describe('回读真实文件核对数量与结构', () => {
  const csv = { format: 'csv' as const, expected: 2 };
  it('正确处理 BOM、引号转义、逗号、空行和内嵌换行', () => {
    expect(verifyRecords('\uFEFFid,title\r\n1,"a,""b"""\n\n2,"x\ny"', csv)).toEqual({
      status: 'matched',
      rows: 2,
      duplicates: 0,
    });
  });
  it('去重后刚好达标也报告多余的重复行', () => {
    expect(verifyRecords('id,title\n1,a\n2,b\n 2 , b ', csv)).toEqual({
      status: 'mismatch',
      rows: 2,
      duplicates: 1,
    });
  });
  it.each([
    'id,title\n1\n2,b',
    'id,title\n1,a,c\n2,b',
    'id,title\n1,"a\n2,b',
    'id,title\n1,"a"b\n2,b',
    'id,id\n1,a\n2,b',
    'id,title\nid,title\n2,b',
  ])('拒绝结构异常的 CSV %s', (text) => {
    expect(verifyRecords(text, csv)).toEqual({ status: 'invalid', rows: null });
  });
  it('仅有表头时是零条', () => {
    expect(verifyRecords('id,title\n', csv)).toMatchObject({ status: 'mismatch', rows: 0 });
  });
  it('TSV 不按逗号分隔', () => {
    expect(verifyRecords('id\ttitle\n1\ta,b\n2\tb', { ...csv, format: 'tsv' }).status).toBe(
      'matched',
    );
  });
  it('JSON 忽略对象顶层键顺序', () => {
    expect(
      verifyRecords('[{"id":1,"a":"b"},{"a":"b","id":1}]', { ...csv, format: 'json' }),
    ).toEqual({ status: 'mismatch', rows: 1, duplicates: 1 });
  });
  it.each(['{}', '[{}]', '[null]', '[{"x":" "}]', '[1]', 'bad'])('无效记录 %s', (text) => {
    expect(verifyRecords(text, { ...csv, format: 'json' }).status).toBe('invalid');
  });
});
