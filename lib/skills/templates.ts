import jobCollectBody from './job-collect.md?raw';
import { SKILL_BODY_MAX_CHARS, SKILL_DESCRIPTION_MAX, SKILL_TITLE_MAX } from './types';

/** 内置模板：用户点「安装」才会写进自己的技能库（不自动塞进任何人的库）。 */
export interface SkillTemplate {
  name: string;
  title: string;
  description: string;
  body: string;
  flow?: string;
  /** 安装前展示的使用提示，不写入技能索引。 */
  hint: string;
}

const JOB_COLLECT_TEMPLATE: SkillTemplate = {
  name: 'job-collect',
  title: '招聘岗位采集',
  description:
    '在 BOSS 直聘按城市采集岗位和任职要求，默认按职责筛选 Agent、智能体开发岗。默认多城连续采集、合并一份报告，可分城保存、试采和续采，不投递。',
  body: jobCollectBody.trim(),
  hint: '试试「在西安搜索 Agent 开发，试采 20 个」。打开「会话文件」→「成果」，查看试采报告。同一会话说「继续」更新原报告。多城默认连续采集合并一份，也可指定每城一份。',
};

export const SKILL_TEMPLATES: readonly SkillTemplate[] = [JOB_COLLECT_TEMPLATE];

/** 模板本身也要守技能库的硬限制，防止改文案时把一份装不进去的模板发出去。 */
export function templateProblem(template: SkillTemplate): string | null {
  if (template.body.length > SKILL_BODY_MAX_CHARS) return '模板正文超过技能正文上限。';
  if (template.description.length > SKILL_DESCRIPTION_MAX) return '模板描述超过上限。';
  if (template.title.length > SKILL_TITLE_MAX) return '模板标题超过上限。';
  return null;
}
