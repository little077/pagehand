/**
 * 联网搜索的领域类型：引擎契约、结果结构与失败语义。
 *
 * 这里只有类型，不碰浏览器 API：引擎适配、标签页生命周期、
 * 结果规范化各自在单独文件里，工具层只做编排。
 */

export type SearchEngineId = 'bing' | 'baidu';

/** 一条搜索结果。只保留模型真正会用的三个字段。 */
export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

/** 注入页面执行后的原始结果。blocked 是页面自己给出的信号，不是猜测。 */
export interface RawSearchPage {
  hits: SearchHit[];
  blocked: boolean;
}

export interface SearchEngine {
  id: SearchEngineId;
  name: string;
  /** 结果页主机后缀：Bing 常跳到 cn.bing.com，所以按后缀匹配而不是全等。 */
  hostSuffix: string;
  /** 结果页地址，查询词在这里编码。 */
  buildUrl: (query: string) => string;
  /**
   * 从结果页抽取候选链接。必须是自包含函数：`chrome.scripting` 只序列化函数体，
   * 引用模块变量会在页面里变成 undefined。
   */
  extract: () => RawSearchPage;
}

export type SearchStatus = 'ok' | 'empty' | 'blocked' | 'failed';

export type SearchErrorCode =
  | 'invalid_query'
  | 'tab_create_failed'
  | 'navigation_timeout'
  | 'tab_closed'
  | 'injection_failed'
  | 'extract_failed'
  | 'wrong_page';

/** 一次引擎尝试的结果。调用方据此决定是否换引擎重试。 */
export interface SearchOutcome {
  engine: SearchEngine;
  status: SearchStatus;
  hits: SearchHit[];
  tabId: number | null;
  durationMs: number;
  error?: string;
  code?: SearchErrorCode;
}
