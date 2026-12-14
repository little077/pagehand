import type { FlowDef } from './types';

export const DEFAULT_FLOW_ID = 'delivery';

/**
 * 「按流程交付」：澄清 → 方案 → 规划 → 执行 → 交付。
 * 阶段定义只写通用要求；行业相关的做法（怎么筛岗、怎么打分）由绑定它的技能正文提供。
 */
export const DELIVERY_FLOW: FlowDef = {
  id: DEFAULT_FLOW_ID,
  title: '按流程交付',
  description: '澄清 → 方案 → 规划 → 执行 → 交付，每一步的产出先给用户确认，通过后才进入下一步。',
  stages: [
    {
      id: 'clarify',
      title: '澄清',
      goal: '把目标、范围、边界和已知条件弄清楚：先用 ask_user 补齐只有用户能决定的信息；能从本地档案或页面读到的不要问。',
      deliverable: '需求澄清单：目标、对象、范围、限制、已知条件，以及仍待确认的问题（若有）。',
    },
    {
      id: 'propose',
      title: '方案',
      goal: '给出接下来要采用的方案与判断口径，供用户批准；这一步不要开始大规模操作页面。',
      deliverable:
        '方案：怎么做、按什么标准判断、产出什么形态、主要取舍，以及需要用户拍板的选项与默认建议。',
    },
    {
      id: 'plan',
      title: '规划',
      goal: '把方案落成可执行的步骤：用哪些页面或工具、先后顺序、数量上限、预计耗时，以及哪些动作要另行确认。',
      deliverable:
        '执行计划：步骤清单（含工具与对象）、范围与上限、时间/用量预估、需要用户确认的节点。',
    },
    {
      id: 'execute',
      title: '执行',
      goal: '按已批准的计划在真实页面或数据上执行主体工作，边做边记录关键结果与异常；遇到验证码、登录或需要用户决定时停下来问。',
      deliverable:
        '执行结果：关键数据、证据（原文/链接）、异常与未完成项；需要用户挑选或补充时写清楚。',
    },
    {
      id: 'deliver',
      title: '交付',
      goal: '按用户点名的方式完成最终落地动作（导出、投递等）并交付结果；不可逆的发送动作仍会逐次确认。',
      deliverable:
        '交付说明：结论、产出文件路径、已完成与未完成项、失败原因与待确认点，请用户验收。',
    },
  ],
};

const FLOWS: readonly FlowDef[] = [DELIVERY_FLOW];

export function getFlowDef(id: string): FlowDef | null {
  return FLOWS.find((flow) => flow.id === id) ?? null;
}

export function listFlowDefs(): FlowDef[] {
  return [...FLOWS];
}

export function isFlowId(id: string): boolean {
  return FLOWS.some((flow) => flow.id === id);
}
