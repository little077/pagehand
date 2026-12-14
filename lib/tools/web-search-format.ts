/**
 * 搜索结果的两套文案：`content` 给模型看（编号 + 标题 + 链接 + 摘要），
 * `details` 给 UI / 诊断包看（用了哪个引擎、试过几个、耗了多久）。
 *
 * 文案里必须说清「这只是候选入口」：模型很容易拿着摘要直接下结论，
 * 而摘要经常是过期或被截断的。
 */

import type { SearchErrorCode, SearchHit, SearchStatus } from '@/lib/search/types';

/** 批量搜索（queries）里每个查询各自的结果摘要。 */
export interface WebSearchBatchDetail {
  query: string;
  engine: string;
  engine_name: string;
  engines_tried: string[];
  status: SearchStatus;
  count: number;
  duration_ms: number;
  error?: string;
  code?: SearchErrorCode;
}

export interface WebSearchDetails {
  query: string;
  /** 实际产出结果（或最后一次尝试）的引擎 id。 */
  engine: string;
  engine_name: string;
  /** 按顺序试过的引擎名，降级时能看出换了哪个。 */
  engines_tried: string[];
  status: SearchStatus;
  count: number;
  tab_id: number | null;
  duration_ms: number;
  error?: string;
  code?: SearchErrorCode;
  /** 批量搜索时每个查询的结果摘要；单查询没有这个字段。 */
  batch?: WebSearchBatchDetail[];
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

export function formatSearchForModel(details: WebSearchDetails, hits: SearchHit[]): string {
  const head = `【搜索结果】${details.engine_name} · ${hits.length} 条 · ${seconds(details.duration_ms)}`;
  const fallback =
    details.engines_tried.length > 1
      ? `（${details.engines_tried[0]} 被拦截或没有结果，已改用 ${details.engine_name}）`
      : '';
  const list = hits.map((hit, index) => {
    const lines = [`${index + 1}. ${hit.title}`, `   ${hit.url}`];
    if (hit.snippet) lines.push(`   ${hit.snippet}`);
    return lines.join('\n');
  });
  return [
    fallback ? `${head}${fallback}` : head,
    ...list,
    '',
    '这些只是候选入口：要引用正文或核实数字，先用 fetch_url 抓公开页面再 read_file（不要为每条结果新开标签页）；需要登录态时才用已有标签页读；不要只凭摘要下结论。',
    '查一家公司背景可以按业务、工商状态、口碑、面试等不同维度分别搜（每家最多 10 次）；同一句查询不要原样重复，结果无关就换更具体的词。',
    '如果结果看起来和查询对不上（只匹配了「杭州」「融」这类单个词），不要采用：把查询缩短成公司全称或「品牌名 + 一个关键词」再搜。',
  ].join('\n');
}

export function formatSearchFailure(details: WebSearchDetails): string {
  const tried =
    details.engines_tried.length > 1 ? `（试过 ${details.engines_tried.join('、')}）` : '';
  if (details.code === 'stale_page') {
    return [
      `【搜索结果未刷新】${details.engine_name} 的结果页一直没刷新到这次查询${tried}，可能停在上一次搜索的结果上；已丢弃，没有当作结果返回。`,
      '下一步：把查询缩短成公司全称或品牌名再搜一次，或换一个引擎 / 用 fetch_url 打开公开页面核实；不要使用上一次搜索的结果。',
    ].join('\n');
  }
  if (details.status === 'blocked') {
    return [
      `【搜索被拦截】${details.engine_name}${tried} 返回了人机验证或风控页，没有可用的搜索结果。`,
      '这通常不是查询词的问题。下一步：在设置里换一个搜索引擎，或让用户先把搜索结果页打开并完成验证再让我读；不要重复搜同一句。',
    ].join('\n');
  }
  return [
    `【搜索失败】${details.engine_name}${tried} 没有完成搜索：${details.error ?? '未知原因'}。`,
    '下一步：换一个查询词或换引擎重试一次；仍然失败就如实告诉用户搜索没成功，不要编造结果。',
  ].join('\n');
}

export function formatSearchEmpty(details: WebSearchDetails): string {
  const tried =
    details.engines_tried.length > 1 ? `（试过 ${details.engines_tried.join('、')}）` : '';
  return [
    `【没有搜到结果】${details.engine_name}${tried} 没有返回任何链接。`,
    '下一步：换更具体的查询词（加站点名、时间、专有名词），或直接用 tab 打开用户给的页面；不要原样重搜。',
  ].join('\n');
}
