import { describe, expect, it } from 'vitest';
import {
  appendSegment,
  cleanTranscript,
  joinPreview,
  needsSeparator,
} from '@/lib/speech/transcript';

describe('cleanTranscript', () => {
  it('去掉中文字之间的空格，但保留英文词间空格', () => {
    expect(cleanTranscript('今 天 天 气 不 错')).toBe('今天天气不错');
    expect(cleanTranscript('hello  world')).toBe('hello  world');
  });

  it('连续相邻间隙也能处理（重叠匹配需反复套用）', () => {
    expect(cleanTranscript('字 字 字 字')).toBe('字字字字');
  });

  it('裁剪首尾空白，全角标点与汉字之间也不留空格', () => {
    expect(cleanTranscript('  你好 ，世界  ')).toBe('你好，世界');
  });
});

describe('needsSeparator', () => {
  it('任一侧是 CJK 就不补空格', () => {
    expect(needsSeparator('看', '页面')).toBe(false);
    expect(needsSeparator('done', '了')).toBe(false);
  });

  it('两侧都是英文才补空格', () => {
    expect(needsSeparator('read', 'this')).toBe(true);
  });

  it('已有空白或一侧为空则不补', () => {
    expect(needsSeparator('a ', 'b')).toBe(false);
    expect(needsSeparator('', 'b')).toBe(false);
    expect(needsSeparator('a', '')).toBe(false);
  });
});

describe('appendSegment', () => {
  it('中文段直接相接，不插入空格', () => {
    expect(appendSegment('帮我读', '这一页')).toBe('帮我读这一页');
  });

  it('英文段之间补一个空格', () => {
    expect(appendSegment('open the', 'page')).toBe('open the page');
  });

  it('先清洗再拼接，空段原样返回', () => {
    expect(appendSegment('你好', '  世界  ')).toBe('你好世界');
    expect(appendSegment('已有', '   ')).toBe('已有');
    expect(appendSegment('', '第一句')).toBe('第一句');
  });
});

describe('joinPreview', () => {
  it('把已落定与正在说的中间结果拼成预览', () => {
    expect(joinPreview('帮我', '整')).toBe('帮我整');
    expect(joinPreview('read', 'the')).toBe('read the');
    expect(joinPreview('', '开头')).toBe('开头');
    expect(joinPreview('只有落定', '')).toBe('只有落定');
  });
});
