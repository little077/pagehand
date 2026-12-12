// 麦克风授权页：在普通标签页上下文里申请麦克风，授权气泡挂在地址栏、能正常弹出
// （侧边栏里 getUserMedia 常常不弹气泡、直接判 dismissed，所以专门开这一页）。
// 用户在弹窗点「允许」后，本扩展源的麦克风权限即被记住，回到侧边栏再点就能用。

import { requestMicrophone } from '@/lib/speech/permission';

const status = document.getElementById('status');
const retry = document.getElementById('retry');

function setStatus(text: string): void {
  if (status) status.textContent = text;
}

async function ask(): Promise<void> {
  setStatus('正在请求麦克风权限，请在浏览器弹窗中点击「允许」…');
  const outcome = await requestMicrophone();
  switch (outcome) {
    case 'granted':
      setStatus('已授权，可以关闭本页并回到 Pagehand 继续语音输入。');
      // 稍等一下让用户看到成功提示再自动关闭；window.close 对脚本打开的标签有效。
      setTimeout(() => window.close(), 1000);
      return;
    case 'unsupported':
      setStatus('当前环境不支持麦克风访问，请更新浏览器后重试。');
      return;
    case 'device-error':
      setStatus('没有检测到可用麦克风，或被其他程序占用。检查设备后点「重新请求」。');
      return;
    case 'denied':
      setStatus(
        '权限被阻止了。点地址栏右侧的麦克风图标改为「允许」，或到 chrome://settings/content/microphone 重置后重试。',
      );
      return;
    case 'dismissed':
      setStatus('授权弹窗被关掉了。点「重新请求」，然后在弹窗里选「允许」。');
      return;
  }
}

retry?.addEventListener('click', () => {
  void ask();
});

void ask();
