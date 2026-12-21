/** 注入当前 BOSS 搜索页。标题与岗位链接都匹配且正文连续两次稳定后才交给模型。 */
export async function readJobDetail(
  id: string,
  url: string,
): Promise<{ text: string } | { error: string }> {
  const deadline = Date.now() + 3000;
  const path = `/job_detail/${id}.html`;
  const matches = (anchor: HTMLAnchorElement) =>
    anchor.origin === location.origin && anchor.pathname === path;
  const compact = (s: string) => s.replace(/\s+/g, '');
  let previous = '';
  while (Date.now() < deadline) {
    if (location.href !== url || document.visibilityState !== 'visible') {
      return { error: '搜索页已变化或不在前台，已停止本批。请重新核对城市和列表。' };
    }
    if (
      [
        ...document.querySelectorAll<HTMLElement>(
          'iframe[src*="captcha"],[class*="captcha"],.login-dialog,.verify-dialog',
        ),
      ].some((el) => el.getClientRects().length) ||
      // biome-ignore lint/performance/useDomNodeTextContent: 只在页面实际显示限制时停下。
      /请完成安全验证|访问过于频繁|请先登录后查看/.test(document.body.innerText)
    ) {
      return { error: '遇到登录或验证限制，请停止页面操作并保存进度。' };
    }
    const cards = [
      ...document.querySelectorAll<HTMLAnchorElement>('li.job-card-box a.job-name'),
    ].filter(matches);
    const panels = [...document.querySelectorAll<HTMLElement>('div.job-detail-container')].filter(
      (el) => el.getClientRects().length,
    );
    const panel = panels[0];
    if (!cards[0] || cards.length !== 1)
      return { error: '列表中的岗位缺失或不唯一，请重新定位后逐条核对。' };
    const title = compact(cards[0].textContent ?? '');
    // biome-ignore lint/performance/useDomNodeTextContent: 仅核对可见正文，不读取隐藏的详情。
    const body = panel?.innerText.trim() ?? '';
    const links = panel?.querySelectorAll<HTMLAnchorElement>('a[href*="/job_detail/"]');
    const valid =
      panels.length === 1 &&
      title &&
      links?.length &&
      [...links].every(matches) &&
      compact(body.split('\n')[0] ?? '') === title &&
      /职位描述[\s\S]{20}/.test(body);
    if (valid && previous === body) {
      if (body.length > 4000 || /展开全部|展开职位描述|展开更多职位/.test(body)) {
        return { error: '当前详情过长或折叠，停在该岗位。请在右栏展开并用 read_page 分段核对。' };
      }
      return { text: body };
    }
    previous = valid ? body : '';
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return {
    error: '右栏岗位链接、标题或正文未能稳定匹配。请用 read_page 核对当前项，勿套用上条详情。',
  };
}
