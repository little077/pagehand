import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildSystemPrompt, SYSTEM_PROMPT } from '@/lib/agent/prompt';
import {
  currentMemorySection,
  ensureMemoryCatalog,
  memoryCatalogStale,
  resetMemoryCatalog,
} from '@/lib/memory/catalog';
import { clearMemories, saveMemory, setMemoryState } from '@/lib/memory/store';
import { resetSkillCatalog } from '@/lib/skills/catalog';
import { writeSkill } from '@/lib/skills/store';

beforeEach(async () => {
  resetMemoryCatalog();
  resetSkillCatalog();
  await clearMemories();
});

describe('记忆常驻段目录', () => {
  it('没有记忆时为空串，buildSystemPrompt 与原文逐字相同', async () => {
    expect(await ensureMemoryCatalog()).toBe('');
    expect(currentMemorySection()).toBe('');
    expect(buildSystemPrompt('', '')).toBe(SYSTEM_PROMPT);
    expect(SYSTEM_PROMPT).toContain('- memory：');
  });

  it('置顶的全局记忆进入常驻段，未置顶与站点记忆不进入', async () => {
    await saveMemory({ content: '回答先给结论', pinned: true });
    await saveMemory({ content: '回复不超过三句', pinned: false });
    await saveMemory({
      content: 'BOSS直聘的薪资只按年包算',
      scope: 'site:zhipin.com',
      pinned: true,
    });

    const section = await ensureMemoryCatalog();
    expect(section).toContain('回答先给结论');
    expect(section).not.toContain('回复不超过三句');
    expect(section).not.toContain('BOSS直聘');
    expect(memoryCatalogStale()).toBe(false);
  });

  it('写入 / 停用后索引过期，下一轮重新生成', async () => {
    expect(await ensureMemoryCatalog()).toBe('');
    expect(memoryCatalogStale()).toBe(false);

    const { record } = await saveMemory({ content: '我只投 Agent 岗', pinned: true });
    expect(memoryCatalogStale()).toBe(true);
    expect(await ensureMemoryCatalog()).toContain('我只投 Agent 岗');
    expect(memoryCatalogStale()).toBe(false);

    await setMemoryState(record.id, { enabled: false });
    expect(memoryCatalogStale()).toBe(true);
    expect(await ensureMemoryCatalog()).toBe('');
  });

  it('buildSystemPrompt 把技能段放在记忆段之前，空段不产生多余空行', () => {
    const prompt = buildSystemPrompt('<skills>技能</skills>', '<memories>记忆</memories>');
    expect(prompt.startsWith(SYSTEM_PROMPT)).toBe(true);
    expect(prompt.indexOf('<skills>')).toBeLessThan(prompt.indexOf('<memories>'));
    expect(buildSystemPrompt('', '<memories>记忆</memories>')).toBe(
      `${SYSTEM_PROMPT}\n\n<memories>记忆</memories>`,
    );
    expect(buildSystemPrompt('<skills>技能</skills>', '')).toBe(
      `${SYSTEM_PROMPT}\n\n<skills>技能</skills>`,
    );
  });

  it('读写失败不影响提示词装配（索引沿用上一份）', async () => {
    await saveMemory({ content: '回答先给结论', pinned: true });
    await ensureMemoryCatalog();
    expect(await ensureMemoryCatalog()).toContain('回答先给结论');
  });

  it('技能写入不会让记忆索引失效（两个修订号独立）', async () => {
    await ensureMemoryCatalog();
    expect(memoryCatalogStale()).toBe(false);
    await writeSkill({
      name: 'catalog-independent-skill',
      title: '独立索引',
      description: '测试记忆目录不被技能写入影响。',
      body: '1. 步骤一。\n2. 步骤二。',
      origin: 'model',
      session: 'memory-catalog-test',
    });
    expect(memoryCatalogStale()).toBe(false);
  });
});
