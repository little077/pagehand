/**
 * 联网搜索的领域类型：引擎契约、结果结构与失败语义。
 *
 * 这里只有类型，不碰浏览器 API：引擎适配、标签页生命周期、
 * 结果规范化各自在单独文件里，工具层只做编排。
 */

/**
 * 引擎 id。内置引擎用固定字面量（见 `BuiltinEngineId`），自定义引擎是运行时生成的字符串，
 * 所以对外统一按 string 处理；需要区分「有没有精调抽取」时看 `SearchEngine.verifyHost` 与来源。
 */
export type SearchEngineId = string;

/** 内置引擎 id：这几个在 `engines.ts` 里有各自精调的抽取函数。 */
export type BuiltinEngineId = 'bing' | 'baidu' | 'google' | 'ddg';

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
  /**
   * 结果页搜索框里实际显示的查询词（能取到时）。用来确认页面确实刷新成了这次查询的结果，
   * 而不是上一次搜索残留的旧页面；自定义引擎取不到时留空。
   */
  query?: string;
}

export interface SearchEngine {
  id: SearchEngineId;
  name: string;
  /** 结果页主机后缀：Bing 常跳到 cn.bing.com，所以按后缀匹配而不是全等。自定义引擎取模板地址的 host。 */
  hostSuffix: string;
  /** 结果页地址，查询词在这里编码。 */
  buildUrl: (query: string) => string;
  /**
   * 从结果页抽取候选链接。必须是自包含函数：`chrome.scripting` 只序列化函数体，
   * 引用模块变量会在页面里变成 undefined。内置引擎用精调抽取，自定义引擎用通用抽取。
   */
  extract: () => RawSearchPage;
  /**
   * 是否要求导航结束后仍停在引擎域名下。内置引擎为 true（跳到验证码页/别站要判为取错页）；
   * 自定义引擎为 false：站点可能重定向、带中间跳转，或在内网域名，强行校验只会误杀。
   */
  verifyHost: boolean;
  /** true 表示这是用户自己配的引擎，UI 可删除、抽取走通用逻辑。 */
  custom: boolean;
}

/**
 * 用户自定义引擎的持久化配置：只存名称与结果页地址模板，不存任何密钥。
 * `urlTemplate` 里含占位符（主写法 `{query}`），运行时把查询词编码后替换进去。
 */
export interface CustomSearchEngineConfig {
  id: SearchEngineId;
  name: string;
  urlTemplate: string;
}

export type SearchStatus = 'ok' | 'empty' | 'blocked' | 'failed';
export type SearchErrorCode =
  | 'invalid_query'
  | 'tab_create_failed'
  | 'navigation_timeout'
  | 'tab_closed'
  | 'injection_failed'
  | 'extract_failed'
  | 'wrong_page'
  /** 结果页一直停在上一次查询的内容上，没等到新结果，已丢弃不返回。 */
  | 'stale_page'
  /** 所有引擎返回的结果都和查询明显无关（被降级或只匹配了前几个字）。 */
  | 'irrelevant_results';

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
