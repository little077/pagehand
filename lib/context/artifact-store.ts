import {
  type ArtifactKind,
  artifactUri,
  getArtifact,
  listArtifactsBySession,
  putArtifact,
  readArtifactRange,
  removeArtifactsBySession,
  type StoredArtifact,
  searchArtifact,
} from '@/lib/sessions/artifacts';

export interface ArtifactStore {
  put(input: {
    sessionId: string;
    kind: ArtifactKind;
    tool?: string;
    text: string;
    meta?: Record<string, unknown>;
  }): Promise<StoredArtifact>;
  get(id: string): Promise<StoredArtifact | null>;
  readRange(
    id: string,
    offset: number,
    limit: number,
  ): Promise<{ text: string; offset: number; hasMore: boolean } | null>;
  search(id: string, query: string, limit?: number): Promise<string[] | null>;
  listBySession(sessionId: string): Promise<StoredArtifact[]>;
  removeBySession(sessionId: string): Promise<void>;
  uri(sessionId: string, tool: string, id: string): string;
}

/**
 * 现在是 IndexedDB；以后接虚拟文件系统时只换这个对象，
 * 提示词里的 artifact:// 句柄和 read_artifact 参数都不用改。
 */
export const artifactStore: ArtifactStore = {
  put: (input) => putArtifact(input),
  get: (id) => getArtifact(id),
  readRange: async (id, offset, limit) => {
    const result = await readArtifactRange(id, offset, limit);
    return result ? { text: result.text, offset: result.offset, hasMore: result.hasMore } : null;
  },
  search: async (id, query, limit) => {
    const result = await searchArtifact(id, query, limit);
    return result ? result.matches : null;
  },
  listBySession: (sessionId) => listArtifactsBySession(sessionId),
  removeBySession: (sessionId) => removeArtifactsBySession(sessionId),
  uri: (sessionId, tool, id) => artifactUri(sessionId, tool, id),
};
