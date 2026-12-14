import { renderMemoriesSection } from './retrieve';
import { listMemories, memoriesRevision } from './store';

let section = '';
/** 缓存对应的库修订号；-1 表示还没读过。 */
let cachedRevision = -1;

/**
 * 常驻记忆段缓存：按库修订号失效，每个 Service Worker 生命周期只读一次库；
 * 任何写入口写入后修订号自然变化，下一次进入这里就会重读。
 * 读失败不抛给调用方——记忆读不出来不应该让整轮对话起不来，沿用上一份。
 */
export async function ensureMemoryCatalog(): Promise<string> {
  const revision = memoriesRevision();
  if (revision === cachedRevision) return section;
  try {
    section = renderMemoriesSection(await listMemories());
  } catch (error) {
    console.error('[pagehand] failed to load memory catalog', error);
  }
  cachedRevision = revision;
  return section;
}

export function currentMemorySection(): string {
  return section;
}

/** 常驻段是否落后于库内容；会话据此决定要不要重建 Agent 换系统提示。 */
export function memoryCatalogStale(): boolean {
  return cachedRevision !== memoriesRevision();
}

export function resetMemoryCatalog(): void {
  section = '';
  cachedRevision = -1;
}
