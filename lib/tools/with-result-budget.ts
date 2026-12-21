import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { artifactStore } from '@/lib/context/artifact-store';
import { currentContextRatio, currentReadScope } from './runtime';

const DEFAULT_THRESHOLD = 6_000;
const READ_THRESHOLD = 12_000;
const READ_RELAXED_THRESHOLD = 24_000;

interface Threshold {
  chars: number;
  lines?: number;
}

function thresholdFor(tool: string): Threshold {
  switch (tool) {
    case 'read_page':
    case 'read_tab':
      return {
        chars: currentContextRatio() < 0.4 ? READ_RELAXED_THRESHOLD : READ_THRESHOLD,
      };
    case 'pdf':
      return { chars: READ_THRESHOLD };
    case 'collect':
      return { chars: 10_000, lines: 30 };
    case 'inspect':
      return { chars: 12_000, lines: 60 };
    default:
      return { chars: DEFAULT_THRESHOLD };
  }
}

function textOf(result: AgentToolResult<unknown>): string {
  return result.content
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
}

function previewLines(tool: string, text: string): string {
  const lines = text.split(/\r?\n/);
  if (tool === 'collect' || tool === 'inspect') {
    return lines.slice(0, 14).join('\n');
  }
  if (text.length <= 2_500) return text;
  return `${text.slice(0, 2_000)}\n…（中间省略）…\n${text.slice(-500)}`;
}

function digest(input: {
  tool: string;
  sessionId: string;
  artifactId: string;
  chars: number;
  text: string;
}): string {
  const uri = artifactStore.uri(input.sessionId, input.tool, input.artifactId);
  return [
    '【工具结果已外置】',
    `工具：${input.tool}`,
    `原始长度：${input.chars} 字`,
    `原文句柄：${uri}`,
    `需要更多：调用 read_artifact({ id: "${input.artifactId}", mode: "range", offset: 0, limit: 4000 })`,
    ...(input.tool === 'collect'
      ? [
          '预览可能省略本批部分行。需要逐条处理时，先用上面的 read_artifact 读完本批，再用 collect 读下一批。',
        ]
      : []),
    '【预览】',
    previewLines(input.tool, input.text),
    '【预览结束】',
  ].join('\n');
}

async function offload(
  tool: string,
  result: AgentToolResult<unknown>,
): Promise<AgentToolResult<unknown>> {
  if (result.isError || tool === 'read_artifact' || tool === 'screenshot') return result;
  const sessionId = currentReadScope();
  if (!sessionId || sessionId === 'global') return result;

  const text = textOf(result);
  const threshold: Threshold =
    tool === 'interact' && (result.details as { jobsRead?: number } | null)?.jobsRead
      ? { chars: 18000 }
      : thresholdFor(tool);
  const tooManyLines =
    threshold.lines !== undefined && text.split(/\r?\n/).length > threshold.lines;
  if (text.length < threshold.chars && !tooManyLines) return result;

  try {
    const artifact = await artifactStore.put({
      sessionId,
      kind: 'tool_result',
      tool,
      text,
      meta: { tool },
    });
    const content = [
      {
        type: 'text' as const,
        text: digest({
          tool,
          sessionId,
          artifactId: artifact.id,
          chars: text.length,
          text,
        }),
      },
      ...result.content.filter((block) => block.type !== 'text'),
    ];
    const details =
      result.details && typeof result.details === 'object' && !Array.isArray(result.details)
        ? {
            ...(result.details as Record<string, unknown>),
            artifact: {
              id: artifact.id,
              uri: artifactStore.uri(sessionId, tool, artifact.id),
              chars: artifact.chars,
              tokens: artifact.tokens,
            },
          }
        : {
            artifact: {
              id: artifact.id,
              uri: artifactStore.uri(sessionId, tool, artifact.id),
              chars: artifact.chars,
              tokens: artifact.tokens,
            },
          };
    return {
      ...result,
      content,
      details,
    };
  } catch {
    // 外置失败不能让工具本身失败：退回原文，下一轮压缩再处理。
    return result;
  }
}

/** 在工具返回时统一做确定性外置；不改每个工具自己的格式化逻辑。 */
export function withResultBudget<T extends AgentTool>(tool: T): T {
  const execute = tool.execute.bind(tool);
  return {
    ...tool,
    execute: async (...args: Parameters<typeof execute>) => {
      const result = await execute(...args);
      return offload(tool.name, result);
    },
  } as T;
}
