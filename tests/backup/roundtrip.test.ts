import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { readBackupManifest, unpackBackupArchive } from '@/lib/backup/archive';
import { createBackupArchive } from '@/lib/backup/collect';
import { restoreBackupArchive } from '@/lib/backup/restore';
import type { BackupOptions } from '@/lib/backup/types';
import {
  DEFAULT_SEARCH_SETTINGS,
  loadSearchSettings,
  saveSearchSettings,
} from '@/lib/config/search';
import { loadConfig, saveConfig } from '@/lib/config/storage';
import { DEFAULT_UI_SETTINGS, loadUiSettings, saveUiSettings } from '@/lib/config/ui-settings';
import { listMemories, saveMemory } from '@/lib/memory/store';
import { readProfile, writeProfile } from '@/lib/profile/store';
import { listArtifactsBySession, putArtifact } from '@/lib/sessions/artifacts';
import type { SessionRecord } from '@/lib/sessions/record';
import {
  clearAllSessions,
  idbDone,
  openSessionDb,
  readSession,
  writeSession,
} from '@/lib/sessions/store';
import { listSkills, writeSkill } from '@/lib/skills/store';
import { putBinaryFile, putTextFile, readTextFile } from '@/lib/vfs/store';

const IMAGE = 'aGVsbG8=';

function sessionRecord(id: string, updatedAt: number, withImage = true): SessionRecord {
  return {
    id,
    createdAt: 100,
    updatedAt,
    title: { custom: null, ai: null, fromPrompt: '备份测试' },
    model: { presetId: 'deepseek', baseUrl: 'https://api.example.com/v1', modelId: 'm1' },
    items: [
      {
        kind: 'user',
        id: 'u-1',
        text: '看这张图',
        ...(withImage
          ? {
              attachments: [
                {
                  id: 'a-1',
                  data: IMAGE,
                  mimeType: 'image/png',
                  width: 2,
                  height: 2,
                  size: 5,
                },
              ],
            }
          : {}),
      },
      { kind: 'assistant', id: 'a-1', text: '收到了', status: 'done' },
    ],
    messages: [
      {
        role: 'user',
        content: withImage
          ? [{ type: 'image', data: IMAGE, mimeType: 'image/png' }]
          : [{ type: 'text', text: '看这张图' }],
      },
    ],
    debugTrace: {
      version: 1,
      runs: [],
    },
  };
}

async function putFlow(sessionId: string, id: string, updatedAt: number): Promise<void> {
  const db = await openSessionDb();
  const tx = db.transaction('flows', 'readwrite');
  tx.objectStore('flows').put({
    id,
    flowId: 'delivery',
    flowTitle: '交付流程',
    title: '流程标题',
    sessionId,
    status: 'done',
    currentStage: 0,
    stages: [],
    events: [],
    createdAt: 1,
    updatedAt,
  });
  await idbDone(tx);
}

