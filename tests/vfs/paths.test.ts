import { describe, expect, it } from 'vitest';
import {
  deriveFilename,
  dirname,
  extensionForMime,
  isTextualMime,
  isUnderPath,
  joinPath,
  normalizeVfsPath,
  parseVfsUri,
  sanitizeFilename,
  vfsKey,
  vfsUri,
} from '@/lib/vfs/paths';

describe('VFS 路径归一', () => {
  it('去掉前导斜杠、折叠空段和单点', () => {
    expect(normalizeVfsPath('/files/a.md')).toBe('files/a.md');
    expect(normalizeVfsPath('files//a.md')).toBe('files/a.md');
    expect(normalizeVfsPath('./files/./a.md')).toBe('files/a.md');
    expect(normalizeVfsPath('files\\a.md')).toBe('files/a.md');
  });

  it('保留中文和空格，但不允许逃出会话', () => {
    expect(normalizeVfsPath('files/季度 报告.md')).toBe('files/季度 报告.md');
    expect(() => normalizeVfsPath('../secrets.txt')).toThrow('..');
    expect(() => normalizeVfsPath('files/../../x')).toThrow();
    expect(() => normalizeVfsPath('C:/Windows/win.ini')).toThrow('盘符');
  });

  it('空路径、超长路径、控制字符都拒绝', () => {
    expect(() => normalizeVfsPath('')).toThrow();
    expect(() => normalizeVfsPath('/')).toThrow();
    expect(() => normalizeVfsPath('files/\u0000x')).toThrow();
    expect(() => normalizeVfsPath('a'.repeat(121))).toThrow();
    expect(() => normalizeVfsPath(`${'a'.repeat(100)}/${'b'.repeat(100)}`.repeat(3))).toThrow();
  });

  it('key 与 uri 可以互相解析', () => {
    expect(vfsKey('s1', 'files/a.md')).toBe('s1\u0000files/a.md');
    expect(vfsUri('s1', 'files/a.md')).toBe('vfs://s1/files/a.md');
    expect(parseVfsUri('vfs://s1/files/a.md')).toEqual({ sessionId: 's1', path: 'files/a.md' });
    expect(parseVfsUri('vfs://s1/../etc')).toBeNull();
    expect(parseVfsUri('artifact://s1/read_page/abc')).toBeNull();
  });

  it('目录前缀匹配不会把 files2 当成 files', () => {
    expect(isUnderPath('files/a.md', 'files')).toBe(true);
    expect(isUnderPath('files/a/b.md', 'files/a')).toBe(true);
    expect(isUnderPath('files2/a.md', 'files')).toBe(false);
    expect(isUnderPath('files/a.md', '')).toBe(true);
  });

  it('目录与文件名拼接', () => {
    expect(dirname('files/a/b.md')).toBe('files/a');
    expect(dirname('a.md')).toBe('');
    expect(joinPath('files/downloads/', 'a.pdf')).toBe('files/downloads/a.pdf');
    expect(joinPath('', 'a.pdf')).toBe('a.pdf');
  });
});

describe('文件名与 MIME', () => {
  it('清洗危险字符，但不改写中文', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('-..-etc-passwd');
    expect(sanitizeFilename('季度报告.pdf')).toBe('季度报告.pdf');
    expect(sanitizeFilename('...')).toBe('');
    expect(sanitizeFilename('a\u0000b.txt')).toBe('a-b.txt');
  });

  it('Content-Disposition 的 filename* 优先', () => {
    const name = deriveFilename({
      url: new URL('https://example.com/api/download'),
      contentDisposition: 'attachment; filename="a.pdf"; filename*=UTF-8\'\'%E5%AD%A3%E5%BA%A6.pdf',
      mime: 'application/pdf',
    });
    expect(name).toBe('季度.pdf');
  });

  it('URL 末段没有扩展名时回退到时间戳', () => {
    const name = deriveFilename({
      url: new URL('https://example.com/api/download'),
      mime: 'application/pdf',
      now: 1700000000000,
    });
    expect(name).toBe('download-1700000000000.pdf');
  });

  it('MIME 决定扩展名与文本判定', () => {
    expect(extensionForMime('application/pdf')).toBe('pdf');
    expect(extensionForMime('application/ld+json')).toBe('json');
    expect(extensionForMime('text/html; charset=utf-8')).toBe('html');
    expect(extensionForMime('image/avif')).toBe('bin');
    expect(isTextualMime('text/markdown')).toBe(true);
    expect(isTextualMime('application/json')).toBe(true);
    expect(isTextualMime('application/pdf')).toBe(false);
    expect(isTextualMime('image/png')).toBe(false);
  });
});
