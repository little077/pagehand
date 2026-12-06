let imageSupport = false;
let readScopeId = 'global';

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
