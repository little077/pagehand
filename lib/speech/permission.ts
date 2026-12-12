// 麦克风授权：用 getUserMedia 触发浏览器授权弹窗，拿到流后立即释放音轨
// （识别引擎会另开一路，这里只为拿权限、不占设备）。
//
// 返回值是归一化后的授权结局，调用方据此决定「静默开始 / 可重试提示 / 去设置 /
// 设备故障提示」，不把 DOMException 细节外泄到 UI。

export type MicrophoneOutcome = 'granted' | 'denied' | 'dismissed' | 'unsupported' | 'device-error';

interface DomLikeError {
  name?: string;
  message?: string;
}

/** 把 getUserMedia 抛出的异常归类成授权结局。单独导出，便于用假异常单测。 */
export function classifyMicrophoneError(err: DomLikeError | unknown): MicrophoneOutcome {
  const e = err as DomLikeError;
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') {
    // Chrome 在「关闭弹窗未选择」时 message 含 dismissed，「点了阻止」时为 denied。
    return /dismiss/i.test(e.message ?? '') ? 'dismissed' : 'denied';
  }
  // 无设备 / 设备被占用 / 约束无法满足：都是设备侧问题。
  if (
    e?.name === 'NotFoundError' ||
    e?.name === 'NotReadableError' ||
    e?.name === 'OverconstrainedError'
  ) {
    return 'device-error';
  }
  return 'device-error';
}

/** 查询麦克风权限状态。navigator.permissions 缺失或浏览器不支持 microphone 名时
 *  返回 'unknown'——调用方据此保守处理（unknown 一律当作「还没决定，可以试」）。 */
export async function queryMicrophoneState(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  try {
    const perms = typeof navigator !== 'undefined' ? navigator.permissions : undefined;
    if (!perms?.query) return 'unknown';
    const status = await perms.query({ name: 'microphone' as PermissionName });
    if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
      return status.state;
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/** 请求麦克风权限。navigator.mediaDevices 缺失（非安全上下文）时返回 unsupported。 */
export async function requestMicrophone(): Promise<MicrophoneOutcome> {
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  if (!media?.getUserMedia) return 'unsupported';
  try {
    const stream = await media.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => {
      track.stop();
    });
    return 'granted';
  } catch (err) {
    return classifyMicrophoneError(err);
  }
}
