export type TabAction = 'open' | 'switch' | 'reload';

export type TabNavigation = 'complete' | 'timeout' | 'closed' | 'aborted' | 'skipped';

export type TabErrorCode =
  | 'no_tab'
  | 'unsupported_scheme'
  | 'window_gone'
  | 'too_many_tabs'
  | 'permission_target_missing'
  | 'permission_target_mismatch';

export interface TabSuccessDetails {
  action: TabAction;
  tab_id: number | null;
  window_id: number | null;
  title: string;
  url: string;
  active: boolean;
  status: string;
  navigation: TabNavigation;
  focused?: boolean;
}

export type TabDetails = TabSuccessDetails | { error: string; code?: TabErrorCode };

function displayText(value: string, fallback: string, maxLength: number): string {
  const text = Array.from(value, (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : character;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, maxLength) : fallback;
}

export function formatTabForModel(details: TabSuccessDetails): string {
  const action =
    details.action === 'open'
      ? details.active
        ? '已打开并切换到新标签页'
        : '已在后台打开新标签页'
      : details.action === 'switch'
        ? '已切换标签页'
        : '已刷新标签页';
  const lines = [action];

  if (details.tab_id === null || details.navigation === 'closed') {
    lines.push('等待期间标签页已被关闭。');
  } else {
    lines.push(`[tab_id=${details.tab_id}] ${displayText(details.title, '（无标题）', 160)}`);
    lines.push(`URL：${displayText(details.url, '（未知地址）', 2048)}`);
    lines.push(`状态：${details.active ? '当前页' : '后台页'}，页面加载状态：${details.status}`);
  }

  if (details.navigation === 'complete') {
    lines.push('页面已加载完成。');
  } else if (details.navigation === 'timeout') {
    lines.push('动作已经执行，但等待上限内仍未确认加载完成。不要重复执行同一动作。');
  } else if (details.navigation === 'aborted') {
    lines.push('等待已取消。先检查页面状态，不要重复执行同一动作。');
  } else if (details.navigation === 'closed') {
    lines.push('先调用 list_tabs 重新确认目标，不要继续使用这个 tab_id。');
  } else {
    lines.push('本次未等待页面加载完成。');
  }

  if (details.focused === false) {
    lines.push('标签页已激活，但所属窗口未能获得焦点。');
  }

  if (
    details.tab_id !== null &&
    details.navigation !== 'closed' &&
    details.navigation !== 'aborted'
  ) {
    if (details.action === 'switch') {
      lines.push('下一步：重新 inspect 定位元素，旧页面的 ref 已失效。');
    } else if (details.action === 'reload') {
      lines.push('下一步：重新 read_page 或 inspect，旧页面的 ref 已失效。');
    } else {
      lines.push('下一步：用 read_tab 读取内容；需要点击或填写时，先确保它是当前页再 inspect。');
    }
  }

  return lines.join('\n');
}
