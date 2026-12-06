import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { browser } from 'wxt/browser';
import {
  type CollectOutcome,
  type CollectRequest,
  type CollectScrollResult,
  type CollectScrollSummary,
  collectInPage,
  scrollCollectContainer,
} from '@/lib/page/collect';
import {
  COLLECT_NEXT_STEP,
  type CollectDetails,
  type CollectToolErrorCode,
  formatCollectForModel,
  toCollectDetails,
} from './collect-format';
import { errorMessage } from './errors';

const parameters = Type.Object({
  ref: Type.Optional(
    Type.String({
      description:
        '来自 inspect 的元素 ref。只传 ref 时，取这个元素同一组的兄弟项；ref + selector 时，把 ref 当作容器，在容器内取重复项。',
      maxLength: 40,
    }),
  ),
  selector: Type.Optional(
    Type.String({
      description:
        '重复项的 CSS 选择器，例如评论项、搜索结果项、商品项、表格行。和 ref 二选一；先用 inspect 或 read_page(mode="html") 找到它，不要猜。',
      maxLength: 500,
    }),
  ),
  fields: Type.Optional(
    Type.Record(
      Type.String(),
      Type.Object({
        selector: Type.Optional(
          Type.String({
            description: '字段在这个重复项内部的 CSS 选择器；省略表示取重复项本身。',
            maxLength: 300,
          }),
        ),
        attr: Type.Optional(
          Type.String({
            description:
              '取这个属性而不是文本，例如 href、src、data-id、aria-label。href/src 会转成绝对地址；value、on* 等敏感属性不会返回。',
            maxLength: 60,
          }),
        ),
      }),
    ),
  ),
  limit: Type.Optional(
    Type.Number({
      description: '最多返回多少条，默认 20，范围 1～50。超过时结果会说明还剩多少条。',
      minimum: 1,
      maximum: 50,
    }),
  ),
  dedupe: Type.Optional(
    Type.Boolean({
      description: '是否按文本和链接去重，默认 true。列表里有合法重复项时传 false。',
    }),
  ),
  scroll: Type.Optional(
    Type.Object(
      {
        to: Type.Literal('bottom'),
        container: Type.Optional(
          Type.String({
            description:
              '要滚到底的容器 CSS 选择器，例如评论列表；省略时滚整个页面。和 container_ref 二选一。',
            maxLength: 500,
          }),
        ),
        container_ref: Type.Optional(
          Type.String({
            description:
              '要滚到底的容器 ref，来自 inspect；和 container 二选一。ref 失效时用 container 或重新 inspect。',
            maxLength: 40,
          }),
        ),
      },
      { description: '先滚到底再采集。需要加载更多时用它，不要多次 delta_y。' },
    ),
  ),
});

type InjectionDetails = {
  target: { tabId: number };
  func: (...args: unknown[]) => unknown;
  args?: unknown[];
};

type InjectionResult = { frameId: number; result?: unknown };

const injectScript = browser.scripting.executeScript as unknown as (
  details: InjectionDetails,
) => Promise<InjectionResult[]>;

function errorResult(
  message: string,
  code: CollectToolErrorCode,
): { isError: true; content: { type: 'text'; text: string }[]; details: CollectDetails } {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    details: { error: message, code },
  };
}

