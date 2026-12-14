import { describe, expect, it } from 'vitest';
import { coreSearchTerms, isSearchResultRelevant, sameSearchQuery } from '@/lib/search/relevance';
import type { SearchHit } from '@/lib/search/types';

function hits(...items: [title: string, snippet?: string][]): SearchHit[] {
  return items.map(([title, snippet = ''], index) => ({
    title,
    url: `https://example.com/${index}`,
    snippet,
  }));
}

describe('搜索查询回显比对', () => {
  it('忽略空白、大小写与中英文括号差异', () => {
    expect(sameSearchQuery(' 融选科技  杭州 ', '融选科技 杭州')).toBe(true);
    expect(
      sameSearchQuery('传播大脑科技(浙江)股份有限公司', '传播大脑科技（浙江）股份有限公司'),
    ).toBe(true);
    expect(sameSearchQuery('Vertiv 西安', 'vertiv 西安')).toBe(true);
  });

  it('不同查询不算匹配，空回显不算匹配', () => {
    expect(sameSearchQuery('融选科技 杭州 公司', '灰豚科技 杭州 数据')).toBe(false);
    expect(sameSearchQuery('传播大脑科技', '传播大脑科技 浙江日报 技术公司')).toBe(false);
    expect(sameSearchQuery('', '融选科技')).toBe(false);
  });
});

describe('查询核心词提取', () => {
  it('去掉城市与业务噪音词，优先公司名/品牌名', () => {
    expect(coreSearchTerms('融选科技 杭州 公司 主营业务 参保人数 面试 加班')[0]).toBe('融选科技');
    expect(coreSearchTerms('杭州 前端开发 招聘')[0]).toBe('前端开发');
    expect(coreSearchTerms('西安 前端 岗位')[0]).toBe('前端');
    expect(coreSearchTerms('亚米网 西安 公司 主营业务 简介')[0]).toBe('亚米网');
    expect(coreSearchTerms('杭州融选科技有限公司 参保人数')[0]).toBe('杭州融选科技有限公司');
  });

  it('全是噪音/城市词时退回城市词，完全没法判断时返回空', () => {
    expect(coreSearchTerms('杭州 招聘')).toEqual(['杭州']);
    expect(coreSearchTerms('公司 招聘')).toEqual([]);
  });
});

describe('搜索结果相关性', () => {
  it('复现诊断包：查公司名却返回汉字释义/城市百科 → 判为不相关', () => {
    // #57 融选科技 → 返回「融」的汉字释义
    expect(
      isSearchResultRelevant(
        '融选科技 杭州 公司 主营业务 参保人数 面试 加班',
        hits(
          ['漢字「融」の部首・画数・読み方・意味・筆順など', '融は、とかす…'],
          ['融 - Wikipedia', '『融』（とおる）は…'],
        ),
      ),
    ).toBe(false);
    // #64 杭州剧变时代科技有限公司 → 返回杭州市百科
    expect(
      isSearchResultRelevant(
        '杭州剧变时代科技有限公司',
        hits(['杭州市_百度百科', '杭州，简称“杭”，浙江省辖地级市'], ['杭州市人民政府门户网站', '']),
      ),
    ).toBe(false);
    // #56 自由笔记 → 返回「自由」百科
    expect(
      isSearchResultRelevant(
        '自由笔记 杭州 公司 主营业务 参保人数 成立时间',
        hits(['自由 - Wikipedia', '古アイルランド語の「ríar」は…']),
      ),
    ).toBe(false);
    // #73 传播大脑科技 → 返回娱乐新闻
    expect(
      isSearchResultRelevant(
        '传播大脑科技 浙江日报 技术公司',
        hits(['沈腾林允绯闻再添新料', '两人在偏远公园频繁出现']),
      ),
    ).toBe(false);
  });

  it('真正命中公司名/品牌名的结果判为相关', () => {
    expect(
      isSearchResultRelevant(
        '融选科技 杭州 公司 主营业务 参保人数 面试 加班',
        hits(['杭州融选科技有限公司 - 融选科技 - 爱企查', '法定代表人为廖章勇，参保人数为237人']),
      ),
    ).toBe(true);
    expect(
      isSearchResultRelevant(
        '杭州剧变时代科技有限公司',
        hits(['杭州剧变时代文化传媒有限公司 - 爱企查', '成立于2025年03月27日']),
      ),
    ).toBe(true);
    expect(
      isSearchResultRelevant(
        '自由笔记 杭州 公司 主营业务 参保人数 成立时间',
        hits(['「自由笔记招聘」-BOSS直聘', '杭州自由笔记人工智能科技有限公司…']),
      ),
    ).toBe(true);
    expect(
      isSearchResultRelevant(
        '杭州西格莫伊德科技有限公司',
        hits(['杭州西格莫伊德智能科技有限公司 - 爱企查', '']),
      ),
    ).toBe(true);
  });

  it('英文品牌按整词匹配，短英文词不会命中别的单词内部', () => {
    expect(
      isSearchResultRelevant(
        'Vertiv 西安 研发 面试 评价',
        hits(['维谛技术（Vertiv）深度求职指南', '外企龙头']),
      ),
    ).toBe(true);
    expect(isSearchResultRelevant('AI 岗位', hits(['email detail daily', 'mail']))).toBe(false);
  });

  it('查询里没有可判断的词时不误杀；空结果判为不相关', () => {
    expect(isSearchResultRelevant('公司 招聘', hits(['任何结果']))).toBe(true);
    expect(isSearchResultRelevant('杭州融选科技有限公司', [])).toBe(false);
  });
});
