import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { type Browser, browser } from 'wxt/browser';
import {
  releaseToolTarget,
  requireToolTarget,
  toolTargetErrorCode,
  toolTargetErrorMessage,
  toolTargetOfTab,
} from '@/lib/agent/tool-targets';
import { type PageScriptOutcome, runScriptInPage } from '@/lib/page/execute-script';
import { errorMessage } from './errors';

const MAX_CODE_CHARS = 8_000;
const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_TIMEOUT_MS = 15_000;
/** 硬闸：超过就整段拒绝，既不传输也不落盘，避免把后台线程拖死。 */
const MAX_RESULT_CHARS = 200_000;

const parameters = Type.Object({
  code: Type.String({
    description:
      '在目标页面主世界执行的异步函数体。顶层直接写 return（例：return document.title），可以直接 await；不要包成 (()=>{...})()，那样拿不到返回值。只返回需要的字段——整页 HTML 会超限。它跑在页面真实环境里，代码中的 fetch 会带上该站点的登录态，不要用它做登录、支付或提交订单。',
    minLength: 1,
    maxLength: MAX_CODE_CHARS,
  }),
  tab_id: Type.Optional(
    Type.Number({
      description:
        '目标标签页 id，来自 list_tabs。省略时用当前活动标签页；实际执行的就是这个标签页，不要猜。',
      minimum: 0,
    }),
  ),
  timeout_ms: Type.Optional(
    Type.Number({
      description:
        '等待上限，默认 8000 毫秒，最大 15000。超时只停止等待，不会中断页面里已经在跑的脚本。',
      minimum: 1000,
      maximum: MAX_TIMEOUT_MS,
    }),
  ),
  label: Type.Optional(
    Type.String({
      description: '一句话说明这段脚本做什么，显示在运行记录里。',
      maxLength: 40,
    }),
  ),
});

type ExecuteJsCode =
  | 'no_page'
  | 'unsupported_page'
  | 'csp_blocked'
  | 'timeout'
  | 'no_value'
  | 'unserializable'
  | 'too_large'
  | 'page_error'
  | 'exec_failed'
  | 'aborted'
  | 'permission_target_missing'
  | 'permission_target_mismatch';

interface ExecuteJsDetails {
  tabId?: number;
  origin?: string | null;
  codeChars?: number;
  resultChars?: number;
  durationMs?: number;
  error?: string;
  code?: ExecuteJsCode;
}

function errorResult(
  message: string,
  details: ExecuteJsDetails,
): AgentToolResult<ExecuteJsDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

type InjectionResult = { result?: unknown; error?: string };

/** `world: 'MAIN'` 让脚本能看到页面自己的变量；wxt 的类型里没有这个字段，按现有工具的写法断言。 */
const injectScript = browser.scripting.executeScript as unknown as (details: {
  target: { tabId: number };
  world: 'MAIN';
  func: typeof runScriptInPage;
  args: [string, number, string];
}) => Promise<InjectionResult[]>;

class PageTimeoutError extends Error {}

async function withTimeout<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new PageTimeoutError()), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function resolveTab(tabId: number | undefined): Promise<Browser.tabs.Tab | null> {
  if (typeof tabId === 'number') {
    try {
      return await browser.tabs.get(tabId);
    } catch {
      return null;
    }
  }
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  return tab ?? null;
}

function readOutcome(results: InjectionResult[] | undefined): PageScriptOutcome {
  const first = results?.[0];
  if (first?.error) return { kind: 'error', message: first.error };
  const value = first?.result;
  if (!value || typeof value !== 'object') {
    return { kind: 'error', message: '页面没有返回执行结果（页面可能已被关闭或正在跳转）。' };
  }
  return value as PageScriptOutcome;
}

