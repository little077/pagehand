import { describe, expect, it } from 'vitest';
import { classifyMicrophoneError } from '@/lib/speech/permission';

describe('classifyMicrophoneError', () => {
  it('用户点了阻止 → denied', () => {
    expect(classifyMicrophoneError({ name: 'NotAllowedError', message: 'Permission denied' })).toBe(
      'denied',
    );
  });

  it('关闭弹窗未选择 → dismissed（可重试）', () => {
    expect(
      classifyMicrophoneError({ name: 'NotAllowedError', message: 'Permission dismissed' }),
    ).toBe('dismissed');
  });

  it('无设备 / 被占用 / 约束不满足 → device-error', () => {
    expect(classifyMicrophoneError({ name: 'NotFoundError' })).toBe('device-error');
    expect(classifyMicrophoneError({ name: 'NotReadableError' })).toBe('device-error');
    expect(classifyMicrophoneError({ name: 'OverconstrainedError' })).toBe('device-error');
  });

  it('安全上下文被禁 → denied', () => {
    expect(classifyMicrophoneError({ name: 'SecurityError' })).toBe('denied');
  });
});
