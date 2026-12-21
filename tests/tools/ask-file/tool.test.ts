import 'fake-indexeddb/auto';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InteractionBridge, type InteractionRequest } from '@/lib/agent/interactions';
import { hasSideEffect } from '@/lib/agent/turn-guard';
import { askFileTool } from '@/lib/tools/ask-file';
import { bindInteractionBridge } from '@/lib/tools/bridge';
import { setImageSupport, setReadScope } from '@/lib/tools/runtime';
import { readTextFile, statFile } from '@/lib/vfs/store';

let requests: InteractionRequest[] = [];

function stubBridge(): InteractionBridge {
  requests = [];
  const bridge = new InteractionBridge({
    open: (request) => {
      requests.push(request);
      return `i-${requests.length}`;
    },
    settle: () => {},
  });
  bindInteractionBridge(bridge);
  return bridge;
}

function textOf(result: { content: unknown[] }): string {
  const blocks = result.content as { type?: string; text?: string }[];
  return blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('\n');
}

async function waitForRequest(count: number): Promise<void> {
  for (let index = 0; index < 300 && requests.length < count; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 4));
  }
  expect(requests.length).toBeGreaterThanOrEqual(count);
}

function uploadRequest(index: number): Extract<InteractionRequest, { kind: 'upload' }> {
  const request = requests[index];
  if (request?.kind !== 'upload') throw new Error(`missing upload request #${index}`);
  return request;
}

