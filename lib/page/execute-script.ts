/**
 * 在页面主世界里执行模型写的一小段脚本。
 *
 * 这个函数会被 `chrome.scripting.executeScript` 序列化后注入，必须自包含：
 * 只能引用参数和浏览器全局，不能引用模块级常量、导入值或类实例。
 */

export type PageScriptOutcome =
  | { kind: 'value'; text: string; chars: number }
  | { kind: 'no_value' }
  | { kind: 'target_changed' }
  | { kind: 'unserializable'; type: string }
  | { kind: 'too_large'; chars: number }
  | { kind: 'csp_blocked' }
  | { kind: 'error'; message: string };

export async function runScriptInPage(
  source: string,
  maxChars: number,
  expectedUrl?: string,
): Promise<PageScriptOutcome> {
  // 后台检查到脚本注入之间，标签页仍可能发生导航。
  if (expectedUrl !== undefined && location.href !== expectedUrl) return { kind: 'target_changed' };
  let compiled: () => Promise<unknown>;
  try {
    compiled = new Function(`return (async () => {\n${source}\n})()`) as () => Promise<unknown>;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // 严格 CSP 的站点会在这里抛 EvalError；页面里没有别的办法绕过，只能如实报告。
    if (/unsafe-eval|content security policy/i.test(message)) return { kind: 'csp_blocked' };
    return { kind: 'error', message: `代码没有通过编译：${message}` };
  }

  let value: unknown;
  try {
    value = await compiled();
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return { kind: 'error', message };
  }

  if (value === undefined || value === null) return { kind: 'no_value' };

  let text: string;
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value, null, 2);
    } catch {
      return { kind: 'unserializable', type: typeof value };
    }
    if (typeof text !== 'string') return { kind: 'unserializable', type: typeof value };
  }

  // 硬闸放在传输之前：整页 HTML 可能几 MB，先量长度，超了就直接拒，不把字节搬回后台。
  if (text.length > maxChars) return { kind: 'too_large', chars: text.length };
  return { kind: 'value', text, chars: text.length };
}
