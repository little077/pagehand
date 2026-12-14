import { describe, expect, it } from 'vitest';
import { availableTools } from '@/lib/tools';

describe('工具能力门控', () => {
  it('纯文本模型看不到 screenshot', () => {
    const names = availableTools(false).map((tool) => tool.name);

    expect(names).not.toContain('screenshot');
    expect(names).toContain('inspect');
    expect(names).toContain('collect');
    expect(names).toContain('interact');
    expect(names).toContain('tab');
    expect(names).toContain('read_page');
    expect(names).toContain('web_search');
    expect(names).toContain('fetch_url');
    expect(names).toContain('read_file');
    expect(names).toContain('list_files');
    expect(names).toContain('todo');
  });

  it('视觉模型能看到 screenshot', () => {
    expect(availableTools(true).map((tool) => tool.name)).toContain('screenshot');
  });

  it('tab 对纯文本和视觉模型都可用', () => {
    expect(availableTools(false).map((tool) => tool.name)).toContain('tab');
    expect(availableTools(true).map((tool) => tool.name)).toContain('tab');
  });

  it('记忆默认开放，总开关关闭时工具表里没有 memory', () => {
    expect(availableTools(false).map((tool) => tool.name)).toContain('memory');
    expect(availableTools(true, { memoryEnabled: true }).map((tool) => tool.name)).toContain(
      'memory',
    );
    expect(availableTools(false, { memoryEnabled: false }).map((tool) => tool.name)).not.toContain(
      'memory',
    );
  });
});
