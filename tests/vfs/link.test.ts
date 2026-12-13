import { describe, expect, it } from 'vitest';
import { parseVfsPageHash, resolveFileRef, resolveFileToken, vfsPageHash } from '@/lib/vfs/link';

describe('VFS 文件页地址', () => {
  it('会话 id 与路径都能往返，中文和空格按段编码', () => {
    const hash = vfsPageHash('s-1', 'files/小猪 佩奇.excalidraw');
    expect(hash).toBe('#/s/s-1/files/%E5%B0%8F%E7%8C%AA%20%E4%BD%A9%E5%A5%87.excalidraw');
    expect(parseVfsPageHash(hash)).toEqual({
      sessionId: 's-1',
      path: 'files/小猪 佩奇.excalidraw',
    });
  });

  it('不带路径时指向会话文件列表', () => {
    expect(parseVfsPageHash(vfsPageHash('s-1'))).toEqual({ sessionId: 's-1', path: null });
    expect(parseVfsPageHash('#/s/s-1/')).toEqual({ sessionId: 's-1', path: null });
  });

  it('根地址指向所有会话的文件总览', () => {
    expect(vfsPageHash(null)).toBe('#/');
    expect(parseVfsPageHash('#/')).toEqual({ sessionId: null, path: null });
    expect(parseVfsPageHash('')).toEqual({ sessionId: null, path: null });
  });

  it('拒绝不是文件页的 hash', () => {
    expect(parseVfsPageHash('#/workspaces')).toBeNull();
    expect(parseVfsPageHash('#/s/')).toBeNull();
    expect(parseVfsPageHash('#/s/s-1/../secret')).toBeNull();
  });
});

describe('正文里的文件路径解析', () => {
  const files = [
    { path: 'files/peppa-pig.excalidraw' },
    { path: 'files/攻略.md' },
    { path: 'reports/攻略.md' },
  ];

  it('完整路径直接命中', () => {
    expect(resolveFileToken('files/peppa-pig.excalidraw', files)).toBe(
      'files/peppa-pig.excalidraw',
    );
  });

  it('容忍反引号、前导斜杠、句末标点和括号', () => {
    expect(resolveFileToken('`files/攻略.md`', files)).toBe('files/攻略.md');
    expect(resolveFileToken('/files/攻略.md', files)).toBe('files/攻略.md');
    expect(resolveFileToken('files/攻略.md。', files)).toBe('files/攻略.md');
    expect(resolveFileToken('（files/攻略.md）', files)).toBe('files/攻略.md');
    expect(resolveFileToken('./files/攻略.md', files)).toBe('files/攻略.md');
  });

  it('只写文件名时要求会话内唯一', () => {
    expect(resolveFileToken('peppa-pig.excalidraw', files)).toBe('files/peppa-pig.excalidraw');
    expect(resolveFileToken('攻略.md', files)).toBeNull();
  });

  it('vfs 句柄按路径解析', () => {
    expect(resolveFileToken('vfs://s-1/files/攻略.md', files)).toBe('files/攻略.md');
  });

  it('不存在的路径、普通单词和跨目录猜测都不命中', () => {
    expect(resolveFileToken('files/missing.md', files)).toBeNull();
    expect(resolveFileToken('read_file', files)).toBeNull();
    expect(resolveFileToken('2026/攻略.md', files)).toBeNull();
    expect(resolveFileToken('', files)).toBeNull();
  });
});

describe('改名与删除后的旧路径', () => {
  const files = [{ path: 'files/职位汇总-西安.md', previousPaths: ['files/职位汇总.md'] }];

  it('旧路径解析到改名后的当前路径', () => {
    expect(resolveFileToken('files/职位汇总.md', files)).toBe('files/职位汇总-西安.md');
    expect(resolveFileRef('files/职位汇总.md', files)).toEqual({
      path: 'files/职位汇总-西安.md',
      deleted: false,
    });
  });

  it('只写文件名时，别名也能唯一命中', () => {
    expect(resolveFileToken('职位汇总.md', files)).toBe('files/职位汇总-西安.md');
  });

  it('删掉的路径标记为已删除，交给调用方渲染成灰字', () => {
    expect(resolveFileRef('files/旧报告.md', [], ['files/旧报告.md'])).toEqual({
      path: 'files/旧报告.md',
      deleted: true,
    });
    expect(resolveFileRef('旧报告.md', [], ['files/旧报告.md'])).toEqual({
      path: 'files/旧报告.md',
      deleted: true,
    });
  });

  it('同名文件重新生成后优先命中现存文件，不再算删除', () => {
    expect(
      resolveFileRef('files/旧报告.md', [{ path: 'files/旧报告.md' }], ['files/旧报告.md']),
    ).toEqual({ path: 'files/旧报告.md', deleted: false });
  });

  it('删除列表里有多条同名文件时不猜', () => {
    expect(resolveFileRef('报告.md', [], ['files/报告.md', 'reports/报告.md'])).toBeNull();
  });
});
