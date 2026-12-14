/**
 * 搜索引擎适配：每个引擎只提供两样东西——怎么拼结果页地址，怎么从结果页取链接。
 *
 * 内置引擎有各自精调的抽取函数；用户自定义的引擎共用一套通用抽取，不为某个网站写选择器。
 * extract 都必须是自包含函数（只引用 document / HTMLAnchorElement / window），因为
 * `chrome.scripting.executeScript` 会把函数体序列化后注入页面执行，模块级变量在页面里不存在。
 * 抽取只做结构匹配，不判断内容真假；被拦截时用 blocked 标记交给上层处理。
 */

import type {
  BuiltinEngineId,
  CustomSearchEngineConfig,
  RawSearchPage,
  SearchEngine,
  SearchEngineId,
} from './types';

function extractBing(): RawSearchPage {
  const body = document.body?.textContent ?? '';
  const blocked = /unusual traffic|captcha|verify you are human|安全验证|人机验证/i.test(body);
  const box = document.querySelector('#sb_form_q, input[name="q"]');
  const query = box instanceof HTMLInputElement ? box.value.trim() : '';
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
  return { hits, blocked, ...(query ? { query } : {}) };
}

function extractBaidu(): RawSearchPage {
  const body = document.body?.textContent ?? '';
  const blocked = /百度安全验证|请输入验证码|安全验证|网络不给力/.test(body);
  const box = document.querySelector('#kw, input[name="wd"]');
  const query = box instanceof HTMLInputElement ? box.value.trim() : '';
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
  return { hits, blocked, ...(query ? { query } : {}) };
}

function extractGoogle(): RawSearchPage {
  const body = document.body?.textContent ?? '';
  const blocked = /unusual traffic|captcha|recaptcha|请先完成验证|enablejs|consent\.google/.test(
    body,
  );
  const box = document.querySelector('textarea[name="q"], input[name="q"]');
  const query =
    box instanceof HTMLTextAreaElement || box instanceof HTMLInputElement ? box.value.trim() : '';
  const nodes = Array.from(document.querySelectorAll('div.g'));
  const hits = nodes
    .map((node) => {
      const link = node.querySelector('a[href]');
      const heading = link?.querySelector('h3') ?? link;
      const snippet = node.querySelector('[data-sncf], .VwiC3b, .IsF0rd, .st');
      return {
        title: (heading?.textContent ?? '').trim(),
        url: link instanceof HTMLAnchorElement ? link.href : '',
        snippet: (snippet?.textContent ?? '').trim(),
      };
    })
    .filter((hit) => hit.title.length > 0 && hit.url.length > 0);
  return { hits, blocked, ...(query ? { query } : {}) };
}

/** DuckDuckGo 走静态 HTML 端点，结构稳定、不依赖脚本渲染，适合后台标签页直接解析。 */
function extractDdg(): RawSearchPage {
  const body = document.body?.textContent ?? '';
  const blocked = /anomaly|challenge|请完成人机验证/i.test(body);
  const box = document.querySelector('input[name="q"]');
  const query = box instanceof HTMLInputElement ? box.value.trim() : '';
  const nodes = Array.from(document.querySelectorAll('article, .result'));
  const hits = nodes
    .map((node) => {
      const link = node.querySelector('a.result__a, h2 a, a[href]');
      const snippet = node.querySelector('.result__snippet, .snippet');
      return {
        title: (link?.textContent ?? '').trim(),
        url: link instanceof HTMLAnchorElement ? link.href : '',
        snippet: (snippet?.textContent ?? '').trim(),
      };
    })
    .filter((hit) => hit.title.length > 0 && hit.url.length > 0);
  return { hits, blocked, ...(query ? { query } : {}) };
}

/**
 * 通用抽取：给自定义引擎兜底。不认任何具体站点，只按「可见正文链接」的通用特征收集——
 * 绝对 http(s) 地址、自身文字长度足够、且不是引擎自己的域名。结果会比精调抽取更杂，
 * 但保证用户加了任意搜索入口时仍能拿到候选链接，而不是直接报错。
 *
 * 必须自包含：这里不能引用模块作用域里的 hostSuffix，宿主过滤交给上层的 normalizeHits 与
 * isEnginePage 判断，注入函数只负责「把页面上看起来像结果的外链抓出来」。
 */
function extractGeneric(): RawSearchPage {
  const body = document.body?.textContent ?? '';
  const blocked =
    /captcha|recaptcha|unusual traffic|verify you are human|安全验证|人机验证|access denied|robot/i.test(
      body,
    );
  const seen = new Set<string>();
  const hits: { title: string; url: string; snippet: string }[] = [];
  const anchors = Array.from(document.querySelectorAll('a[href]'));
  for (const anchor of anchors) {
    if (!(anchor instanceof HTMLAnchorElement)) continue;
    let url: URL;
    try {
      url = new URL(anchor.href);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    const title = (anchor.textContent ?? '').replace(/\s+/g, ' ').trim();
    // 太短的几乎一定是「登录/下一页/分享」这类导航项，不是搜索结果标题。
    if (title.length < 6) continue;
    url.hash = '';
    const key = url.href;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ title, url: key, snippet: '' });
    if (hits.length >= 40) break;
  }
  const box = document.querySelector('input[name="q"], input[type="search"]');
  const query = box instanceof HTMLInputElement ? box.value.trim() : '';
  return { hits, blocked, ...(query ? { query } : {}) };
}

/**
 * 内置引擎：中文用百度更全，英文与技术用 Bing / Google 更稳，DuckDuckGo 走静态端点做稳定兜底。
 * 不做「并行多引擎」——成本翻倍、结果大量重复；只做「主引擎失败后按固定顺序降级」。
 */
