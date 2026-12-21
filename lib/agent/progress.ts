import type { ChatItem } from '@/lib/ipc/protocol';

const TOOL_LABELS: Record<string, string> = {
  web_search: '搜索网页',
  read_page: '读取当前页面',
  list_tabs: '列出标签页',
  read_tab: '读取指定标签页',
  read_selection: '读取选中文本',
  inspect: '检查页面元素',
  collect: '采集列表',
  screenshot: '截图',
  interact: '操作页面',
  tab: '管理标签页',
  pdf: '读取 PDF',
  read_artifact: '读取外置原文',
  read_file: '读取会话文件',
  list_files: '列出会话文件',
  job_report: '处理岗位报告',
  write_file: '写入会话文件',
  delete_file: '删除会话文件',
  fetch_url: '抓取网页文件',
  execute_js: '执行页面脚本',
  ask_user: '向你提问',
  ask_file: '请你上传文件',
  skill: '查看技能',
  memory: '处理记忆',
  flow: '更新任务流程',
  profile: '处理档案',
  todo: '更新任务清单',
  edit_file: '编辑文件',
  move_file: '移动文件',
  create_dir: '创建目录',
  search_files: '搜索文件',
  chrome_api: '访问浏览器数据',
};

function toolLabel(name: string): string {
  return Object.hasOwn(TOOL_LABELS, name) ? (TOOL_LABELS[name] ?? name) : name;
}

const actions: Record<string, string> = {
  click: '点击页面元素',
  fill: '填写内容',
  type: '输入内容',
  scroll: '滚动页面',
  check: '勾选选项',
  uncheck: '取消勾选',
  select: '选择选项',
  hover: '查看悬停内容',
  press: '按键',
  wait_for: '等待页面更新',
  open: '打开标签页',
  switch: '切换标签页',
  close: '关闭标签页',
  reload: '刷新页面',
};

export function toolActivity(name: string, args: unknown): string {
  const params = args as {
    job_ids?: unknown;
    batch?: unknown;
    action?: unknown;
    snapshot_id?: unknown;
    scroll?: unknown;
  } | null;
  if (name === 'job_report') return params?.batch ? '更新岗位报告' : '读取采集进度';
  if (name === 'interact' && Array.isArray(params?.job_ids)) return '依次核对岗位详情';
  if (name === 'collect') {
    if (params?.snapshot_id) return '读取已保存的列表';
    if (params?.scroll) return '滚动并采集列表';
  }
  if (
    (name === 'interact' || name === 'tab') &&
    typeof params?.action === 'string' &&
    Object.hasOwn(actions, params.action)
  ) {
    return actions[params.action] ?? toolLabel(name);
  }
  return toolLabel(name);
}

// 进度栏和诊断只使用确认过的统计量。网页原文、输入值、脚本和工具参数留在详情里。
export function toolOutcome(tool: Extract<ChatItem, { kind: 'tool' }>): string {
  const label = toolActivity(tool.name, tool.args);
  if (tool.status === 'error') return `${label}未成功`;
  const details = tool.details as Record<string, unknown> | null;
  if (
    tool.name === 'collect' &&
    typeof details?.unique === 'number' &&
    typeof details.returned === 'number'
  ) {
    if (!details.returned) return `采到 ${details.unique} 条，本批没有可显示的记录`;
    const offset = typeof details.offset === 'number' ? details.offset : 0;
    const incomplete = details.snapshotFailed
      ? '，快照未保存'
      : details.scan_truncated
        ? '，扫描未完'
        : '';
    return `采到 ${details.unique} 条，本批返回第 ${offset + 1}–${offset + details.returned} 条${incomplete}`;
  }
  if (tool.name === 'inspect' && typeof details?.total === 'number')
    return `找到 ${details.total} 个可操作元素`;
  if (
    (tool.name === 'read_page' || tool.name === 'read_tab') &&
    typeof details?.totalChars === 'number'
  ) {
    return `页面共 ${details.totalChars} 字${details.truncated ? '，当前仅返回部分内容' : ''}`;
  }
  if (tool.name === 'job_report' && typeof details?.total === 'number')
    return `${label}，累计 ${details.total} 个岗位`;
  if (tool.name === 'interact' && typeof details?.jobsRead === 'number')
    return `已读取 ${details.jobsRead} 个岗位详情`;
  if (tool.name === 'write_file') return '已保存文件';
  if (tool.name === 'interact' && details?.changed === false) return `${label}后页面没有可见变化`;
  return `已执行${label}`;
}
