import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { browser } from 'wxt/browser';
import {
  type BatchOutcome,
  describeCall,
  formatBatchResult,
  formatReadResult,
  formatWriteResult,
} from './chrome-api-format';
import {
  BATCH_METHOD,
  type ChromeNamespace,
  isBatchable,
  isChromeNamespace,
  methodNames,
  methodSpec,
  namespaceList,
  namespaceSummary,
  permissionLabel,
  permissionOf,
  readOps,
  validateCall,
} from './chrome-api-whitelist';
import { errorMessage } from './errors';

const parameters = Type.Object({
  namespace: Type.String({
    description: `命名空间：${namespaceList().join(' / ')}；传 "help" 查看可用方法与参数示例。`,
  }),
  method: Type.String({
    description: '方法名；batch 表示一次执行多个写操作；help 时传 "list" 或某个命名空间名。',
  }),
  args: Type.Optional(
    Type.Array(Type.Unknown(), {
      description:
        '按位置传参，每个元素对应 chrome 方法的一个实参。例如 bookmarks.move: [["12","13"], {"parentId":"24"}]。无参方法省略。',
    }),
  ),
});

export type ChromeApiErrorCode =
  | 'not_allowed'
  | 'invalid_args'
  | 'permission_missing'
  | 'not_found'
  | 'unsupported'
  | 'api_error';

interface ChromeApiDetails {
  namespace: string;
  method: string;
  /** 给步骤卡的一句话回执。 */
  summary?: string;
  count?: number;
  partial?: boolean;
  truncated?: boolean;
  error?: string;
  code?: ChromeApiErrorCode;
  /** `permission_missing` 时带上缺的权限 id，侧边栏据此弹授权条。 */
  permission?: string;
}

type ChromeApiResult = AgentToolResult<ChromeApiDetails>;

function okResult(text: string, details: ChromeApiDetails): ChromeApiResult {
  return { content: [{ type: 'text', text }], details };
}

function errorResult(
  message: string,
  code: ChromeApiErrorCode,
  details: ChromeApiDetails,
): ChromeApiResult {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    details: { ...details, error: message, code },
  };
}

function helpList(): string {
  const lines = ['chrome_api 支持的命名空间：'];
  for (const namespace of namespaceList()) {
    const count = methodNames(namespace).length;
    const batch = isBatchable(namespace) ? ' + batch' : '';
    lines.push(`- ${namespace}：${namespaceSummary(namespace)}（${count} 个方法${batch}）`);
  }
  lines.push(
    `用法：chrome_api({namespace:"help", method:"<命名空间>"}) 看签名与示例；写操作可用 method:"${BATCH_METHOD}" 一次确认多个。`,
  );
  return lines.join('\n');
}

function helpNamespace(namespace: string): string {
  if (!isChromeNamespace(namespace)) {
    return `没有 "${namespace}" 这个命名空间。可用：${namespaceList().join(' / ')}。`;
  }
  const lines = [`chrome.${namespace}：${namespaceSummary(namespace)}`];
  for (const name of methodNames(namespace)) {
    const spec = methodSpec(namespace, name);
    if (!spec) continue;
    const marker = spec.write === true ? '[写] ' : '';
    lines.push(`- ${marker}${spec.signature}`);
    lines.push(`  参数：${spec.params}`);
    lines.push(`  示例：${spec.example}`);
  }
  if (isBatchable(namespace)) {
    lines.push(
      '- [写] batch({"ops": [{"method": "...", "args": [...]}, ...]}) — 一次确认、顺序执行，最多 50 个；只能放本命名空间的写方法。',
    );
  }
  return lines.join('\n');
}

type Callable = (...args: unknown[]) => Promise<unknown>;

function apiOf(namespace: ChromeNamespace): Record<string, Callable> | null {
  const api = (browser as unknown as Record<string, unknown>)[namespace];
  if (typeof api !== 'object' || api === null) return null;
  return api as Record<string, Callable>;
}

async function hasPermission(namespace: ChromeNamespace): Promise<boolean> {
  const permission = permissionOf(namespace);
  if (!permission) return true;
  try {
    // 声明文件里 contains 同时有 Promise 与 callback 两个重载，这里只取 Promise 那个。
    const contains = browser.permissions.contains as unknown as (query: {
      permissions: string[];
    }) => Promise<boolean>;
    return await contains({ permissions: [permission] });
  } catch {
    // 拿不准时放行：真正的拒绝会由 API 自己报错，不要在这里误报。
    return true;
  }
}

function looksNotFound(message: string): boolean {
  return /not found|does not exist|no (bookmark|window|download|tab|session)|invalid (bookmark|window|download|tab|session|id)|cannot find/i.test(
    message,
  );
}

function mapApiError(error: unknown): { code: ChromeApiErrorCode; message: string } {
  const raw = errorMessage(error);
  if (/permission|not allowed|requires/i.test(raw)) {
    return {
      code: 'permission_missing',
      message: `浏览器没有授予这个 API 的权限：${raw}。让用户在「设置 → 浏览器权限」里允许后再试。`,
    };
  }
  if (looksNotFound(raw)) {
    return {
      code: 'not_found',
      message: `目标不存在：${raw}。先读一次（bookmarks.get / downloads.search / windows.getAll / list_tabs）拿到有效 id，不要猜。`,
    };
  }
  return {
    code: 'api_error',
    message: `${raw}。如果这次调用可能已经生效（写操作），先读一次确认结果，不要直接重复执行。`,
  };
}

