import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchUrlTool } from '@/lib/tools/fetch-url';
import { setReadScope } from '@/lib/tools/runtime';
import { listFiles, readTextFile } from '@/lib/vfs/store';

function mockResponse(
  body: Uint8Array,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  const status = init.status ?? 200;
  let sent = false;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(init.headers ?? {}),
    body: {
      getReader() {
        return {
          async read() {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: body };
          },
          releaseLock() {},
        };
      },
    },
  } as unknown as Response;
}

function stubFetch(response: Response | (() => Promise<Response>)) {
  const fn = vi.fn(typeof response === 'function' ? response : async () => response);
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setReadScope(null);
});

describe('fetch_url', () => {
  it('没有会话时直接拒绝，不发请求', async () => {
    const fetchMock = stubFetch(mockResponse(new Uint8Array()));
    const result = await fetchUrlTool.execute(
      'call-1',
      { url: 'https://example.com/a' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'no_session' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('抓文本时落盘并只回预览', async () => {
    setReadScope('fetch-session');
    stubFetch(
      mockResponse(new TextEncoder().encode('<html><body>季度报告</body></html>'), {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    );

    const result = await fetchUrlTool.execute(
      'call-2',
      { url: 'https://example.com/report.html' },
      undefined,
    );

    expect(result.isError).toBeUndefined();
    expect(result.details).toMatchObject({
      path: 'files/downloads/report.html',
      mime: 'text/html',
      kind: 'text',
      status: 200,
    });
    const saved = await readTextFile('fetch-session', 'files/downloads/report.html');
    expect(saved?.text).toContain('季度报告');
    expect(result.content[0]).toMatchObject({ type: 'text' });
    expect((result.content[0] as { text: string }).text).toContain('【预览】');
  });

  it('dest 带扩展名时当成完整文件名，没有扩展名时当目录', async () => {
    setReadScope('fetch-dest');
    stubFetch(
      mockResponse(new TextEncoder().encode('# 摘要'), {
        headers: { 'content-type': 'text/markdown' },
      }),
    );

    await fetchUrlTool.execute(
      'call-3',
      { url: 'https://example.com/raw', dest: 'files/brief.md' },
      undefined,
    );
    await fetchUrlTool.execute(
      'call-4',
      { url: 'https://example.com/raw2', dest: 'files/inbox' },
      undefined,
    );

    const paths = (await listFiles('fetch-dest')).map((file) => file.path);
    expect(paths).toContain('files/brief.md');
    expect(paths.some((path) => /^files\/inbox\/download-\d+\.md$/.test(path))).toBe(true);
  });

  it('二进制文件保存成功，但明确说明读不出正文', async () => {
    setReadScope('fetch-binary');
    stubFetch(
      mockResponse(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
        headers: { 'content-type': 'image/png' },
      }),
    );

    const result = await fetchUrlTool.execute(
      'call-5',
      { url: 'https://example.com/logo.png' },
      undefined,
    );

    expect(result.details).toMatchObject({ kind: 'binary', mime: 'image/png' });
    expect((result.content[0] as { text: string }).text).toContain('二进制');
  });

  it('非 http(s) 地址、HTTP 错误、体积超限都给出可行动的失败', async () => {
    setReadScope('fetch-errors');

    const invalid = await fetchUrlTool.execute('call-6', { url: 'file:///etc/passwd' }, undefined);
    expect(invalid.isError).toBe(true);
    expect(invalid.details).toMatchObject({ code: 'invalid_url' });

    stubFetch(mockResponse(new Uint8Array(), { status: 404 }));
    const missing = await fetchUrlTool.execute(
      'call-7',
      { url: 'https://example.com/missing' },
      undefined,
    );
    expect(missing.isError).toBe(true);
    expect(missing.details).toMatchObject({ status: 404, code: 'http_error' });

    stubFetch(
      mockResponse(new Uint8Array(10), {
        headers: { 'content-type': 'application/pdf', 'content-length': '999999999' },
      }),
    );
    const tooLarge = await fetchUrlTool.execute(
      'call-8',
      { url: 'https://example.com/huge.pdf' },
      undefined,
    );
    expect(tooLarge.isError).toBe(true);
    expect(tooLarge.details).toMatchObject({ code: 'too_large' });
    expect(await listFiles('fetch-errors')).toHaveLength(0);
  });

  it('网络失败时提示改用页面读取，而不是编造内容', async () => {
    setReadScope('fetch-network');
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });

    const result = await fetchUrlTool.execute(
      'call-9',
      { url: 'https://example.com/blocked' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'network' });
    expect((result.content[0] as { text: string }).text).toContain('read_page');
  });
});
