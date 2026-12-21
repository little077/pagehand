import { artifactStore } from '@/lib/context/artifact-store';
import type { CollectSuccess } from '@/lib/page/collect';
import { MAX_ARTIFACT_CHARS } from '@/lib/sessions/artifacts';

export interface CollectBatch extends CollectSuccess {
  snapshotId?: string;
  offset?: number;
  snapshotFailed?: boolean;
}

export async function saveCollectSnapshot(
  sessionId: string,
  result: CollectSuccess,
): Promise<CollectBatch> {
  const { remainingItems, ...first } = result;
  if (first.unique <= first.returned) return first;
  // 缺一行也不生成续读位置，避免把不完整的快照当作原列表。
  if (!remainingItems || first.returned + remainingItems.length !== first.unique) {
    return { ...first, snapshotFailed: true };
  }
  const { title, url, selector, count, unique, scroll, scan_truncated } = first;
  const text = JSON.stringify({
    title,
    url,
    selector,
    count,
    unique,
    scroll,
    scan_truncated,
    viewportOnly: first.viewportOnly,
    items: [...first.items, ...remainingItems],
  });
  if (text.length > MAX_ARTIFACT_CHARS) return { ...first, snapshotFailed: true };
  try {
    const artifact = await artifactStore.put({
      sessionId,
      kind: 'tool_result',
      tool: 'collect',
      text,
      meta: { format: 'collect-v1' },
    });
    return { ...first, snapshotId: artifact.id, offset: 0 };
  } catch {
    // 磁盘已满时首批仍可用，格式化层会明确告知模型不能续读。
    return { ...first, snapshotFailed: true };
  }
}

export async function readCollectSnapshot(
  sessionId: string,
  id: string,
  offset: number,
  limit: number,
): Promise<CollectBatch | null> {
  const artifact = await artifactStore.get(id);
  if (
    !artifact ||
    artifact.sessionId !== sessionId ||
    artifact.tool !== 'collect' ||
    artifact.meta?.format !== 'collect-v1'
  )
    return null;
  const saved = JSON.parse(artifact.text);
  if (!Array.isArray(saved?.items) || saved.items.length !== saved.unique) return null;
  const items = saved.items.slice(offset, offset + limit);
  return {
    ...saved,
    ok: true,
    snapshotId: id,
    offset,
    items,
    returned: items.length,
    duration_ms: 0,
    truncated: offset + items.length < saved.unique || saved.scan_truncated,
  };
}
