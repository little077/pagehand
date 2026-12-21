// 授权页：在普通标签页上下文里申请麦克风或读取本机字体的权限，授权气泡挂在地址栏、能正常弹出
// （侧边栏里 getUserMedia / queryLocalFonts 不弹气泡或直接判 dismissed，所以专门开这一页）。
// 用户在弹窗点「允许」后，本扩展源的权限即被记住，回到侧边栏再点就能用。
// 用 ?target=fonts 打开本机字体授权，缺省是麦克风。

import { requestLocalFontsAccess } from '@/lib/config/local-fonts';
import { requestMicrophone } from '@/lib/speech/permission';

const status = document.getElementById('status');
const retry = document.getElementById('retry');
const heading = document.querySelector('h1');
const isFonts = new URLSearchParams(window.location.search).get('target') === 'fonts';

function setStatus(text: string): void {
  if (status) status.textContent = text;
}

async function askFonts(): Promise<void> {
  document.title = 'Pagehand 字体授权';
  if (heading) heading.textContent = '读取本机字体';
  setStatus('正在请求读取本机字体的权限，请在浏览器弹窗中点击「允许」…');
  const outcome = await requestLocalFontsAccess();
  switch (outcome) {
    case 'granted':
      setStatus('已授权，可以关闭本页并回到 Pagehand 继续选择字体。');
      setTimeout(() => window.close(), 1000);
      return;
    case 'unsupported':
      setStatus('当前浏览器不支持读取本机字体（需要桌面版 Chrome）。');
      return;
    case 'denied':
      setStatus(
        '权限被阻止了。点地址栏左侧的图标把「字体」改为允许，或在浏览器的网站设置里重置后点「重新请求」。',
      );
      return;
    case 'dismissed':
      setStatus('授权弹窗被关掉了。点「重新请求」，然后在弹窗里选「允许」。');
      return;
    case 'failed':
      setStatus('读取本机字体失败，请点「重新请求」再试。');
      return;
  }
}

async function askMic(): Promise<void> {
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

const ask = isFonts ? askFonts : askMic;

retry?.addEventListener('click', () => {
  void ask();
});

void ask();
