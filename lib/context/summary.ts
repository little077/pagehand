import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, Model } from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';
import { estimateTextTokens } from './tokens';
import type { ContextBlock, WorkingMemory } from './types';

const streams = openAICompletionsApi();
const MAX_BLOCK_CHARS = 1_200;

function textOfMessage(message: AgentMessage): string {
  if (typeof message.content === 'string') return message.content;
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

export function blockTextForSummary(block: ContextBlock): string {
  const parts: string[] = [];
  for (const message of block.messages) {
    const text = textOfMessage(message);
    if (!text) continue;
    if (message.role === 'toolResult') {
      parts.push(
        `[${block.id}] 工具 ${message.toolName}${message.isError ? '（失败）' : ''}\n${text}`,
      );
    } else if (message.role === 'assistant') {
      parts.push(`[${block.id}] 助手\n${text}`);
    } else if (message.role === 'system') {
      parts.push(`[${block.id}] 系统补充\n${text}`);
    } else {
      parts.push(`[${block.id}] 用户\n${text}`);
    }
  }
  return parts.join('\n\n').slice(0, MAX_BLOCK_CHARS);
}

function selectBlocks(blocks: ContextBlock[], maxInputTokens: number): ContextBlock[] {
  const selected: ContextBlock[] = [];
  let tokens = 0;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (!block) continue;
    const blockTokens = estimateTextTokens(blockTextForSummary(block));
    if (selected.length > 0 && tokens + blockTokens > maxInputTokens) break;
    selected.push(block);
    tokens += blockTokens;
  }
  selected.reverse();

  const first = blocks[0];
  if (first && !selected.includes(first)) {
    const firstTokens = estimateTextTokens(blockTextForSummary(first));
    if (tokens + firstTokens <= maxInputTokens) selected.unshift(first);
  }
  return selected;
}

function buildPrompt(
  blocks: ContextBlock[],
  previous: WorkingMemory | null,
  maxInputTokens: number,
): string {
  const selected = selectBlocks(blocks, maxInputTokens);
  const chunks = selected.map((block) => blockTextForSummary(block));
  return [
    '把下面的网页 Agent 对话压缩成“可继续干活”的工作记忆。',
    '只写对话中明确出现的事实；不确定写 unknown，不要推测。',
    '保留精确值：数字、URL、CSS 选择器、错误码、页面标题。',
    '用户约束逐字抄，不要改写。',
    '每条 fact 必须带来源块 id（如 b3）；没有来源就不要写。',
    '不要写寒暄、复述、推理过程；不要评价任务难不难。',
    '输出严格 JSON，不要 Markdown 代码围栏。',
    '',
    'JSON 字段：',
    '{"goal":"","constraints":[],"page":{"url":"","title":""},"facts":[{"text":"","evidence":"b1"}],"completed":[{"action":"","result":"","verified":false}],"pending":[],"errors":[{"what":"","avoid":""}],"sideEffects":[{"action":"","target":"","verified":false}],"nextStep":"","doNotRepeat":[],"openQuestions":[],"episode":"","refs":[]}',
    '',
    previous
      ? `上一版工作记忆：\n${JSON.stringify(previous).slice(0, 4_000)}`
      : '上一版工作记忆：无',
    '',
    '要压缩的对话块：',
    ...chunks,
  ].join('\n');
}

function assistantText(message: AssistantMessage): string {
  return message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');
}

export interface SummaryResult {
  text: string;
  usage: AssistantMessage['usage'];
}

/** 单独调用一次模型做 L0 摘要；不经过 Agent 循环，不产生 tool 事件。 */
export async function summarizeWithModel(input: {
  model: Model<'openai-completions'>;
  apiKey: string;
  blocks: ContextBlock[];
  previous: WorkingMemory | null;
  maxInputTokens: number;
  signal?: AbortSignal;
}): Promise<SummaryResult> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (input.signal?.aborted) controller.abort();
  input.signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), 20_000);
  const prompt = buildPrompt(input.blocks, input.previous, input.maxInputTokens);
  const context = normalizeContext({
    messages: [
      {
        role: 'system',
        content:
          '你是上下文压缩器。你的输出会被另一个 Agent 当作继续工作的交接单，必须短、准、可执行。',
        timestamp: Date.now(),
      },
      { role: 'user', content: prompt, timestamp: Date.now() },
    ],
  });
  try {
    const stream = streams.streamSimple(input.model, context, {
      apiKey: input.apiKey,
      signal: controller.signal,
      temperature: 0,
      maxTokens: 1_400,
    });
    const message = await stream.result();
    if (message.stopReason === 'error' || message.stopReason === 'aborted') {
      throw new Error(message.errorMessage ?? '摘要模型调用失败');
    }
    const text = assistantText(message).trim();
    if (!text) throw new Error('摘要模型返回空内容');
    return { text, usage: message.usage };
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onAbort);
  }
}
