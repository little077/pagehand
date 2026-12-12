import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchUrlTool } from '@/lib/tools/fetch-url';
import { setReadScope } from '@/lib/tools/runtime';
import { listFiles, readTextFile } from '@/lib/vfs/store';

const converters = vi.hoisted(() => ({
  article: vi.fn<(html: string, url: string) => Promise<string | null>>(),
  whole: vi.fn<(html: string, url?: string) => Promise<string | null>>(),
}));

vi.mock('@/lib/page/offscreen', () => ({
  articleToMarkdown: converters.article,
  htmlToMarkdown: converters.whole,
}));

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

beforeEach(() => {
  converters.article.mockReset();
  converters.article.mockResolvedValue(null);
  converters.whole.mockReset();
  converters.whole.mockResolvedValue(null);
});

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

  it('网页转成正文存到工作文件区，不回原始 HTML', async () => {
    setReadScope('fetch-html');
    converters.article.mockResolvedValue('# 季度报告\n\n本季度收入增长百分之十二。');
    stubFetch(
      mockResponse(new TextEncoder().encode('<html><body><p>季度报告</p></body></html>'), {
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
      path: 'cache/fetch/report.md',
      mime: 'text/markdown',
      kind: 'text',
      converted: true,
      status: 200,
    });
    const saved = await readTextFile('fetch-html', 'cache/fetch/report.md');
    expect(saved?.text).toContain('本季度收入增长百分之十二');
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain('已转成 Markdown');
    expect(text).toContain('工作文件');
    expect(text).toContain('【预览】');
  });

  it('转换不可用时原样存 HTML，扩展名跟着实际内容走', async () => {
    setReadScope('fetch-raw');
    stubFetch(
      mockResponse(new TextEncoder().encode('<html><body>季度报告</body></html>'), {
        headers: { 'content-type': 'text/html' },
      }),
    );

    const result = await fetchUrlTool.execute(
      'call-3',
      { url: 'https://example.com/report.html' },
      undefined,
    );

    expect(result.details).toMatchObject({
      path: 'cache/fetch/report.html',
      mime: 'text/html',
      converted: false,
    });
    expect((result.content[0] as { text: string }).text).toContain('原始 HTML');
  });

  it('模型指定 files/ 也只会落到工作文件区，成果区不被污染', async () => {
    setReadScope('fetch-namespace');
    stubFetch(
      mockResponse(new TextEncoder().encode('# 摘要'), {
        headers: { 'content-type': 'text/markdown' },
      }),
    );

    const result = await fetchUrlTool.execute(
      'call-4',
      { url: 'https://example.com/raw', name: 'files/大兴安岭素材.md' },
      undefined,
    );

    expect(result.details).toMatchObject({ path: 'cache/fetch/大兴安岭素材.md' });
  });

  it('name 没有扩展名时补上内容的扩展名', async () => {
    setReadScope('fetch-name');
    stubFetch(
      mockResponse(new TextEncoder().encode('# 摘要'), {
        headers: { 'content-type': 'text/markdown' },
      }),
    );

    await fetchUrlTool.execute(
      'call-5',
      { url: 'https://example.com/raw2', name: 'inbox' },
      undefined,
    );

    const paths = (await listFiles('fetch-name')).map((file) => file.path);
    expect(paths).toEqual(['cache/fetch/inbox.md']);
  });

  it('二进制文件保存成功，但明确说明读不出正文', async () => {
    setReadScope('fetch-binary');
    stubFetch(
      mockResponse(new Uint8Array([0x89, 0x4e, 0x47]), {
        headers: { 'content-type': 'image/png' },
      }),
    );

    const result = await fetchUrlTool.execute(
      'call-6',
      { url: 'https://example.com/logo.png' },
      undefined,
    );

    expect(result.details).toMatchObject({
      kind: 'binary',
      mime: 'image/png',
      path: 'cache/fetch/logo.png',
    });
    expect((result.content[0] as { text: string }).text).toContain('二进制');
  });

  it('非 http(s) 地址、HTTP 错误、体积超限都给出可行动的失败', async () => {
    setReadScope('fetch-errors');

    const invalid = await fetchUrlTool.execute('call-7', { url: 'file:///etc/passwd' }, undefined);
    expect(invalid.isError).toBe(true);
    expect(invalid.details).toMatchObject({ code: 'invalid_url' });

    stubFetch(mockResponse(new Uint8Array(), { status: 404 }));
    const missing = await fetchUrlTool.execute(
      'call-8',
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
      'call-9',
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
      'call-10',
      { url: 'https://example.com/blocked' },
      undefined,
    );

    expect(result.isError).toBe(true);
    expect(result.details).toMatchObject({ code: 'network' });
    expect((result.content[0] as { text: string }).text).toContain('read_page');
  });
});
