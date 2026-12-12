/**
 * 技能引用发给模型时的固定句式。
 * 界面上气泡和输入框都显示成块，但模型需要名字才能定位到具体技能，所以统一在这里生成。
 */
export function renderSkillRef(skill: { name: string; title: string }): string {
  return `使用技能「${skill.title}」（${skill.name}）：`;
}