function base64Text(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function base64Bytes(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

const SESSION = 'sess-ask-file';

beforeEach(() => {
  requests = [];
  setReadScope(SESSION);
  setImageSupport(false);
});

afterEach(() => {
  bindInteractionBridge(null);
  setReadScope(null);
  setImageSupport(false);
});

describe('ask_file 工具', () => {
  it('弹出上传卡片（默认全格式），文本简历直接存入会话文件并返回路径与预览', async () => {
    const bridge = stubBridge();
    const running = askFileTool.execute(
      'c-txt',
      { title: '上传简历', message: '支持多种格式' },
      undefined,
    );
    await waitForRequest(1);
    const request = uploadRequest(0);
    expect(request.title).toBe('上传简历');
    expect(request.message).toBe('支持多种格式');
    expect(request.accept).toEqual(['pdf', 'docx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'webp']);
    expect(request.maxFiles).toBe(1);

    const content = '前端开发 4 年\n技能：React、TypeScript';
    bridge.respond('c-txt', {
      status: 'answered',
      files: [
        {
          name: '简历.txt',
          mimeType: 'text/plain',
          size: content.length,
          data: base64Text(content),
        },
      ],
    });
    const result = await running;
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain('files/uploads/简历.txt');
    expect(text).toContain('read_file');
    expect(text).toContain('React、TypeScript');
    expect(text).toContain('私人资料');

    const file = result.details.files[0];
    expect(file).toMatchObject({ name: '简历.txt', kind: 'text', path: 'files/uploads/简历.txt' });
    const stored = await readTextFile(SESSION, 'files/uploads/简历.txt');
    expect(stored?.text).toBe(content);
    expect(result.details.summary).toContain('收到 1 个文件');
  });

  it('DOCX 简历：原文件存二进制，抽取文本写到 cache/uploads 并返回预览', async () => {
    const bridge = stubBridge();
    const running = askFileTool.execute('c-docx', { title: '上传简历' }, undefined);
    await waitForRequest(1);
    const xml =
      '<w:document><w:body><w:p><w:r><w:t>李四 · 后端 5 年</w:t></w:r></w:p><w:p><w:r><w:t>技能：Go、PostgreSQL</w:t></w:r></w:p></w:body></w:document>';
    const bytes = zipSync({ 'word/document.xml': strToU8(xml) });
    bridge.respond('c-docx', {
      status: 'answered',
      files: [
        {
          name: '简历.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          size: bytes.length,
          data: base64Bytes(bytes),
        },
      ],
    });
    const result = await running;
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain('Word .docx');
    expect(text).toContain('cache/uploads/简历.txt');
    expect(text).toContain('李四 · 后端 5 年');

    const file = result.details.files[0];
    expect(file).toMatchObject({ kind: 'docx', textPath: 'cache/uploads/简历.txt' });
    expect(file?.chars).toBeGreaterThan(0);
    const extracted = await readTextFile(SESSION, 'cache/uploads/简历.txt');
    expect(extracted?.text).toContain('Go、PostgreSQL');
    expect((await statFile(SESSION, 'files/uploads/简历.docx'))?.kind).toBe('binary');
  });

  it('纯图片 DOCX 虽然没有可读文字，已保存的原件仍算写入', async () => {
    const bridge = stubBridge();
    const running = askFileTool.execute('c-image-docx', {}, undefined);
    await waitForRequest(1);
    const bytes = zipSync({
      'word/document.xml': strToU8(
        '<w:document><w:body><w:p><w:r><w:drawing/></w:r></w:p></w:body></w:document>',
      ),
    });
    bridge.respond('c-image-docx', {
      status: 'answered',
      files: [
        {
          name: '图表.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          size: bytes.length,
          data: base64Bytes(bytes),
        },
      ],
    });
    const result = await running;
    expect(result.isError).toBe(true);
    expect(result.details.files).toEqual([]);
    expect((await statFile(SESSION, 'files/uploads/图表.docx'))?.kind).toBe('binary');
    expect(hasSideEffect('ask_file', {}, result.details)).toBe(true);
    expect(textOf(result)).toContain('原件已保存');
  });

  it('混合上传按原件数量限额，不把正文提取失败说成原件未保存', async () => {
    const bridge = stubBridge();
    const running = askFileTool.execute('c-mixed', { max_files: 2 }, undefined);
    await waitForRequest(1);
    const bytes = zipSync({ 'word/document.xml': strToU8('<w:document><w:body/></w:document>') });
    bridge.respond('c-mixed', {
      status: 'answered',
      files: [
        {
          name: '空白.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          size: bytes.length,
          data: base64Bytes(bytes),
        },
        { name: '第一个.txt', mimeType: 'text/plain', size: 1, data: base64Text('a') },
        { name: '第二个.txt', mimeType: 'text/plain', size: 1, data: base64Text('b') },
      ],
    });
    const result = await running;
    expect(result.details.savedCount).toBe(2);
    expect(result.details.files.map((file) => file.name)).toEqual(['第一个.txt']);
    expect(textOf(result)).toContain('原件已保存');
    expect(textOf(result)).toContain('最多收 2 个文件');
    expect(textOf(result)).not.toContain('没有保存的文件');
    expect(await statFile(SESSION, 'files/uploads/第二个.txt')).toBeFalsy();
  });

  it('PDF 只保存文件并给出 pdf 工具读法，不在这里解析', async () => {
    const bridge = stubBridge();
    const running = askFileTool.execute('c-pdf', {}, undefined);
    await waitForRequest(1);
    const pdfBytes = Buffer.from('%PDF-1.4 fake', 'utf8');
    bridge.respond('c-pdf', {
      status: 'answered',
      files: [
        {
          name: 'resume.pdf',
          mimeType: 'application/pdf',
          size: pdfBytes.length,
          data: pdfBytes.toString('base64'),
        },
      ],
    });
    const result = await running;
    expect(result.isError).toBeFalsy();
    const text = textOf(result);
    expect(text).toContain('files/uploads/resume.pdf');
    expect(text).toContain('pdf(action="info"');
    expect(result.details.files[0]).toMatchObject({
      kind: 'pdf',
      path: 'files/uploads/resume.pdf',
    });
    expect((await statFile(SESSION, 'files/uploads/resume.pdf'))?.kind).toBe('binary');
  });

  it('图片：支持图片的模型直接收到图片块；纯文本模型会提示换格式', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');

    const bridge = stubBridge();
    setImageSupport(true);
    const running = askFileTool.execute('c-img-ok', {}, undefined);
    await waitForRequest(1);
    bridge.respond('c-img-ok', {
      status: 'answered',
      files: [{ name: '简历.png', mimeType: 'image/png', size: 8, data: png }],
    });
    const ok = await running;
    expect(ok.isError).toBeFalsy();
    const imageBlock = (ok.content as { type?: string; mimeType?: string }[]).find(
      (block) => block.type === 'image',
    );
    expect(imageBlock?.mimeType).toBe('image/png');
    expect(textOf(ok)).toContain('files/uploads/简历.png');
    expect(ok.details.files[0]).toMatchObject({ kind: 'image' });

    setImageSupport(false);
    const runningPlain = askFileTool.execute('c-img-no', {}, undefined);
    await waitForRequest(2);
    bridge.respond('c-img-no', {
      status: 'answered',
      files: [{ name: '简历.png', mimeType: 'image/png', size: 8, data: png }],
    });
    const rejected = await runningPlain;
    expect(rejected.isError).toBe(true);
    expect(rejected.details.code).toBe('unsupported');
    expect(textOf(rejected)).toContain('不支持图片');
  });

  it('用户取消或没传文件：返回 skipped，不假装收到文件', async () => {
    const bridge = stubBridge();
    const running = askFileTool.execute('c-skip', {}, undefined);
    await waitForRequest(1);
    bridge.respond('c-skip', { status: 'denied' });
    const result = await running;
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('skipped');
    expect(textOf(result)).toContain('取消了上传');
    expect(textOf(result)).toContain('没有收到任何文件');

    const runningEmpty = askFileTool.execute('c-empty', {}, undefined);
    await waitForRequest(2);
    bridge.respond('c-empty', { status: 'answered', files: [] });
    const empty = await runningEmpty;
    expect(empty.isError).toBe(true);
    expect(empty.details.code).toBe('skipped');
  });

  it('不支持的格式与旧版 .doc 会被拒绝并说明原因', async () => {
    const bridge = stubBridge();
    const running = askFileTool.execute('c-bad', {}, undefined);
    await waitForRequest(1);
    bridge.respond('c-bad', {
      status: 'answered',
      files: [
        { name: '简历.doc', mimeType: 'application/msword', size: 10, data: base64Text('x') },
        { name: 'note.exe', mimeType: 'application/octet-stream', size: 10, data: base64Text('x') },
      ],
    });
    const result = await running;
    expect(result.isError).toBe(true);
    expect(result.details.code).toBe('unsupported');
    expect(result.details.rejected).toHaveLength(2);
    expect(textOf(result)).toContain('旧版 .doc');
    expect(textOf(result)).toContain('Word（.docx）');
  });

  it('accept 与 max_files 生效：只收指定格式，多出来的文件被拒绝', async () => {
    const bridge = stubBridge();
    const running = askFileTool.execute(
      'c-limit',
      { accept: ['pdf', 'txt'], max_files: 2 },
      undefined,
    );
    await waitForRequest(1);
    const request = uploadRequest(0);
    expect(request.accept).toEqual(['pdf', 'txt']);
    expect(request.maxFiles).toBe(2);

    bridge.respond('c-limit', {
      status: 'answered',
      files: [
        { name: 'a.txt', mimeType: 'text/plain', size: 2, data: base64Text('甲') },
        { name: 'b.md', mimeType: 'text/markdown', size: 2, data: base64Text('乙') },
        { name: 'c.txt', mimeType: 'text/plain', size: 2, data: base64Text('丙') },
        { name: 'd.txt', mimeType: 'text/plain', size: 2, data: base64Text('丁') },
      ],
    });
    const result = await running;
    expect(result.isError).toBeFalsy();
    expect(result.details.files).toHaveLength(2);
    expect(result.details.savedCount).toBe(2);
    expect(result.details.rejected.map((item) => item.name)).toEqual(['b.md', 'd.txt']);
    expect(textOf(result)).toContain('没有保存的文件');
    expect(textOf(result)).toContain('最多收 2 个文件');
  });

  it('没有会话上下文或 accept 全非法时直接报错', async () => {
    setReadScope(null);
    const noSession = await askFileTool.execute('c1', {}, undefined);
    expect(noSession.details.code).toBe('no_session');

    setReadScope(SESSION);
    const badAccept = await askFileTool.execute(
      'c2',
      { accept: ['exe', 'doc'] as unknown as 'pdf'[] },
      undefined,
    );
    expect(badAccept.isError).toBe(true);
    expect(badAccept.details.code).toBe('invalid_accept');
    expect(requests).toHaveLength(0);
  });
});
