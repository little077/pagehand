import { browser } from 'wxt/browser';

/**
 * 在扩展页面里打开外部链接：统一走 chrome.tabs.create，不调用 window 的 open，
 * 也不让浏览器的默认导航决定行为。只接受 http(s) 地址。
 */
export function openExternalUrl(url: string): void {
  if (!/^https?:\/\//i.test(url)) return;
  void browser.tabs.create({ url });
}
