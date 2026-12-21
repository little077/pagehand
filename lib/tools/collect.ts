import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { browser } from 'wxt/browser';
import {
  type CollectOutcome,
  type CollectRequest,
  cancelCollectScrollInPage,
  collectInPage,
} from '@/lib/page/collect';
import { MAX_ARTIFACT_CHARS } from '@/lib/sessions/artifacts';
import {
  COLLECT_NEXT_STEP,
  type CollectDetails,
  type CollectToolErrorCode,
  formatCollectForModel,
  toCollectDetails,
} from './collect-format';
import { type CollectBatch, readCollectSnapshot, saveCollectSnapshot } from './collect-snapshot';
import { errorMessage } from './errors';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  snapshot_id: Type.Optional(
    Type.String({
      description:
        '续读本会话已保存的列表，用上次 collect 返回的 snapshot_id。只搭配 offset 和 limit，不访问网页。',
      minLength: 1,
      maxLength: 80,
    }),
  ),
  offset: Type.Optional(
    Type.Integer({
      description: '快照中跳过的条数，从 0 开始。只用于 snapshot_id，按上次给出的下一批位置续读。',
      minimum: 0,
    }),
  ),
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
    Type.Integer({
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
  viewport_only: Type.Optional(
    Type.Boolean({
      description:
        '只取当前视口可见的列表项，包含部分可见项。需要点击详情或截图时先用它，不传 scroll。',
    }),
  ),
  max_new_items: Type.Optional(
    Type.Integer({
      minimum: 1,
      maximum: 2000,
      description:
        '连续采集的停止阈值，按本次调用从首屏起累计的可读项计数。达标就不再滚动，保留最后一屏完整结果。只配合 bottom 使用。',
    }),
  ),
  scroll: Type.Optional(
    Type.Object(
      {
        to: Type.Union([Type.Literal('next'), Type.Literal('bottom')], {
          description:
            'next 最多前进一屏，只返回移动后可见项（含重叠项）。bottom 批量连续采集，供纯列表遍历。',
        }),
        max_rounds: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: 40,
            description: '限制单次连续采集的滚动轮数，最多 40。next 始终最多一轮。',
          }),
        ),
        container: Type.Optional(
          Type.String({
            description:
              '滚动容器 CSS 选择器，例如评论列表；省略时滚整个页面。和 container_ref 二选一。',
            maxLength: 500,
          }),
        ),
        container_ref: Type.Optional(
          Type.String({
            description:
              '滚动容器 ref，来自 inspect；和 container 二选一。ref 失效时用 container 或重新 inspect。',
            maxLength: 40,
          }),
        ),
      },
      { description: '处理完当前屏后用 next。纯列表遍历才用 bottom。' },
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

function batchResult(batch: CollectBatch) {
  return {
    content: [{ type: 'text' as const, text: formatCollectForModel(batch) }],
    details: toCollectDetails(batch),
  };
}

export const collectTool: AgentTool<typeof parameters, CollectDetails> = {
  name: 'collect',
  label: '采集列表',
  description:
    '按 CSS 选择器或 inspect 返回的 ref 批量读取当前页面里的一组重复项：评论、搜索结果、商品、表格行、岗位列表。返回匹配条数、去重后的条数和前 N 条样本；每条默认取文字和链接，也可以指定字段。' +
    '仅在任务还需要更多记录时按提示用 snapshot_id 和 offset 读取后续批次，页面重排也保持采集时的顺序。读完快照不表示已遍历整个网站。' +
    '用户说“列出 / 统计 / 汇总 / 取前 N 条 / 这些评论都说了什么 / 最低价是多少 / 表格有多少行”时用它。' +
    '先用 inspect 找到重复项：inspect 会返回 selector 或 ref，直接拿来用；只传 ref 时取同组兄弟项，ref + selector 时在 ref 容器内取。不要从 HTML 猜选择器；选择器太宽会报 too_broad。' +
    '只读：不点击、不提交；默认不滚动。需要详情、截图或逐项处理时，先用 viewport_only=true 处理当前屏，再传 scroll={to:"next"}，保留 fields，按链接或 ID 去重叠项。仅批量读取纯列表才用 bottom，取前 N 项时设 max_new_items。limit 只限定返回条数。scroll 后列表可能重渲染；取项优先用 selector，或 container_ref + 子项 selector，不要依赖会失效的单项 ref。' +
    '单篇文章、公告、博客用 read_page；找按钮、输入框用 inspect；不要用 collect 读整页 prose。' +
    '不滚动时 count 是 DOM 匹配数，滚动时只统计实际观察到的匹配项，缺少行标识时相同内容可能合并，不能当成全站总数。' +
    '如果列表在 iframe、shadow DOM 里，或需要点击“加载更多”，v1 取不到，会明确说明。',
  parameters,
  replay: 'safe',
  // 滚动和截图共享当前视口，同一批并发会导致两次 next 都读到后面一屏。
  executionMode: 'sequential',
  async execute(_toolCallId, params, signal) {
    if (signal?.aborted) {
      return errorResult('采集列表已取消。', 'aborted');
    }

    const scope = currentReadScope();
    if (params.snapshot_id !== undefined) {
      const offset = params.offset ?? 0;
      const limit = params.limit ?? 20;
      if (
        params.selector !== undefined ||
        params.ref !== undefined ||
        params.fields !== undefined ||
        params.dedupe !== undefined ||
        params.scroll !== undefined ||
        params.viewport_only !== undefined ||
        params.max_new_items !== undefined ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 50
      ) {
        return errorResult(
          '续读只能传 snapshot_id、非负整数 offset 和 1～50 的整数 limit。',
          'invalid_batch',
        );
      }
      let batch: CollectBatch | null = null;
      try {
        if (scope !== 'global')
          batch = await readCollectSnapshot(scope, params.snapshot_id, offset, limit);
      } catch {
        return errorResult(
          '无法读取本地快照，请核对已保存的进度再重新采集。',
          'snapshot_unavailable',
        );
      }
      if (signal?.aborted || scope !== currentReadScope())
        return errorResult('采集列表已取消。', 'aborted');
      if (!batch)
        return errorResult(
          '当前会话找不到这份列表快照，请核对编号或重新采集。',
          'snapshot_unavailable',
        );
      if (!batch.returned)
        return errorResult(
          `快照只有 ${batch.unique} 条，已无后续内容。offset 必须小于 ${batch.unique}。`,
          'invalid_batch',
        );
      return batchResult(batch);
    }
    if (params.offset !== undefined) {
      return errorResult(
        'offset 需要搭配上次 collect 返回的 snapshot_id，不能用于实时网页。',
        'invalid_batch',
      );
    }
    if (!params.ref && !params.selector) {
      return errorResult(
        'collect 需要 selector 或 ref。先用 inspect 找到重复项的选择器，或把 inspect 返回的 ref 传进来。',
        'selector_invalid',
      );
    }

    const threshold = params.max_new_items;
    const rounds = params.scroll?.max_rounds;
    if (
      params.scroll &&
      ((params.scroll.to !== 'bottom' && params.scroll.to !== 'next') ||
        (params.scroll.container && params.scroll.container_ref))
    ) {
      return errorResult(
        '请指定 next 或 bottom，滚动容器只能传 container 或 container_ref 之一。',
        'invalid_batch',
      );
    }
    if (
      threshold !== undefined &&
      (params.scroll?.to !== 'bottom' ||
        !Number.isInteger(threshold) ||
        threshold < 1 ||
        threshold > 2000)
    ) {
      return errorResult('max_new_items 仅用于 bottom，请传 1～2000 的整数。', 'invalid_batch');
    }
    if (rounds !== undefined && (!Number.isInteger(rounds) || rounds < 1 || rounds > 40)) {
      return errorResult('max_rounds 请传 1～40 的整数。', 'invalid_batch');
    }
    const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) {
      return errorResult('找不到当前标签页，请先打开一个网页再试。', 'no_tab');
    }
    const tabId = tab.id;
    if (!tab.url || !/^https?:/i.test(tab.url)) {
      return errorResult(
        '当前标签页不是普通网页（可能是浏览器内部页、扩展商店或本地文件），Pagehand 无法采集。请切换到 http/https 网页。',
        'unsupported_page',
      );
    }
    if (/\.pdf(?:[?#]|$)/i.test(tab.url)) {
      return errorResult('当前页面是 PDF，请用 pdf 工具读取，不要用 collect。', 'unsupported_page');
    }

    if (signal?.aborted) {
      return errorResult('采集列表已取消。', 'aborted');
    }

    const abortToken = params.scroll && signal ? crypto.randomUUID() : '';
    const request: CollectRequest = {
      ...(scope !== 'global' ? { snapshotBudget: MAX_ARTIFACT_CHARS } : {}),
      ...(abortToken ? { abortToken } : {}),
      ...(params.scroll
        ? {
            scroll: {
              ...(params.scroll.to === 'next' ? { to: 'next' as const } : {}),
              ...(rounds !== undefined ? { maxRounds: rounds } : {}),
              ...(params.scroll.container ? { container: params.scroll.container } : {}),
              ...(params.scroll.container_ref
                ? { container_ref: params.scroll.container_ref }
                : {}),
            },
          }
        : {}),
      ...(params.ref ? { ref: params.ref } : {}),
      ...(params.selector ? { selector: params.selector } : {}),
      ...(params.viewport_only ? { viewportOnly: true } : {}),
      ...(threshold !== undefined ? { maxNewItems: threshold } : {}),
      ...(params.fields ? { fields: params.fields } : {}),
      ...(params.limit !== undefined ? { limit: params.limit } : {}),
      ...(params.dedupe !== undefined ? { dedupe: params.dedupe } : {}),
    };

    const cancelScroll = () => {
      if (!abortToken) return;
      void injectScript({
        target: { tabId },
        func: cancelCollectScrollInPage as unknown as (...args: unknown[]) => unknown,
        args: [abortToken],
      }).catch(() => {});
    };
    if (abortToken) signal?.addEventListener('abort', cancelScroll, { once: true });
    let results: InjectionResult[];
    try {
      results = await injectScript({
        target: { tabId },
        func: collectInPage as unknown as (...args: unknown[]) => unknown,
        args: [request],
      });
    } catch (error) {
      return errorResult(
        `采集列表失败：${errorMessage(error)}。可能页面还在加载、不允许扩展读取，或已经跳转；先等页面加载完，或让用户点开这个标签再试。`,
        'inject_failed',
      );
    } finally {
      if (abortToken) signal?.removeEventListener('abort', cancelScroll);
    }

    if (signal?.aborted || scope !== currentReadScope()) {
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

    if (scope === 'global' || outcome.unique <= outcome.returned) return batchResult(outcome);
    const batch = await saveCollectSnapshot(scope, outcome);
    if (signal?.aborted || scope !== currentReadScope())
      return errorResult('采集列表已取消。', 'aborted');
    return batchResult(batch);
  },
};
