import { estimateTextTokens } from '@/lib/context/tokens';
import { idbDone, idbRequest, openSessionDb } from './store';

const ARTIFACT_STORE = 'artifacts';
export const MAX_ARTIFACT_CHARS = 2_000_000;

export type ArtifactKind = 'tool_result' | 'user_attachment' | 'page' | 'pdf' | 'model_output';

export interface StoredArtifact {
  /** sha-256(text) 前 16 位；同一段原文只存一份。 */
  id: string;
  sessionId: string;
  kind: ArtifactKind;
  tool?: string;
  text: string;
  chars: number;
  tokens: number;
  createdAt: number;
  meta?: Record<string, unknown>;
}

export interface PutArtifactInput {
  sessionId: string;
  kind: ArtifactKind;
  tool?: string;
  text: string;
  meta?: Record<string, unknown>;
}

function fallbackHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').repeat(2);
}

async function hashText(text: string): Promise<string> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)]
      .slice(0, 8)
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return fallbackHash(text);
  }
}

export async function getArtifact(id: string): Promise<StoredArtifact | null> {
  if (!id) return null;
  const db = await openSessionDb();
  const value = await idbRequest<unknown>(
    db.transaction(ARTIFACT_STORE, 'readonly').objectStore(ARTIFACT_STORE).get(id),
  );
  if (!value || typeof value !== 'object') return null;
  const artifact = value as StoredArtifact;
  return typeof artifact.text === 'string' && typeof artifact.id === 'string' ? artifact : null;
}

export async function putArtifact(input: PutArtifactInput): Promise<StoredArtifact> {
  const text =
    input.text.length > MAX_ARTIFACT_CHARS ? input.text.slice(0, MAX_ARTIFACT_CHARS) : input.text;
  const id = await hashText(`${input.sessionId}:${input.kind}:${input.tool ?? ''}:${text}`);
  const existing = await getArtifact(id);
  if (existing) return existing;

  const artifact: StoredArtifact = {
    id,
    sessionId: input.sessionId,
    kind: input.kind,
    ...(input.tool ? { tool: input.tool } : {}),
    text,
    chars: text.length,
    tokens: estimateTextTokens(text),
    createdAt: Date.now(),
    ...(input.meta ? { meta: input.meta } : {}),
  };

  const db = await openSessionDb();
  const tx = db.transaction(ARTIFACT_STORE, 'readwrite');
  tx.objectStore(ARTIFACT_STORE).put(artifact);
  await idbDone(tx);
  return artifact;
}

export async function readArtifactRange(
  id: string,
  offset: number,
  limit: number,
): Promise<{ artifact: StoredArtifact; text: string; offset: number; hasMore: boolean } | null> {
  const artifact = await getArtifact(id);
  if (!artifact) return null;
  const start = Math.min(Math.max(0, Math.floor(offset)), artifact.text.length);
  const size = Math.min(Math.max(1, Math.floor(limit)), 4_000);
  const end = Math.min(artifact.text.length, start + size);
  return {
    artifact,
    text: artifact.text.slice(start, end),
    offset: start,
    hasMore: end < artifact.text.length,
  };
}

export async function searchArtifact(
  id: string,
  query: string,
  limit = 20,
): Promise<{ artifact: StoredArtifact; matches: string[] } | null> {
  const artifact = await getArtifact(id);
  if (!artifact) return null;
  const needle = query.trim();
  if (!needle) return { artifact, matches: [] };
  const max = Math.min(Math.max(1, Math.floor(limit)), 20);
  const matches: string[] = [];
  for (const line of artifact.text.split(/\r?\n/)) {
    if (!line.includes(needle)) continue;
    matches.push(line.slice(0, 400));
    if (matches.length >= max) break;
  }
  return { artifact, matches };
}

export async function listArtifactsBySession(sessionId: string): Promise<StoredArtifact[]> {
  if (!sessionId) return [];
  const db = await openSessionDb();
  const values = await idbRequest<unknown[]>(
    db
      .transaction(ARTIFACT_STORE, 'readonly')
      .objectStore(ARTIFACT_STORE)
      .index('sessionId')
      .getAll(sessionId),
  );
  return values.filter(
    (value): value is StoredArtifact =>
      value !== null &&
      typeof value === 'object' &&
      typeof (value as StoredArtifact).id === 'string' &&
      typeof (value as StoredArtifact).text === 'string',
  );
}

export async function removeArtifactsBySession(sessionId: string): Promise<void> {
  if (!sessionId) return;
  const db = await openSessionDb();
  const tx = db.transaction(ARTIFACT_STORE, 'readwrite');
  const store = tx.objectStore(ARTIFACT_STORE);
  const keys = store.index('sessionId').getAllKeys(sessionId);
  keys.onsuccess = () => {
    for (const key of keys.result) store.delete(key);
  };
  await idbDone(tx);
}

export function artifactUri(sessionId: string, tool: string, id: string): string {
  return `artifact://${sessionId}/${tool}/${id}`;
}
