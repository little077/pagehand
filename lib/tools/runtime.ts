let imageSupport = false;
let readScopeId = 'global';
let contextRatio = 0;

export function setImageSupport(value: boolean): void {
  imageSupport = value;
}

export function imageSupportEnabled(): boolean {
  return imageSupport;
}

/** 读取去重只在一个会话内生效，换会话后必须重新返回完整内容。 */
export function setReadScope(value: string | null): void {
  readScopeId = value ?? 'global';
}

export function currentReadScope(): string {
  return readScopeId;
}

/** 当前上下文占有效窗口的比例；工具结果外置用它在“单页精读”和“长任务省 token”之间取平衡。 */
export function setContextRatio(value: number): void {
  contextRatio = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function currentContextRatio(): number {
  return contextRatio;
}