export const executeJsTool: AgentTool<typeof parameters, ExecuteJsDetails> = {
  name: 'execute_js',
  label: '执行页面脚本',
  description:
    '在指定标签页里执行一小段 JavaScript 并把返回值带回来。只在 read_page、collect、inspect + interact 都拿不到时才用：' +
    '每次都必须经用户单独确认，拒绝后停止。脚本会真实修改页面，也可能以用户身份发请求。' +
    '一次只做一件事，传 label 说明目的，只 return 数据。不要用它做登录、发送、支付、提交、删除或绕过验证码。',
  parameters,
  replay: 'never',
  executionMode: 'sequential',

  async execute(toolCallId, params, signal): Promise<AgentToolResult<ExecuteJsDetails>> {
    const startedAt = Date.now();
    const base: ExecuteJsDetails = { codeChars: params.code.length };

    if (signal?.aborted) {
      return errorResult('执行已取消。', { ...base, code: 'aborted' });
    }

    const tab = await resolveTab(params.tab_id);
    const target = toolTargetOfTab(tab);
    if (!target) {
      return errorResult(
        '没有找到可执行的标签页。先用 list_tabs 确认目标还在，或让用户打开对应页面；不要凭 tab_id 猜。',
        { ...base, code: 'no_page' },
      );
    }

    if (!target.origin) {
      return errorResult(
        `这个页面不是普通网页（${target.url}），浏览器不允许在它上面执行脚本。换一个 http/https 页面再试。`,
        { ...base, tabId: target.tabId, origin: null, code: 'unsupported_page' },
      );
    }

    if (signal?.aborted) {
      return errorResult('执行已取消。', { ...base, code: 'aborted' });
    }
    try {
      requireToolTarget(toolCallId, 'execute_js', { ...target, script: params.code });
    } catch (error) {
      const code = toolTargetErrorCode(error);
      return errorResult(code ? toolTargetErrorMessage(code) : errorMessage(error), {
        ...base,
        tabId: target.tabId,
        origin: target.origin,
        code: code ?? 'exec_failed',
      });
    } finally {
      releaseToolTarget(toolCallId);
    }

    const timeoutMs = params.timeout_ms ?? DEFAULT_TIMEOUT_MS;
    const scoped: ExecuteJsDetails = {
      ...base,
      tabId: target.tabId,
      origin: target.origin,
    };

    let outcome: PageScriptOutcome;
    try {
      const results = await withTimeout(
        injectScript({
          target: { tabId: target.tabId },
          world: 'MAIN',
          func: runScriptInPage,
          args: [params.code, MAX_RESULT_CHARS, target.url],
        }),
        timeoutMs,
      );
      outcome = readOutcome(results);
    } catch (error) {
      if (error instanceof PageTimeoutError) {
        return errorResult(
          `超过 ${timeoutMs} 毫秒没有返回。脚本可能仍在页面里继续执行；如果页面已经卡住，` +
            '用 tab({ action: "reload", tab_id }) 刷新它。换方案时不要原样重跑同一段代码。',
          { ...scoped, durationMs: Date.now() - startedAt, code: 'timeout' },
        );
      }
      return errorResult(
        `执行失败：${errorMessage(error)}。先 read_page 确认页面还在，再决定是否重试。`,
        {
          ...scoped,
          durationMs: Date.now() - startedAt,
          code: 'exec_failed',
        },
      );
    }

    const durationMs = Date.now() - startedAt;

    switch (outcome.kind) {
      case 'target_changed':
        return errorResult(toolTargetErrorMessage('permission_target_mismatch'), {
          ...scoped,
          durationMs,
          code: 'permission_target_mismatch',
        });

      case 'value':
        return {
          content: [{ type: 'text', text: outcome.text }],
          details: { ...scoped, resultChars: outcome.chars, durationMs },
        };

      case 'no_value':
        return errorResult(
          '代码执行了，但没有返回值。把要拿的数据用 return 交出来，例如 return document.querySelectorAll(".item").length；' +
            '只有 console.log 是拿不到东西的。',
          { ...scoped, durationMs, code: 'no_value' },
        );

      case 'unserializable':
        return errorResult(
          `返回值是 ${outcome.type}，不能转成文本。DOM 节点用 return el.outerHTML；函数或带循环引用的对象先挑字段，` +
            '例如 return { name: obj.name, count: list.length }。',
          { ...scoped, durationMs, code: 'unserializable' },
        );

      case 'too_large':
        return errorResult(
          `返回值 ${outcome.chars} 字符，超过单次上限 ${MAX_RESULT_CHARS}，结果没有回传。把 return 收窄：` +
            '只返回需要的字段（如 items.map(x => x.name)）；确实要整份数据时，分几次取，或用 write_file 落盘后再读。',
          { ...scoped, resultChars: outcome.chars, durationMs, code: 'too_large' },
        );

      case 'csp_blocked':
        return errorResult(
          '这个站点的安全策略（CSP）禁止在页面里执行动态脚本。改用：① read_page 读正文；' +
            '② collect 采集列表；③ 内容确实在 JS 状态里时，请用户导出或手动提供。不要重试同一段代码。',
          { ...scoped, durationMs, code: 'csp_blocked' },
        );

      default:
        return errorResult(
          `页面里的代码抛了异常：${outcome.message}。先确认元素或数据还在（read_page / inspect），` +
            '再改代码重试一次；不要原样重跑。',
          { ...scoped, durationMs, error: outcome.message, code: 'page_error' },
        );
    }
  },
};
