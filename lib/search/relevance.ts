/**
 * 搜索质量判断：把「页面还停在上一次查询」和「结果和这次查询明显无关」挡在模型上下文之外。
 *
 * 背景（2026-12-14 实测诊断包）：同一个搜索标签页复用导航时，页面可能在结果还没更新
 * 时就被读到，拿到的是上一次查询的结果；搜索引擎（尤其国内 Bing）在被自动化高频查询时
 * 也会返回只匹配了前几个字的降级结果（查「融选科技」返回「融」的汉字释义）。两种情况
 * 都曾以 status=ok 返回给模型，模型据此浪费了几十次调用。这里做两层判断：
 * 1. 页面搜索框里的词是否就是这次查询（sameSearchQuery）；
 * 2. 结果标题/摘要是否真的命中了查询里「有辨识度」的词（isSearchResultRelevant）。
 *
 * 都是纯函数，不碰浏览器 API，便于单测。
 */

import type { SearchHit } from './types';

/** 查询里常见但没有辨识度的词：去掉后才能看出用户到底在查哪家公司/哪个东西。 */
const NOISE_TERMS = new Set([
  '公司',
  '公司简介',
  '有限公司',
  '股份有限公司',
  '招聘',
  '招聘信息',
  '岗位',
  '职位',
  '面试',
  '面试经验',
  '评价',
  '怎么样',
  '好不好',
  '靠谱吗',
  '简介',
  '主营业务',
  '业务',
  '参保人数',
  '参保',
  '成立时间',
  '成立',
  '经营状态',
  '经营异常',
  '经营',
  '工商信息',
  '工商',
  '风险',
  '口碑',
  '待遇',
  '加班',
  '工作体验',
  '员工',
  '团队',
  '规模',
  '融资',
  '股东',
  '产品',
  '信息',
  '查询',
  '情况',
  '注册资本',
  '法律诉讼',
  '司法',
  '劳动纠纷',
  '前景',
  '发展',
  '工作',
  '薪资',
  '工资',
  '什么',
  '有哪些',
  '介绍',
  '地址',
  '官网',
  '数据',
  '科技',
  '网络',
  '智能',
  '软件',
  '信息',
  '电子',
  '文化',
  '传媒',
  '集团',
  '平台',
  '服务',
  '系统',
  '开发',
  '技术',
  '股份',
]);

/** 常见的城市名：单独命中「杭州」不算命中了查询——那只是地名。 */
const CITY_TERMS = new Set([
  '北京',
  '上海',
  '广州',
  '深圳',
  '杭州',
  '西安',
  '成都',
  '武汉',
  '南京',
  '苏州',
  '天津',
  '重庆',
  '长沙',
  '郑州',
  '青岛',
  '厦门',
  '福州',
  '济南',
  '合肥',
  '宁波',
  '无锡',
  '东莞',
  '佛山',
  '珠海',
  '昆明',
  '沈阳',
  '大连',
  '哈尔滨',
  '长春',
  '石家庄',
  '太原',
  '南昌',
  '贵阳',
  '南宁',
  '海口',
  '兰州',
  '银川',
  '西宁',
  '乌鲁木齐',
  '呼和浩特',
  '拉萨',
  '三亚',
  '温州',
  '嘉兴',
  '绍兴',
  '金华',
  '台州',
  '泉州',
  '常州',
  '徐州',
  '烟台',
  '潍坊',
  '惠州',
  '中山',
]);

const QUERY_SPLIT = /[\s,，。；;、|/\\()（）【】[\]{}<>《》"'“”‘’!?！？:：]+/u;

/** 归一化查询词用于比对：统一空白、大小写与括号引号这类不影响语义的标点。 */
export function normalizeQueryText(value: string): string {
  return value
    .replace(/\u3000/g, ' ')
    .replace(/[（）()【】[\]“”"'‘’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** 结果页搜索框里的词是否就是这次的查询（容忍空白和中英文括号差异）。 */
export function sameSearchQuery(echo: string, query: string): boolean {
  const left = normalizeQueryText(echo);
  const right = normalizeQueryText(query);
  return left.length > 0 && left === right;
}

/**
 * 从查询里挑出有辨识度的词：去掉噪音词与城市名，剩下的按长度倒序。
 * 如果去掉后什么都不剩（比如只查「杭州 招聘」），退回只去噪音词的那一组；
 * 仍然为空就返回空数组——此时不做相关性判断，避免误杀。
 */
export function coreSearchTerms(query: string): string[] {
  const tokens = query
    .split(QUERY_SPLIT)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => [...token].length >= 2 && !NOISE_TERMS.has(token));
  const distinctive = tokens.filter((token) => !CITY_TERMS.has(token));
  const pool = distinctive.length > 0 ? distinctive : tokens;
  return [...new Set(pool)].sort(
    (left, right) => [...right].length - [...left].length || left.localeCompare(right),
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 判断一条命中是否包含这个词：
 * - 纯英文/数字词（如 Vertiv、React）：按词边界整词匹配，避免 ai 命中 email；
 * - 2 个字的中文词：整词出现即可；
 * - 更长的中文词：按相邻两字切片，至少命中 2 个不同切片才算——「融」的释义页
 *   只命中「融选」里的 1 个切片或 0 个，不会通过；真正的公司名/产品名会命中多个。
 */
function termMatches(term: string, haystack: string): boolean {
  if (/^[\x20-\x7e]+$/.test(term)) {
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(term)}([^a-z0-9]|$)`, 'i');
    return pattern.test(haystack);
  }
  const chars = [...term];
  if (chars.length <= 2) return haystack.includes(term);
  const bigrams = new Set<string>();
  for (let index = 0; index + 1 < chars.length; index += 1) {
    bigrams.add(`${chars[index]}${chars[index + 1]}`);
  }
  let hit = 0;
  for (const bigram of bigrams) {
    if (haystack.includes(bigram)) hit += 1;
  }
  return hit >= Math.min(2, bigrams.size);
}

/**
 * 结果和查询是否相关：只要有一条命中的标题或摘要里出现了任一「有辨识度的词」就算相关。
 * 查询里没有可判断的词时返回 true（不误杀）。
 */
export function isSearchResultRelevant(query: string, hits: readonly SearchHit[]): boolean {
  if (hits.length === 0) return false;
  const terms = coreSearchTerms(query);
  if (terms.length === 0) return true;
  return hits.some((hit) => {
    const haystack = `${hit.title} ${hit.snippet}`.toLowerCase();
    return terms.some((term) => termMatches(term, haystack));
  });
}