/** bookmarks.move / remove 支持传数组：逐个调用，合成一条回执，只弹一次确认。 */
async function callPerId(
  method: string,
  args: readonly unknown[],
  api: Record<string, Callable>,
): Promise<{ text: string; count: number; failed: number }> {
  const ids = args[0] as string[];
  const rest = args.slice(1);
  const failures: string[] = [];
  let done = 0;
  for (const id of ids) {
    try {
      await api[method]?.([id], ...rest);
      done += 1;
    } catch (error) {
      failures.push(`[${id}] ${errorMessage(error)}`);
    }
  }
  const head =
    method === 'move'
      ? `已移动 ${done} / ${ids.length} 个书签`
      : `已删除 ${done} / ${ids.length} 项（不可恢复）`;
  if (failures.length === 0) return { text: head, count: done, failed: 0 };
  return {
    text: `${head}\n失败：\n${failures.map((line) => `  ${line}`).join('\n')}`,
    count: done,
    failed: failures.length,
  };
}

function summarize(
  namespace: ChromeNamespace,
  method: string,
  count?: number,
  truncated?: boolean,
): string {
  const parts = [describeCall(namespace, method)];
  if (typeof count === 'number') parts.push(`${count} 项`);
  const text = parts.join(' · ');
  return truncated ? `${text}（已截断）` : text;
}

export const chromeApiTool: AgentTool<typeof parameters, ChromeApiDetails> = {
  name: 'chrome_api',
  label: '浏览器数据',
  description:
    '读写浏览器自身的数据：标签页查询、窗口、书签、浏览历史、下载、最近关闭的会话、常访问站点。只处理浏览器层面的数据，不读页面正文（用 read_page）、不操作页面元素（用 interact）。参数不确定时先 namespace="help" 取签名和示例。写操作（删除、移动、关闭窗口、取消下载）执行前会弹确认；整理书签这类成批改动先把方案讲给用户，再用 method="batch" 一次提交，不要逐个调用。返回结果已裁剪字段并限制条数，截断时会提示如何收窄。',
  parameters,
  replay: 'never',
  executionMode: 'sequential',
  async execute(_toolCallId, params, signal): Promise<ChromeApiResult> {
    const args = params.args ?? [];
    const details: ChromeApiDetails = { namespace: params.namespace, method: params.method };

    if (params.namespace === 'help') {
      const text = params.method === 'list' ? helpList() : helpNamespace(params.method);
      return okResult(text, { ...details, namespace: 'help', summary: '查看 chrome_api 用法' });
    }

    if (signal?.aborted) {
      return errorResult('调用已取消。', 'api_error', details);
    }

    const validation = validateCall(params.namespace, params.method, args);
    if (!validation.ok) {
      return errorResult(validation.message, validation.code, details);
    }

    const namespace = params.namespace as ChromeNamespace;
    if (!(await hasPermission(namespace))) {
      const permission = permissionOf(namespace) ?? namespace;
      return errorResult(
        `chrome.${namespace} 还没有被授权。让用户打开「设置 → 浏览器权限」，允许「${permissionLabel(permission)}」，然后重试一次；在用户点过之前不要换其他方法绕。`,
        'permission_missing',
        { ...details, permission },
      );
    }

    const api = apiOf(namespace);
    if (!api) {
      return errorResult(
        `当前浏览器没有 chrome.${namespace}（可能是不支持的平台）。如实告诉用户这个限制，不要反复重试。`,
        'unsupported',
        details,
      );
    }

    if (params.method === BATCH_METHOD) {
      const ops = readOps(args) ?? [];
      const outcomes: BatchOutcome[] = [];
      for (const op of ops) {
        if (signal?.aborted) {
          outcomes.push({ method: op.method, ok: false, error: '已取消' });
          continue;
        }
        try {
          await api[op.method]?.(...(op.args ?? []));
          outcomes.push({ method: op.method, ok: true });
        } catch (error) {
          outcomes.push({ method: op.method, ok: false, error: errorMessage(error) });
        }
      }
      const text = formatBatchResult(namespace, outcomes);
      const okCount = outcomes.filter((item) => item.ok).length;
      const failed = outcomes.length - okCount;
      if (failed === outcomes.length && outcomes.length > 0) {
        return errorResult(text, 'api_error', { ...details, count: 0 });
      }
      return okResult(text, {
        ...details,
        count: okCount,
        ...(failed > 0 ? { partial: true } : {}),
        summary: `批量完成 ${okCount}/${outcomes.length}`,
      });
    }

    const spec = methodSpec(namespace, params.method);
    if (!spec) {
      return errorResult('方法不在白名单里。', 'not_allowed', details);
    }

    const call = api[params.method];
    if (typeof call !== 'function') {
      return errorResult(
        `chrome.${namespace}.${params.method} 在当前浏览器里不可用。说明平台限制，不要换方法硬试。`,
        'unsupported',
        details,
      );
    }

    try {
      if (
        namespace === 'bookmarks' &&
        (params.method === 'move' || params.method === 'remove') &&
        Array.isArray(args[0])
      ) {
        const result = await callPerId(params.method, args, api);
        const summary = result.failed > 0 ? `部分失败（${result.failed} 项）` : undefined;
        return okResult(result.text, {
          ...details,
          count: result.count,
          ...(summary ? { summary } : {}),
        });
      }

      const data = await call(...args);
      const formatted =
        spec.write === true
          ? formatWriteResult(namespace, params.method, args, data)
          : formatReadResult(namespace, params.method, data, spec);
      return okResult(formatted.text, {
        ...details,
        count: formatted.count,
        truncated: formatted.truncated,
        summary: summarize(namespace, params.method, formatted.count, formatted.truncated),
      });
    } catch (error) {
      const mapped = mapApiError(error);
      return errorResult(mapped.message, mapped.code, details);
    }
  },
};
