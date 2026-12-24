import { describe, expect, it } from 'vitest';
import { normalizeCustomHeaders, resolveCustomHeaders } from '@/lib/config/custom-headers';

describe('自定义请求头', () => {
  it('归一化时去掉空行、非法名称、系统管理头和换行值', () => {
    expect(
      normalizeCustomHeaders([
        { name: ' x-session ', value: ' {{sessionId}} ' },
        { name: 'x-fixed', value: 'abc' },
        { name: 'x-empty', value: '' },
        { name: '', value: 'value' },
        { name: 'bad name', value: 'value' },
        { name: 'Authorization', value: 'Bearer bad' },
        { name: 'x-newline', value: 'a\nb' },
      ]),
    ).toEqual([
      { name: 'x-session', value: '{{sessionId}}' },
      { name: 'x-fixed', value: 'abc' },
    ]);
    expect(normalizeCustomHeaders([{ name: '', value: '' }])).toBeUndefined();
  });

  it('同一会话替换结果稳定，不同会话得到不同值', () => {
    const headers = [{ name: 'x-session', value: 'prefix-{{sessionId}}-{{sessionId}}' }];
    expect(resolveCustomHeaders(headers, 'conv-a')).toEqual({
      'x-session': 'prefix-conv-a-conv-a',
    });
    expect(resolveCustomHeaders(headers, 'conv-a')).toEqual(
      resolveCustomHeaders(headers, 'conv-a'),
    );
    expect(resolveCustomHeaders(headers, 'conv-b')).toEqual({
      'x-session': 'prefix-conv-b-conv-b',
    });
  });

  it('没有当前会话时生成非空随机 ID，固定值保持不变', () => {
    const first = resolveCustomHeaders([
      { name: 'x-session', value: '{{sessionId}}' },
      { name: 'x-fixed', value: 'literal' },
    ]);
    const second = resolveCustomHeaders([{ name: 'x-session', value: '{{sessionId}}' }]);
    expect(first?.['x-session']).toBeTruthy();
    expect(first?.['x-session']).not.toContain('{{sessionId}}');
    expect(first?.['x-fixed']).toBe('literal');
    expect(second?.['x-session']).not.toBe(first?.['x-session']);
  });
});
