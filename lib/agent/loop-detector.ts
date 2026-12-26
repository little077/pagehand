import type { Observation } from './progress-monitor';

export type LoopDecision = 'continue' | 'advise' | 'stop' | 'recovered';

// 匹配最近两段相同序列，包含 A→A、A→B→A→B 和更长的往返。
function repeatsSuffix(keys: string[]): boolean {
  for (let size = 1; size <= keys.length / 2; size++) {
    if (keys.slice(-size).every((key, i) => key === keys[keys.length - 2 * size + i])) return true;
  }
  return false;
}

export class LoopDetector {
  private readonly keys: string[] = [];
  private readonly stalled = new Set<string>();
  private stale = 0;
  private advisedAt: number | null = null;
  private afterAdvice = 0;

  get stalledTools(): ReadonlySet<string> {
    return this.stalled;
  }

  observe(step: Observation, request: number, tool: string): LoopDecision {
    if (step.kind === 'neutral') return 'continue';
    if (step.kind === 'boundary') this.keys.length = 0;
    else if ('key' in step) {
      this.keys.push(step.key);
      if (this.keys.length > 8) this.keys.shift();
    }
    if (step.kind === 'fresh' || step.kind === 'boundary') {
      const pending = this.advisedAt !== null;
      this.stale = 0;
      this.stalled.clear();
      this.advisedAt = null;
      this.afterAdvice = 0;
      return pending && step.kind === 'fresh' ? 'recovered' : 'continue';
    }
    if (this.advisedAt !== null) {
      // 同批调用已由模型排好，模型要到下一次请求才看得到建议。
      if (request > this.advisedAt) this.afterAdvice++;
      if (this.afterAdvice >= 2) return 'stop';
      return 'continue';
    }
    this.stalled.add(tool);
    this.stale++;
    if (this.stale >= 4 || (this.stale >= 2 && repeatsSuffix(this.keys))) {
      this.advisedAt = request;
      return 'advise';
    }
    return 'continue';
  }
}
