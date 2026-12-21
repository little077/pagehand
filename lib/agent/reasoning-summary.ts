import type { AssistantMessage } from '@earendil-works/pi-ai';

// 只接受供应商明确标注的公开摘要。thinking 的正文、加密块和签名本身从不发往侧栏。
export function publicReasoningSummary(message: AssistantMessage): string | undefined {
  const parts: string[] = [];
  for (const block of message.content) {
    if (block.type !== 'thinking' || block.redacted || !block.thinkingSignature) continue;
    try {
      // pi 的 Chat Completions 适配器在块结束时合并 reasoning_details。
      const details: unknown = JSON.parse(block.thinkingSignature);
      if (Array.isArray(details)) {
        for (const detail of details) {
          if (detail?.type === 'reasoning.summary' && typeof detail.summary === 'string') {
            parts.push(detail.summary);
          }
        }
      } else if (
        details &&
        typeof details === 'object' &&
        'type' in details &&
        details.type === 'reasoning' &&
        'summary' in details &&
        Array.isArray(details.summary)
      ) {
        for (const entry of details.summary) {
          if (entry?.type === 'summary_text' && typeof entry.text === 'string')
            parts.push(entry.text);
        }
      }
    } catch {
      // 大多数兼容端点只给字段名或不透明签名，保持无摘要即可。
    }
  }
  const text = parts.join('\n\n').trim();
  return text || undefined;
}
