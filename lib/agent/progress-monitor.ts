import { hashString } from '@/lib/tools/result-fingerprint';

export type Observation =
  | { kind: 'boundary' | 'neutral' }
  | { kind: 'fresh' | 'repeat' | 'failed'; key: string };

export interface StepEvidence {
  tool: string;
  readOnly: boolean;
  failed: boolean;
  signature: string;
  details?: unknown;
}

// 只记本轮最近的结果指纹。参数、耗时、快照句柄和外置文件名不能证明获得了新内容。
export class ProgressMonitor {
  private readonly recent = new Set<string>();

  observe({ tool, readOnly, failed, signature, details }: StepEvidence): Observation {
    const d = (details ?? {}) as {
      url?: string;
      code?: string;
      rowsHash?: string;
      artifact?: { fingerprint?: string };
      cached?: boolean;
      deduped?: boolean;
      action?: string;
      changed?: boolean;
      already?: boolean;
      verified?: boolean;
      navigation?: string;
      new_tab?: unknown;
      jobsRead?: number;
    };
    if (failed) return { kind: 'failed', key: `${tool}:${hashString(d.code ?? 'error')}` };
    if (
      tool === 'interact' &&
      d.action !== 'wait_for' &&
      !d.verified &&
      !d.new_tab &&
      d.navigation !== 'completed' &&
      !d.jobsRead
    ) {
      // 页面有变化无法证明任务完成，但连续滚动或输入也不该单独触发停机。
      if (d.changed === false || d.already) return { kind: 'failed', key: 'interact:unchanged' };
      return { kind: 'neutral' };
    }
    if (!readOnly) {
      this.recent.clear();
      return { kind: 'boundary' };
    }
    const content = d.rowsHash ?? d.artifact?.fingerprint ?? hashString(signature);
    const key = `${tool}:${hashString(d.url ?? '')}:${content}`;
    const repeat = this.recent.has(key) || d.deduped === true || d.cached === true;
    this.recent.delete(key);
    this.recent.add(key);
    if (this.recent.size > 16) {
      const first = this.recent.values().next().value;
      if (first !== undefined) this.recent.delete(first);
    }
    return { kind: repeat ? 'repeat' : 'fresh', key };
  }
}
