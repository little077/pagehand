import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  assertSafeSnapshotName,
  clearWebDavConfig,
  DEFAULT_KEEP_SNAPSHOTS,
  DEFAULT_WEBDAV_DIRECTORY,
  listWebDavSnapshots,
  loadWebDavConfig,
  normalizeWebDavConfig,
  parseSnapshotList,
  pruneOwnSnapshots,
  saveWebDavConfig,
  testWebDavConnection,
  uploadWebDavSnapshot,
  validateWebDavConfig,
  WebDavError,
} from '@/lib/backup/webdav';

const XML = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/pagehand/backups/</D:href>
    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/pagehand/backups/pagehand-backup-2026-12-20-100000.zip</D:href>
    <D:propstat><D:prop><D:resourcetype/><D:getcontentlength>1024</D:getcontentlength><D:getlastmodified>Sun, 20 Dec 2026 10:00:00 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/pagehand/backups/notes.txt</D:href>
    <D:propstat><D:prop><D:resourcetype/></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/pagehand/backups/pagehand-backup-2026-12-21-100000.zip</D:href>
    <D:propstat><D:prop><D:resourcetype/><D:getcontentlength>2048</D:getcontentlength><D:getlastmodified>Mon, 21 Dec 2026 10:00:00 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>
  </D:response>
</D:multistatus>`;

function response(status: number, body = ''): Response {
  return new Response(body, { status });
}

const config = {
  url: 'https://dav.example.com/dav/',
  username: 'me',
  password: 'pw',
  directory: 'pagehand/backups',
  keepSnapshots: 10,
};

beforeEach(() => {
  fakeBrowser.reset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WebDAV 配置', () => {
  it('规范化配置并校验地址与目录', () => {
    const normalized = normalizeWebDavConfig({
      url: ' https://dav.example.com/dav/ ',
      username: ' me ',
      password: 'pw',
      directory: '',
      keepSnapshots: 999,
    });
    expect(normalized).toEqual({
      url: 'https://dav.example.com/dav/',
      username: 'me',
      password: 'pw',
      directory: DEFAULT_WEBDAV_DIRECTORY,
      keepSnapshots: 100,
    });
    expect(normalizeWebDavConfig({ keepSnapshots: 'abc' }).keepSnapshots).toBe(
      DEFAULT_KEEP_SNAPSHOTS,
    );

    expect(validateWebDavConfig(normalized).baseUrl).toBe('https://dav.example.com/dav');
    expect(() => validateWebDavConfig({ ...normalized, url: 'ftp://x' })).toThrow(WebDavError);
    expect(() =>
      validateWebDavConfig({ ...normalized, url: 'https://u:p@dav.example.com/dav' }),
    ).toThrow(WebDavError);
    expect(() => validateWebDavConfig({ ...normalized, directory: 'a/../b' })).toThrow(WebDavError);
  });

  it('保存、读取、清除连接配置', async () => {
    expect(await loadWebDavConfig()).toBeNull();
    const saved = await saveWebDavConfig(config);
    expect(saved.url).toBe('https://dav.example.com/dav/');
    expect((await loadWebDavConfig())?.directory).toBe('pagehand/backups');
    await clearWebDavConfig();
    expect(await loadWebDavConfig()).toBeNull();
  });

  it('快照名必须是单段 .zip', () => {
    expect(() => assertSafeSnapshotName('pagehand-backup-2026-12-20-100000.zip')).not.toThrow();
    expect(() => assertSafeSnapshotName('../evil.zip')).toThrow(WebDavError);
    expect(() => assertSafeSnapshotName('a/b.zip')).toThrow(WebDavError);
    expect(() => assertSafeSnapshotName('notes.txt')).toThrow(WebDavError);
  });
});

describe('WebDAV 传输', () => {
  it('测试连接：207/404 都算连通，401 归类为未授权', async () => {
    let status = 207;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      response(status),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(testWebDavConnection(config)).resolves.toBeUndefined();

    status = 404;
    await expect(testWebDavConnection(config)).resolves.toBeUndefined();

    status = 401;
    await expect(testWebDavConnection(config)).rejects.toMatchObject({ code: 'unauthorized' });
    const headers = (fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.headers as Record<
      string,
      string
    >;
    expect(headers.Authorization).toBe(`Basic ${btoa('me:pw')}`);
  });

  it('解析多状态 XML：跳过目录与非 zip，按时间倒序', () => {
    const snapshots = parseSnapshotList(XML);
    expect(snapshots.map((snapshot) => snapshot.name)).toEqual([
      'pagehand-backup-2026-12-21-100000.zip',
      'pagehand-backup-2026-12-20-100000.zip',
    ]);
    expect(snapshots[0]).toMatchObject({ size: 2048 });
  });

  it('上传前确保目录存在（逐级 MKCOL）并 PUT 字节', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);
      if (method === 'PROPFIND' && url.endsWith('/pagehand/')) return response(404);
      if (method === 'PROPFIND') return response(207, XML);
      if (method === 'MKCOL') return response(201);
      if (method === 'PUT') return response(201);
      return response(500);
    });
    vi.stubGlobal('fetch', fetchMock);

    await uploadWebDavSnapshot(
      config,
      'pagehand-backup-2026-12-22-100000.zip',
      new Uint8Array([1, 2, 3]),
    );
    expect(calls).toEqual([
      'PROPFIND https://dav.example.com/dav/pagehand/',
      'MKCOL https://dav.example.com/dav/pagehand',
      'PROPFIND https://dav.example.com/dav/pagehand/backups/',
      'PUT https://dav.example.com/dav/pagehand/backups/pagehand-backup-2026-12-22-100000.zip',
    ]);
  });

  it('列出快照目录不存在时返回空数组', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response(404)),
    );
    expect(await listWebDavSnapshots(config)).toEqual([]);
  });

  it('清理旧快照：只删 Pagehand 命名的旧快照，保留最新 N 份和目录里其他文件', async () => {
    const ownNames = Array.from(
      { length: 12 },
      (_, index) => `pagehand-backup-2026-12-${String(index + 1).padStart(2, '0')}-100000.zip`,
    );
    const xml = `<D:multistatus xmlns:D="DAV:">${[...ownNames, 'other.zip']
      .map(
        (name) =>
          `<D:response><D:href>/dav/pagehand/backups/${name}</D:href><D:propstat><D:prop><D:resourcetype/><D:getlastmodified>Mon, 21 Dec 2026 10:00:00 GMT</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`,
      )
      .join('')}</D:multistatus>`;
    const deleted: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        if (method === 'PROPFIND') return response(207, xml);
        if (method === 'DELETE') {
          deleted.push(decodeURIComponent(String(input).split('/').pop() ?? ''));
          return response(204);
        }
        return response(500);
      }),
    );

    const protect = 'pagehand-backup-2026-12-13-100000.zip';
    const result = await pruneOwnSnapshots(config, 10, protect);
    // 12 个旧命名 + 1 个本次上传 = 13 份自定义快照，保留 10 份 → 删 3 份最旧的
    expect(result).toEqual({ removed: 3, failed: 0 });
    expect(deleted.sort()).toEqual([
      'pagehand-backup-2026-12-01-100000.zip',
      'pagehand-backup-2026-12-02-100000.zip',
      'pagehand-backup-2026-12-03-100000.zip',
    ]);
    expect(deleted).not.toContain('other.zip');
    expect(deleted).not.toContain(protect);
  });
});
