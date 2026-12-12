/**
 * 内置搜索引擎适配：每个引擎只提供两样东西——怎么拼结果页地址，怎么从结果页取链接。
 *
 * extract 都是自包含函数（只引用 document / HTMLAnchorElement / window），因为
 * `chrome.scripting.executeScript` 会把函数体序列化后注入页面执行，模块级变量在页面里不存在。
 * 抽取只做结构匹配，不判断内容真假；被拦截时用 blocked 标记交给上层处理。
 */

import type { RawSearchPage, SearchEngine, SearchEngineId } from './types';

function extractBing(): RawSearchPage {
  const body = document.body?.textContent ?? '';
  const blocked = /unusual traffic|captcha|verify you are human|安全验证|人机验证/i.test(body);
  const nodes = Array.from(document.querySelectorAll('#b_results > li.b_algo'));
  const hits = nodes
    .map((node) => {
      const link = node.querySelector('h2 a');
      const snippet = node.querySelector('.b_caption p, .b_algoSlug, .b_lineclamp2, .b_lineclamp3');
      return {
        title: (link?.textContent ?? '').trim(),
        url: link instanceof HTMLAnchorElement ? link.href : '',
        snippet: (snippet?.textContent ?? '').trim(),
      };
    })
    .filter((hit) => hit.title.length > 0 && hit.url.length > 0);
  return { hits, blocked };
}

function extractBaidu(): RawSearchPage {
  const body = document.body?.textContent ?? '';
  const blocked = /百度安全验证|请输入验证码|安全验证|网络不给力/.test(body);
  const nodes = Array.from(document.querySelectorAll('#content_left > div'));
  const hits = nodes
    .map((node) => {
      const link = node.querySelector('h3 a');
      const snippet = node.querySelector(
        '[class*="content-right"], .c-abstract, [class*="abstract"], .c-span-last',
      );
      return {
        title: (link?.textContent ?? '').trim(),
        url: link instanceof HTMLAnchorElement ? link.href : '',
        snippet: (snippet?.textContent ?? '').trim(),
      };
    })
    .filter((hit) => hit.title.length > 0 && hit.url.length > 0);
  return { hits, blocked };
}

/**
 * 只内置两个引擎：中文内容百度更全，英文与技术内容 Bing 更稳。
 * 不做「并行多引擎」——成本翻倍、结果大量重复；只做「主引擎失败后按固定顺序降级」。
 */
export const SEARCH_ENGINES: Record<SearchEngineId, SearchEngine> = {
  bing: {
    id: 'bing',
    name: 'Bing',
    hostSuffix: 'bing.com',
    buildUrl: (query) =>
      `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-Hans`,
    extract: extractBing,
  },
  baidu: {
    id: 'baidu',
    name: '百度',
    hostSuffix: 'baidu.com',
    buildUrl: (query) => `https://www.baidu.com/s?wd=${encodeURIComponent(query)}&ie=utf-8&rn=20`,
    extract: extractBaidu,
  },
};

export const SEARCH_ENGINE_IDS: readonly SearchEngineId[] = ['bing', 'baidu'];

export const SEARCH_ENGINE_OPTIONS: { value: SearchEngineId; label: string; hint: string }[] = [
  { value: 'bing', label: 'Bing', hint: '英文与技术内容更稳' },
  { value: 'baidu', label: '百度', hint: '中文内容更全' },
];

export function isSearchEngineId(value: unknown): value is SearchEngineId {
  return value === 'bing' || value === 'baidu';
}

/** 主引擎在前，其余按固定顺序作为降级候选。 */
export function searchEngineOrder(primary: SearchEngineId): SearchEngine[] {
  return [primary, ...SEARCH_ENGINE_IDS.filter((id) => id !== primary)].map(
    (id) => SEARCH_ENGINES[id],
  );
}
