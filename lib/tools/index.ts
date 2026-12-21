import type { AgentTool } from '@earendil-works/pi-agent-core';
import { askFileTool } from './ask-file';
import { askUserTool } from './ask-user';
import { chromeApiTool } from './chrome-api';
import { collectTool } from './collect';
import { createDirTool } from './create-dir';
import { deleteFileTool } from './delete-file';
import { editFileTool } from './edit-file';
import { executeJsTool } from './execute-js';
import { fetchUrlTool } from './fetch-url';
import { flowTool } from './flow';
import { inspectTool } from './inspect';
import { interactTool } from './interact';
import { jobReportTool } from './job-report';
import { listFilesTool } from './list-files';
import { listTabsTool } from './list-tabs';
import { memoryTool } from './memory';
import { moveFileTool } from './move-file';
import { pdfTool } from './pdf';
import { profileTool } from './profile';
import { readArtifactTool } from './read-artifact';
import { readFileTool } from './read-file';
import { readPageTool } from './read-page';
import { readSelectionTool } from './read-selection';
import { readTabTool } from './read-tab';
import { screenshotTool } from './screenshot';
import { searchFilesTool } from './search-files';
import { skillTool } from './skill';
import { tabTool } from './tab';
import { todoTool } from './todo';
import { webSearchTool } from './web-search';
import { withResultBudget } from './with-result-budget';
import { writeFileTool } from './write-file';

export const PAGEHAND_TOOLS: AgentTool[] = [
  readPageTool,
  listTabsTool,
  readTabTool,
  readSelectionTool,
  inspectTool,
  collectTool,
  screenshotTool,
  interactTool,
  tabTool,
  chromeApiTool,
  pdfTool,
  webSearchTool,
  fetchUrlTool,
  readFileTool,
  listFilesTool,
  searchFilesTool,
  createDirTool,
  writeFileTool,
  jobReportTool,
  editFileTool,
  moveFileTool,
  deleteFileTool,
  todoTool,
  skillTool,
  memoryTool,
  flowTool,
  profileTool,
  executeJsTool,
  askUserTool,
  askFileTool,
  readArtifactTool,
];

export const ALLOWED_TOOL_NAMES = new Set(PAGEHAND_TOOLS.map((tool) => tool.name));

/**
 * 只读判定沿用工具自己的 `replay` 声明：AGENTS 规定只有只读工具才能标 `safe`。
 * 重复调用护栏据此决定“完全相同的结果能不能省略正文”。
 */
const READ_ONLY_TOOL_NAMES = new Set(
  PAGEHAND_TOOLS.filter((tool) => tool.replay === 'safe').map((tool) => tool.name),
);

export function isReadOnlyTool(name: string): boolean {
  return READ_ONLY_TOOL_NAMES.has(name);
}

/** 纯文本模型看不到截图工具，避免它先选错再收到能力错误；记忆关闭时把 memory 也从工具表移除。 */
export function availableTools(
  supportsImages: boolean,
  options: { memoryEnabled?: boolean } = {},
): AgentTool[] {
  const memoryEnabled = options.memoryEnabled !== false;
  let tools = supportsImages
    ? PAGEHAND_TOOLS
    : PAGEHAND_TOOLS.filter((tool) => tool.name !== 'screenshot');
  if (!memoryEnabled) tools = tools.filter((tool) => tool.name !== 'memory');
  return tools.map((tool) => withResultBudget(tool));
}