export const BUILTIN_ENGINES: Record<BuiltinEngineId, SearchEngine> = {
  bing: {
    id: 'bing',
    name: 'Bing',
    hostSuffix: 'bing.com',
    buildUrl: (query) =>
      `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=zh-Hans`,
    extract: extractBing,
    verifyHost: true,
    custom: false,
  },
  baidu: {
    id: 'baidu',
    name: '百度',
    hostSuffix: 'baidu.com',
    buildUrl: (query) => `https://www.baidu.com/s?wd=${encodeURIComponent(query)}&ie=utf-8&rn=20`,
    extract: extractBaidu,
    verifyHost: true,
    custom: false,
  },
  google: {
    id: 'google',
    name: 'Google',
    hostSuffix: 'google.com',
    buildUrl: (query) => `https://www.google.com/search?q=${encodeURIComponent(query)}&num=20`,
    extract: extractGoogle,
    verifyHost: true,
    custom: false,
  },
  ddg: {
    id: 'ddg',
    name: 'DuckDuckGo',
    hostSuffix: 'duckduckgo.com',
    buildUrl: (query) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
    extract: extractDdg,
    verifyHost: true,
    custom: false,
  },
};

export const BUILTIN_ENGINE_IDS: readonly BuiltinEngineId[] = ['bing', 'baidu', 'google', 'ddg'];

export const BUILTIN_ENGINE_OPTIONS: { value: BuiltinEngineId; label: string; hint: string }[] = [
  { value: 'bing', label: 'Bing', hint: '英文与技术内容更稳' },
  { value: 'baidu', label: '百度', hint: '中文内容更全' },
  { value: 'google', label: 'Google', hint: '全球覆盖最广' },
  { value: 'ddg', label: 'DuckDuckGo', hint: '无追踪、结构稳定' },
];

export function isBuiltinEngineId(value: unknown): value is BuiltinEngineId {
  return typeof value === 'string' && (BUILTIN_ENGINE_IDS as readonly string[]).includes(value);
}

/**
 * 用户填写结果页地址时认识的占位符。主写法是 `{query}`，但网上流传的模板各家不同
 * （Edge 用 `{searchTerms}`、Chrome 用 `%s`、很多教程用 `{search_term}`），
 * 一并容忍，避免用户从别处抄来一个模板却因为占位符名字不同而静默失效。
 */
export const QUERY_PLACEHOLDERS: readonly string[] = [
  '{query}',
  '{searchTerms}',
  '{search_term}',
  '%s',
  '{q}',
];

/** 把查询词填进模板：替换第一个出现的任一占位符；找不到返回 null 交给上层报错。 */
export function resolveTemplateUrl(template: string, query: string): string | null {
  const encoded = encodeURIComponent(query);
  for (const token of QUERY_PLACEHOLDERS) {
    const at = template.indexOf(token);
    if (at >= 0) return template.slice(0, at) + encoded + template.slice(at + token.length);
  }
  // 没有占位符时，退化为把查询词追加到标准 q 参数：很多站点 `?q=` 可省略值直接拼接。
  if (/[?&]q=$/.test(template)) return `${template}${encoded}`;
  if (/[?&]q/.test(template)) return null;
  const joiner = template.includes('?') ? '&' : '?';
  return `${template}${joiner}q=${encoded}`;
}

/** 模板里是否至少含一个可识别的占位符（UI 校验与提示用）。 */
export function templateHasPlaceholder(template: string): boolean {
  return QUERY_PLACEHOLDERS.some((token) => template.includes(token));
}

/**
 * 由用户配置构造运行时引擎：buildUrl 走模板替换，extract 用通用抽取，
 * host 取模板地址的 hostname，verifyHost 关闭（自定义站点可能重定向或在内网）。
 * 配置非法（非 http/https 或解析失败）时返回 null，由调用方决定是否丢弃。
 */
export function buildCustomEngine(config: CustomSearchEngineConfig): SearchEngine | null {
  let host: string;
  try {
    const url = new URL(config.urlTemplate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    host = url.hostname;
  } catch {
    return null;
  }
  const name = config.name.trim() || host;
  return {
    id: config.id,
    name,
    hostSuffix: host,
    buildUrl: (query) => resolveTemplateUrl(config.urlTemplate, query) ?? '',
    extract: extractGeneric,
    verifyHost: false,
    custom: true,
  };
}

/** 内置引擎对象列表，按展示顺序。 */
export function builtinEngines(): SearchEngine[] {
  return BUILTIN_ENGINE_IDS.map((id) => BUILTIN_ENGINES[id]);
}

/**
 * 解析本轮可用的引擎集合：内置引擎 + 用户自定义引擎（非法的自定义会被跳过）。
 * 自定义里若 id 与内置冲突，以内置为准，避免用户配置覆盖精调抽取。
 */
export function resolveEngines(customs: readonly CustomSearchEngineConfig[]): SearchEngine[] {
  const list = builtinEngines();
  const seen = new Set<SearchEngineId>(list.map((engine) => engine.id));
  for (const config of customs) {
    if (seen.has(config.id)) continue;
    const engine = buildCustomEngine(config);
    if (!engine) continue;
    seen.add(engine.id);
    list.push(engine);
  }
  return list;
}

/** 主引擎在前，其余按集合顺序作为降级候选；降级只在内置引擎之间发生。 */
export function searchEngineOrder(
  primary: SearchEngineId,
  engines: SearchEngine[],
): SearchEngine[] {
  const chosen = engines.find((engine) => engine.id === primary) ?? engines[0];
  if (!chosen) return [];
  const fallback = engines.filter((engine) => engine.id !== chosen.id && !engine.custom);
  return [chosen, ...fallback];
}
