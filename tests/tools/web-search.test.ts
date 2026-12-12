import { describe, expect, it } from 'vitest';
import {
  formatSearchEmpty,
  formatSearchFailure,
  formatSearchForModel,
  type WebSearchDetails,
} from '@/lib/tools/web-search-format';

function details(overrides: Partial<WebSearchDetails> = {}): WebSearchDetails {
  return {
    query: '测试',
    engine: 'bing',
    engine_name: 'Bing',
    engines_tried: ['Bing'],
    status: 'ok',
    count: 1,
    tab_id: 7,
    duration_ms: 1200,
    ...overrides,
  };
}

describe('搜索工具文案', () => {
  it('成功时给出编号、标题、链接和「只是候选入口」的提醒', () => {
    const text = formatSearchForModel(details(), [
      { title: '标题一', url: 'https://example.com/a', snippet: '摘要一' },
    ]);
    expect(text).toContain('Bing');
    expect(text).toContain('1. 标题一');
    expect(text).toContain('https://example.com/a');
    expect(text).toContain('候选入口');
  });

  it('被拦截时说明是风控而不是查询词问题，并给出下一步', () => {
    const text = formatSearchFailure(
      details({ status: 'blocked', engines_tried: ['Bing', '百度'] }),
    );
    expect(text).toContain('人机验证');
    expect(text).toContain('换一个搜索引擎');
  });

  it('空结果不是错误，但仍要求换查询词而不是原样重搜', () => {
    const text = formatSearchEmpty(details({ status: 'empty', count: 0 }));
    expect(text).toContain('没有搜到结果');
    expect(text).toContain('不要原样重搜');
  });

  it('失败时带上原始错误，方便模型判断是不是网络问题', () => {
    const text = formatSearchFailure(
      details({ status: 'failed', error: '结果页 12 秒内没有加载完' }),
    );
    expect(text).toContain('结果页 12 秒内没有加载完');
  });

  it('降级成功时告诉模型换了引擎', () => {
    const text = formatSearchForModel(
      details({ engine: 'baidu', engine_name: '百度', engines_tried: ['Bing', '百度'] }),
      [{ title: '标题', url: 'https://example.com/z', snippet: '' }],
    );
    expect(text).toContain('已改用 百度');
  });
});
