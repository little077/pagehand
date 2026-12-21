import { describe, expect, it } from 'vitest';
import { applyLanguage, getResolvedLanguage, t } from '@/entrypoints/sidepanel/lib/i18n';
import en from '@/public/_locales/en/messages.json';
import zh from '@/public/_locales/zh_CN/messages.json';

type Catalog = Record<string, { message: string; placeholders?: Record<string, unknown> }>;

const zhEntries = zh as unknown as Catalog;
const enEntries = en as unknown as Catalog;

describe('界面目录', () => {
  it('中英文键集合与占位符声明完全一致', () => {
    expect(Object.keys(enEntries).sort()).toEqual(Object.keys(zhEntries).sort());
    for (const key of Object.keys(zhEntries)) {
      expect(Object.keys(enEntries[key]?.placeholders ?? {}).sort()).toEqual(
        Object.keys(zhEntries[key]?.placeholders ?? {}).sort(),
      );
    }
  });

  it('按当前语言替换命名占位符，切换语言后取值随之变化', () => {
    applyLanguage('zh-CN');
    expect(t('settingsFooterLocalFirst', ['0.2.0'])).toBe('v0.2.0 · 本地优先');
    expect(t('noticeGrantRevoked', ['https://a.example'])).toBe('已撤销 https://a.example 的授权');

    applyLanguage('en');
    expect(getResolvedLanguage()).toBe('en');
    expect(t('settingsFooterLocalFirst', ['0.2.0'])).toBe('v0.2.0 · local-first');
    expect(t('permRevoked', ['Bookmarks'])).toBe('Revoked permission "Bookmarks"');

    applyLanguage('zh-CN');
    expect(t('skillTemplatePrefix', ['招聘岗位采集'])).toBe('内置模板 · 招聘岗位采集');
  });
});