async function counts(table: string): Promise<number> {
  const db = await openSessionDb();
  const tx = db.transaction(table, 'readonly');
  return new Promise((resolve, reject) => {
    const request = tx.objectStore(table).count();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function seedAll(): Promise<void> {
  await saveConfig({
    presetId: 'deepseek',
    baseUrl: 'https://api.example.com/v1',
    modelId: 'm1',
    apiKey: 'sk-secret',
    supportsImages: true,
  });
  await saveUiSettings({ ...DEFAULT_UI_SETTINGS, theme: 'dark', maxIterations: 88 });
  await saveSearchSettings({ ...DEFAULT_SEARCH_SETTINGS, closeTab: true });

  await writeSession(sessionRecord('session-1', 200));
  await putArtifact({
    sessionId: 'session-1',
    kind: 'tool_result',
    tool: 'read_page',
    text: '外置的长原文',
  });
  await putFlow('session-1', 'flow-1', 200);
  await putTextFile({ sessionId: 'session-1', path: 'files/notes.md', text: '# 交付物' });
  await putBinaryFile({
    sessionId: 'session-1',
    path: 'files/pic.png',
    data: IMAGE,
    mime: 'image/png',
  });
  await putTextFile({ sessionId: 'session-1', path: 'cache/page.txt', text: '抓取原文' });

  await writeSkill({
    name: 'demo',
    title: '演示技能',
    description: '描述',
    body: '按步骤执行。',
    origin: 'user',
    session: 'session-1',
  });
  await writeProfile('me', '# 我的资料');

  await saveMemory({ content: '用户偏好中文', kind: 'preference', scope: 'global' });
  await saveMemory({ content: '某个站点要用旧版页面', kind: 'site', scope: 'site:example.com' });
}

const FULL_OPTIONS: BackupOptions = {
  name: '全量测试',
  categories: ['sessions', 'library', 'memories', 'settings', 'credentials'],
  includeFiles: true,
  includeCache: false,
};

beforeEach(async () => {
  fakeBrowser.reset();
  await clearAllSessions();
});

describe('备份创建', () => {
  it('按分类计数，密钥不进入 config.json 而是单独在 credentials.json', async () => {
    await seedAll();
    const { bytes, manifest } = await createBackupArchive({
      ...FULL_OPTIONS,
      password: 'pw-123',
    });

    expect(manifest.encrypted).toBe(true);
    expect(readBackupManifest(bytes).categories.sessions).toMatchObject({
      included: true,
      count: 1,
      files: true,
      cache: false,
    });
    expect(manifest.categories.library.count).toBe(2);
    expect(manifest.categories.memories.count).toBe(2);
    expect(manifest.categories.settings.count).toBe(3);
    expect(manifest.categories.credentials.count).toBe(1);

    const bundle = await unpackBackupArchive(bytes, 'pw-123');
    const configText = new TextDecoder().decode(bundle.files['config.json']);
    expect(configText).not.toContain('sk-secret');
    expect(JSON.parse(configText)).toMatchObject({ provider: { modelId: 'm1' } });
    expect(JSON.parse(new TextDecoder().decode(bundle.files['credentials.json']))).toEqual({
      apiKey: 'sk-secret',
    });

    const sessionText = new TextDecoder().decode(bundle.files['sessions/session-1.json']);
    expect(sessionText).not.toContain('debugTrace');
    expect(bundle.files['blobs/']).toBeUndefined();
    expect(Object.keys(bundle.files).some((key) => key.startsWith('attachments/'))).toBe(true);
    expect(Object.keys(bundle.files).some((key) => key.startsWith('blobs/'))).toBe(true);
  });

  it('自定义请求头不进入 config.json，只随密钥备份并在替换恢复时读回', async () => {
    await saveConfig({
      presetId: 'custom',
      baseUrl: 'https://example.com/v1',
      modelId: 'm1',
      apiKey: 'sk-secret',
      headers: [{ name: 'x-api-token', value: 'header-secret' }],
    });
    const { bytes } = await createBackupArchive({
      ...FULL_OPTIONS,
      categories: ['settings', 'credentials'],
    });
    const bundle = await unpackBackupArchive(bytes);
    const configText = new TextDecoder().decode(bundle.files['config.json']);
    const credentialsText = new TextDecoder().decode(bundle.files['credentials.json']);
    expect(configText).not.toContain('header-secret');
    expect(configText).not.toContain('x-api-token');
    expect(JSON.parse(credentialsText)).toEqual({
      apiKey: 'sk-secret',
      headers: [{ name: 'x-api-token', value: 'header-secret' }],
    });

    await saveConfig({
      presetId: 'custom',
      baseUrl: 'https://other.example.com/v1',
      modelId: 'other',
      apiKey: 'sk-local',
    });
    await restoreBackupArchive(bytes, {
      strategy: 'replace',
      categories: ['settings', 'credentials'],
    });
    expect((await loadConfig())?.headers).toEqual([
      { name: 'x-api-token', value: 'header-secret' },
    ]);
  });

  it('不包含 cache，除非显式勾选', async () => {
    await seedAll();
    const withoutCache = await createBackupArchive(FULL_OPTIONS);
    const bundle = await unpackBackupArchive(withoutCache.bytes);
    const payload = JSON.parse(
      new TextDecoder().decode(bundle.files['sessions/session-1.json']),
    ) as { vfsEntries: { path: string }[] };
    expect(payload.vfsEntries.map((entry) => entry.path)).toEqual([
      'files/notes.md',
      'files/pic.png',
    ]);

    const withCache = await createBackupArchive({ ...FULL_OPTIONS, includeCache: true });
    const cacheBundle = await unpackBackupArchive(withCache.bytes);
    const cachePayload = JSON.parse(
      new TextDecoder().decode(cacheBundle.files['sessions/session-1.json']),
    ) as { vfsEntries: { path: string }[] };
    expect(cachePayload.vfsEntries.map((entry) => entry.path)).toContain('cache/page.txt');
  });
});

describe('恢复', () => {
  it('合并恢复：只增不减，保留本地额外内容，本地已有密钥和设置不被覆盖', async () => {
    await seedAll();
    const { bytes } = await createBackupArchive({ ...FULL_OPTIONS, password: 'pw-123' });

    await clearAllSessions();
    await saveConfig({
      presetId: 'deepseek',
      baseUrl: 'https://api.example.com/v1',
      modelId: 'local-m',
      apiKey: 'sk-local',
    });
    await saveUiSettings({ ...DEFAULT_UI_SETTINGS, theme: 'light' });
    await saveSearchSettings({ ...DEFAULT_SEARCH_SETTINGS, closeTab: false });
    await writeSession(sessionRecord('session-local', 500, false));
    await saveMemory({ content: '本地新增记忆', kind: 'fact', scope: 'global' });

    const result = await restoreBackupArchive(bytes, {
      strategy: 'merge',
      categories: FULL_OPTIONS.categories,
      password: 'pw-123',
    });

    expect(result.sessions).toEqual({ written: 1, skipped: 0 });
    expect(await readSession('session-local')).not.toBeNull();
    const restored = await readSession('session-1');
    expect(
      restored?.items[0]?.kind === 'user' ? restored.items[0].attachments?.[0]?.data : null,
    ).toBe(IMAGE);
    expect((await readFile('session-1', 'files/notes.md'))?.text).toBe('# 交付物');
    expect(await readTextFile('session-1', 'cache/page.txt')).toBeNull();
    expect((await listArtifactsBySession('session-1')).length).toBe(1);
    expect(await counts('flows')).toBe(1);

    expect((await listMemories()).map((item) => item.content)).toEqual(
      expect.arrayContaining(['用户偏好中文', '某个站点要用旧版页面', '本地新增记忆']),
    );
    expect((await listSkills()).map((skill) => skill.name)).toContain('demo');
    expect((await readProfile('me'))?.content).toBe('# 我的资料');

    // 合并时本地已有设置/密钥保持本地值
    expect((await loadConfig())?.modelId).toBe('local-m');
    expect((await loadConfig())?.apiKey).toBe('sk-local');
    expect((await loadUiSettings()).theme).toBe('light');
    expect((await loadSearchSettings()).closeTab).toBe(false);

    // 同 id 的本地会话更新时不覆盖
    await writeSession(sessionRecord('session-1', 900, false));
    const again = await restoreBackupArchive(bytes, {
      strategy: 'merge',
      categories: ['sessions'],
      password: 'pw-123',
    });
    expect(again.sessions).toEqual({ written: 0, skipped: 1 });
    expect((await readSession('session-1'))?.updatedAt).toBe(900);
  });

  it('替换恢复：清空所选分类再写回，能读回会话、附件、文件、技能、记忆和密钥', async () => {
    await seedAll();
    const { bytes } = await createBackupArchive({ ...FULL_OPTIONS, password: 'pw-123' });

    // 本地写入与备份不同的内容，替换后应全部回到备份状态
    await clearAllSessions();
    await saveConfig({
      presetId: 'deepseek',
      baseUrl: 'https://api.example.com/v1',
      modelId: 'local-m',
      apiKey: 'sk-local',
    });
    await saveUiSettings({ ...DEFAULT_UI_SETTINGS, theme: 'light' });
    await writeSession(sessionRecord('session-local', 500, false));
    await writeSkill({
      name: 'only-local',
      title: '本地技能',
      description: '只在本地',
      body: '内容',
      origin: 'user',
      session: 'session-1',
    });
    await saveMemory({ content: '本地新增记忆', kind: 'fact', scope: 'global' });

    const result = await restoreBackupArchive(bytes, {
      strategy: 'replace',
      categories: FULL_OPTIONS.categories,
      password: 'pw-123',
    });

    expect(result.sessions).toEqual({ written: 1, skipped: 0 });
    expect(result.library).toEqual({ written: 2, skipped: 0 });
    expect(result.memories).toEqual({ written: 2, skipped: 0 });
    expect(result.settings).toEqual({ written: 3, skipped: 0 });
    expect(result.credentials).toEqual({ written: 1, skipped: 0 });

    expect(await readSession('session-local')).toBeNull();
    const restored = await readSession('session-1');
    expect(restored?.title.fromPrompt).toBe('备份测试');
    const user = restored?.items[0];
    expect(user?.kind === 'user' ? user.attachments?.[0]?.data : null).toBe(IMAGE);
    expect((await readTextFile('session-1', 'files/notes.md'))?.text).toBe('# 交付物');
    const binary = await readTextFile('session-1', 'files/pic.png').catch(() => 'binary');
    expect(binary).toBe('binary');
    expect(await readTextFile('session-1', 'cache/page.txt')).toBeNull();
    expect(await counts('flows')).toBe(1);
    expect((await listSkills()).map((skill) => skill.name)).toEqual(['demo']);
    expect((await readProfile('me'))?.content).toBe('# 我的资料');
    expect((await listMemories()).map((item) => item.content).sort()).toEqual(
      ['某个站点要用旧版页面', '用户偏好中文'].sort(),
    );
    const config = await loadConfig();
    expect(config).toMatchObject({
      modelId: 'm1',
      apiKey: 'sk-secret',
      supportsImages: true,
    });
    expect((await loadUiSettings()).theme).toBe('dark');
    expect((await loadUiSettings()).maxIterations).toBe(88);
    expect((await loadSearchSettings()).closeTab).toBe(true);
  });

  it('口令错误时不改本地数据', async () => {
    await seedAll();
    const { bytes } = await createBackupArchive({ ...FULL_OPTIONS, password: 'right-pw' });
    await clearAllSessions();
    await writeSession(sessionRecord('keep-me', 1, false));
    await saveUiSettings({ ...DEFAULT_UI_SETTINGS, theme: 'light' });

    await expect(
      restoreBackupArchive(bytes, {
        strategy: 'replace',
        categories: FULL_OPTIONS.categories,
        password: 'wrong-pw',
      }),
    ).rejects.toMatchObject({ code: 'wrongPassword' });

    expect(await readSession('keep-me')).not.toBeNull();
    expect((await loadUiSettings()).theme).toBe('light');
  });
});

async function readFile(sessionId: string, path: string) {
  return readTextFile(sessionId, path);
}
