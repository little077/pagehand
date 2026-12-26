export interface RecoveryPlan {
  strategy:
    | 'review'
    | 'artifact'
    | 'continue_batch'
    | 'continue_page'
    | 'locate'
    | 'scope'
    | 'summarize';
  hint: string;
}

// 只给模型一次建议。这里不执行工具、不请求权限，也不把页面文字拼进指令。
export function planRecovery(
  tool: string,
  details: unknown,
  reviewOnly: boolean,
  stalled: ReadonlySet<string>,
): RecoveryPlan {
  const d = (details ?? {}) as {
    code?: string;
    artifact?: unknown;
    nextOffset?: number;
    offset?: number;
    snapshotId?: string;
  };
  if (reviewOnly)
    return {
      strategy: 'review',
      hint: '上次操作可能已生效。仅核对已有回执或页面状态，无法确认就说明缺口，禁止再次提交。',
    };
  if (d.artifact && !stalled.has('read_artifact'))
    return {
      strategy: 'artifact',
      hint: '不要重新抓取。用 read_artifact 分段读取上面已有的原文句柄，核对未读部分。',
    };
  const next = d.nextOffset;
  if (typeof next === 'number' && Number.isSafeInteger(next) && next > (d.offset ?? 0)) {
    if (tool === 'collect' && d.snapshotId)
      return {
        strategy: 'continue_batch',
        hint: `如需更多记录，沿用本次 snapshot_id，调用 collect 续读 offset=${next}，不要重新滚动。`,
      };
    if (tool === 'read_page' || tool === 'read_tab')
      return {
        strategy: 'continue_page',
        hint: `保持同一页面和读取范围，用 ${tool} 从 offset=${next} 续读，核对新段落。`,
      };
  }
  if (
    !stalled.has('inspect') &&
    (tool === 'interact' || d.code === 'ref_stale' || tool === 'collect' || tool === 'read_page')
  ) {
    return {
      strategy: 'locate',
      hint: '停止重复操作。用 inspect 局部核对目标和当前状态，定位不到就报告阻塞，不要重试提交。',
    };
  }
  if (stalled.has('inspect') && !stalled.has('read_page'))
    return {
      strategy: 'scope',
      hint: '改用 read_page 只读目标区域的正文，若仍无新信息就说明缺口。',
    };
  if (tool === 'list_tabs' && !stalled.has('read_tab'))
    return {
      strategy: 'scope',
      hint: '根据已列出的 tab_id 用 read_tab 核对目标页。目标不明确就请用户指定。',
    };
  if ((tool === 'list_files' || tool === 'read_file') && !stalled.has('search_files'))
    return {
      strategy: 'scope',
      hint: '根据已知路径用 search_files 搜索目标文本。没有可查文件就说明缺失的资料。',
    };
  return {
    strategy: 'summarize',
    hint: '停止重复调用，整理已经取得的证据，说明还缺什么，必要时请用户补充。',
  };
}