export const collectTool: AgentTool<typeof parameters, CollectDetails> = {
  name: 'collect',
  label: '采集列表',
  description:
    '按 CSS 选择器或 inspect 返回的 ref 批量读取当前页面里的一组重复项：评论、搜索结果、商品、表格行、岗位列表。返回匹配条数、去重后的条数和前 N 条样本；每条默认取文字和链接，也可以指定字段。' +
    '用户说“列出 / 统计 / 汇总 / 取前 N 条 / 这些评论都说了什么 / 最低价是多少 / 表格有多少行”时用它。' +
    '先用 inspect 找到重复项：inspect 会返回 selector 或 ref，直接拿来用；只传 ref 时取同组兄弟项，ref + selector 时在 ref 容器内取。不要从 HTML 猜选择器；选择器太宽会报 too_broad。' +
    '只读：不点击、不提交、不修改页面；传 scroll 时只滚动指定容器。需要加载更多时，传 scroll={to:"bottom", container:"..."} 先滚到底再取，不要多次 delta_y。scroll 后列表可能重渲染；取项优先用 selector，或 container_ref + 子项 selector，不要依赖会失效的单项 ref。' +
    '单篇文章、公告、博客用 read_page；找按钮、输入框用 inspect；不要用 collect 读整页 prose。' +
    'count 是当前 DOM 中的匹配数；虚拟列表可能小于页面显示总数。' +
    '如果列表在 iframe、shadow DOM 里，或需要点击“加载更多”，v1 取不到，会明确说明。',
  parameters,
  replay: 'safe',
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted) {
      return errorResult('采集列表已取消。', 'aborted');
    }

    if (!params.ref && !params.selector) {
      return errorResult(
        'collect 需要 selector 或 ref。先用 inspect 找到重复项的选择器，或把 inspect 返回的 ref 传进来。',
        'selector_invalid',
      );
    }

    const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) {
      return errorResult('找不到当前标签页，请先打开一个网页再试。', 'no_tab');
    }
    if (!tab.url || !/^https?:/i.test(tab.url)) {
      return errorResult(
        '当前标签页不是普通网页（可能是浏览器内部页、扩展商店或本地文件），Pagehand 无法采集。请切换到 http/https 网页。',
        'unsupported_page',
      );
    }
    if (/\.pdf(?:[?#]|$)/i.test(tab.url)) {
      return errorResult('当前页面是 PDF，请用 pdf 工具读取，不要用 collect。', 'unsupported_page');
    }

    let scrollSummary: CollectScrollSummary | undefined;
    if (params.scroll) {
      let scrollResults: InjectionResult[];
      try {
        scrollResults = await injectScript({
          target: { tabId: tab.id },
          func: scrollCollectContainer as unknown as (...args: unknown[]) => unknown,
          args: [
            {
              ...(params.scroll.container ? { container: params.scroll.container } : {}),
              ...(params.scroll.container_ref
                ? { container_ref: params.scroll.container_ref }
                : {}),
              maxRounds: 40,
              settleMs: 600,
            },
          ],
        });
      } catch (error) {
        return errorResult(
          `滚动容器失败：${errorMessage(error)}。可能页面还在加载、不允许扩展读取，或已经跳转。`,
          'inject_failed',
        );
      }
      const scrollOutcome = scrollResults[0]?.result as CollectScrollResult | undefined;
      if (!scrollOutcome) {
        return errorResult('页面没有返回滚动结果，可能还在加载；稍后重试。', 'inject_failed');
      }
      if (!scrollOutcome.ok) {
        const next = COLLECT_NEXT_STEP[scrollOutcome.code];
        return errorResult(
          `${scrollOutcome.message}${next ? `\n下一步：${next}` : ''}`,
          scrollOutcome.code,
        );
      }
      scrollSummary = {
        rounds: scrollOutcome.rounds,
        at_bottom: scrollOutcome.at_bottom,
        end_marker: scrollOutcome.end_marker,
        height: scrollOutcome.height,
        stopped_by: scrollOutcome.stopped_by,
      };
    }

    if (signal?.aborted) {
      return errorResult('采集列表已取消。', 'aborted');
    }

    const request: CollectRequest = {
      ...(params.ref ? { ref: params.ref } : {}),
      ...(params.selector ? { selector: params.selector } : {}),
      ...(params.fields ? { fields: params.fields } : {}),
      ...(params.limit !== undefined ? { limit: params.limit } : {}),
      ...(params.dedupe !== undefined ? { dedupe: params.dedupe } : {}),
    };

    let results: InjectionResult[];
    try {
      results = await injectScript({
        target: { tabId: tab.id },
        func: collectInPage as unknown as (...args: unknown[]) => unknown,
        args: [request],
      });
    } catch (error) {
      return errorResult(
        `采集列表失败：${errorMessage(error)}。可能页面还在加载、不允许扩展读取，或已经跳转；先等页面加载完，或让用户点开这个标签再试。`,
        'inject_failed',
      );
    }

    if (signal?.aborted) {
      return errorResult('采集列表已取消。', 'aborted');
    }

    const outcome = results[0]?.result as CollectOutcome | undefined;
    if (!outcome) {
      return errorResult('页面没有返回列表结果，可能还在加载；稍后重试。', 'inject_failed');
    }

    if (!outcome.ok) {
      const next = COLLECT_NEXT_STEP[outcome.code];
      const text = `${outcome.message}${next ? `\n下一步：${next}` : ''}`;
      return {
        isError: true,
        content: [{ type: 'text', text }],
        details: { error: outcome.message, code: outcome.code },
      };
    }

    const withScroll = scrollSummary ? { ...outcome, scroll: scrollSummary } : outcome;
    return {
      content: [{ type: 'text', text: formatCollectForModel(withScroll) }],
      details: toCollectDetails(withScroll),
    };
  },
};
