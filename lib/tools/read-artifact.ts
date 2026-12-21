import type { AgentTool } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import { artifactStore } from '@/lib/context/artifact-store';
import { currentReadScope } from './runtime';

const parameters = Type.Object({
  id: Type.String({
    description: '外置结果的 id，来自工具结果里的“原文句柄”或 details.artifact.id。',
    maxLength: 80,
  }),
  mode: Type.Optional(
    Type.Union([Type.Literal('head'), Type.Literal('range'), Type.Literal('search')], {
      description: 'head 看开头，range 按位置读，search 按关键词找行；默认 head。',
    }),
  ),
  offset: Type.Optional(
    Type.Number({ description: 'range 模式的起始字符位置，从 0 开始。', minimum: 0 }),
  ),
  limit: Type.Optional(
    Type.Number({
      description: '本次最多返回多少字，默认 4000，范围 1～4000。',
      minimum: 1,
      maximum: 4_000,
    }),
  ),
  query: Type.Optional(
    Type.String({ description: 'search 模式要查找的文字，区分大小写。', maxLength: 200 }),
  ),
});

type ReadArtifactDetails =
  | {
      id: string;
      totalChars: number;
      offset: number;
      hasMore: boolean;
      mode: 'head' | 'range' | 'search';
      matches?: string[];
    }
  | { error: string; code: 'not_found' | 'invalid_query' };

export const readArtifactTool: AgentTool<typeof parameters, ReadArtifactDetails> = {
  name: 'read_artifact',
  label: '读取外置原文',
  description:
    '读取之前被外置的工具结果原文。工具结果里出现“原文句柄：artifact://...”或 details.artifact.id 时用它。' +
    '只做回读：head 看开头，range 按 offset/limit 取一段，search 按关键词找行。一次最多 4000 字，不要用它重复读取已经在上下文里的摘要。' +
    '只读当前会话在本机保存的原文，不访问网页。',
  parameters,
  replay: 'safe',
  async execute(_toolCallId, params) {
    const unavailable = {
      isError: true as const,
      content: [
        { type: 'text' as const, text: '当前会话找不到这段原文，请在原会话中读取或重新采集。' },
      ],
      details: { error: 'artifact not found', code: 'not_found' as const },
    };
    const sessionId = currentReadScope();
    const artifact = await artifactStore.get(params.id);
    if (
      !artifact ||
      sessionId === 'global' ||
      artifact.sessionId !== sessionId ||
      sessionId !== currentReadScope()
    ) {
      return unavailable;
    }

    const mode = params.mode ?? 'head';
    if (mode === 'search') {
      const query = params.query?.trim() ?? '';
      if (!query) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'search 模式需要 query。' }],
          details: { error: 'missing query', code: 'invalid_query' },
        };
      }
      const matches = await artifactStore.search(params.id, query, params.limit ?? 20);
      if (!matches || sessionId !== currentReadScope()) return unavailable;
      return {
        content: [
          {
            type: 'text',
            text:
              matches.length > 0
                ? [`在 ${artifact.chars} 字里找到 ${matches.length} 行：`, ...matches].join('\n')
                : `没有找到包含「${query}」的行。`,
          },
        ],
        details: {
          id: params.id,
          totalChars: artifact.chars,
          offset: 0,
          hasMore: false,
          mode,
          matches,
        },
      };
    }

    const offset = mode === 'head' ? 0 : Math.max(0, params.offset ?? 0);
    const limit = Math.min(Math.max(1, params.limit ?? 4_000), 4_000);
    const result = await artifactStore.readRange(params.id, offset, limit);
    if (!result || sessionId !== currentReadScope()) return unavailable;

    const header = `原文 ${artifact.chars} 字，当前从第 ${result.offset} 字开始${
      result.hasMore
        ? `，后面还有内容，续读用 mode="range", offset=${result.offset + result.text.length}`
        : '，已到结尾'
    }。`;
    return {
      content: [{ type: 'text', text: `${header}\n\n${result.text}` }],
      details: {
        id: params.id,
        totalChars: artifact.chars,
        offset: result.offset,
        hasMore: result.hasMore,
        mode,
      },
    };
  },
};
