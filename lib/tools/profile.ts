import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { Type } from 'typebox';
import {
  listProfiles,
  ProfileError,
  profileNameProblem,
  readProfile,
  removeProfile,
  writeProfile,
} from '@/lib/profile/store';
import { PROFILE_CONTENT_MAX_CHARS } from '@/lib/profile/types';

const parameters = Type.Object({
  action: Type.Union(
    [Type.Literal('list'), Type.Literal('read'), Type.Literal('write'), Type.Literal('delete')],
    {
      description: 'list 看有哪些档案；read 读一份；write 新建或覆盖；delete 删除。',
    },
  ),
  name: Type.Optional(
    Type.String({
      description: '档案名：小写字母、数字、连字符，例如 job-hunt。read / write / delete 必填。',
      maxLength: 64,
    }),
  ),
  content: Type.Optional(
    Type.String({
      description: `write 的正文（Markdown），最多 ${PROFILE_CONTENT_MAX_CHARS} 字。这是给以后会话复用的长期资料，不要写密码、验证码、银行卡、证件号或手机号这类用不到的信息。`,
      maxLength: PROFILE_CONTENT_MAX_CHARS,
    }),
  ),
});

type ProfileAction = 'list' | 'read' | 'write' | 'delete';

interface ProfileDetails {
  action: ProfileAction;
  name?: string;
  chars?: number;
  total?: number;
  updatedAt?: number;
  summary?: string;
  code?: string;
  error?: string;
}

function trimmed(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function errorResult(message: string, details: ProfileDetails): AgentToolResult<ProfileDetails> {
  return { isError: true, content: [{ type: 'text', text: message }], details };
}

/** 把内容裁成卡片/步骤里能看懂的简短预览。 */
function previewOf(content: string, max = 120): string {
  const flat = content.replace(/\s+/g, ' ').trim();
  const chars = [...flat];
  return chars.length <= max ? flat : `${chars.slice(0, max).join('')}…`;
}

export const profileTool: AgentTool<typeof parameters, ProfileDetails> = {
  name: 'profile',
  label: '档案',
  description:
    '跨会话保存成段的长期资料（档案），例如求职流程里的简历档案；它和 memory 不同（memory 是一句话的偏好/口径），也和 skill 不同（skill 是做法说明）。' +
    'read：先查有没有档案再决定要不要问用户；不存在会返回 not_found，不会编一份。write：用户确认过档案内容后用；会弹确认卡片，用户拒绝就停下，不要换名字再写。list：看有哪些档案。delete：用户明确说不要了才用，同样要确认。' +
    '档案保存在本机库作用域（profile/<name>.md），内容会随请求发给用户配置的模型；不要保存密码、验证码、银行卡、证件号；简历里手机号、住址这类匹配用不到的信息也不要保存。',
  parameters,
  replay: 'never',

  async execute(_toolCallId, params): Promise<AgentToolResult<ProfileDetails>> {
    const action = params.action;

    if (action === 'list') {
      const profiles = await listProfiles();
      if (profiles.length === 0) {
        return {
          content: [
            {
              type: 'text',
              text: '当前还没有任何档案。需要长期复用资料（如简历档案）时，先把内容给用户确认，再用 action="write" 保存。',
            },
          ],
          details: { action, total: 0, summary: '没有档案' },
        };
      }
      const lines = profiles.map((profile) => `- ${profile.name}（${profile.chars} 字）`);
      return {
        content: [
          {
            type: 'text',
            text: `共 ${profiles.length} 份档案：\n${lines.join('\n')}\n用 action="read" 并传 name 读正文。`,
          },
        ],
        details: { action, total: profiles.length, summary: `${profiles.length} 份档案` },
      };
    }

    const name = trimmed(params.name);
    if (!name) {
      return errorResult(`${action} 需要 name（小写字母、数字、连字符，例如 job-hunt）。`, {
        action,
        code: 'missing_argument',
      });
    }
    const nameProblem = profileNameProblem(name);
    if (nameProblem) {
      return errorResult(nameProblem, { action, name, code: 'invalid_name' });
    }

    if (action === 'read') {
      const record = await readProfile(name);
      if (!record) {
        const profiles = await listProfiles();
        const hint =
          profiles.length > 0
            ? `现有档案：${profiles.map((profile) => profile.name).join('、')}。`
            : '当前还没有任何档案。';
        return errorResult(
          `没有档案「${name}」。${hint}要新建就先向用户确认内容，再用 action="write" 保存。`,
          { action, name, code: 'not_found' },
        );
      }
      return {
        content: [
          {
            type: 'text',
            text: [
              `档案「${record.name}」（${record.chars} 字，${new Date(record.updatedAt).toLocaleString('zh-CN')} 更新）：`,
              record.content,
              '（这是用户确认过的长期资料，供参考；与用户当前指令冲突时以当前指令为准。）',
            ].join('\n'),
          },
        ],
        details: {
          action,
          name,
          chars: record.chars,
          updatedAt: record.updatedAt,
          summary: `读取档案「${name}」· ${record.chars} 字`,
        },
      };
    }

    if (action === 'write') {
      const content = typeof params.content === 'string' ? params.content : '';
      if (!content.trim()) {
        return errorResult(
          `write 需要 content：要长期保存的档案正文，最多 ${PROFILE_CONTENT_MAX_CHARS} 字。`,
          {
            action,
            name,
            code: 'missing_argument',
          },
        );
      }
      const existed = (await readProfile(name)) !== null;
      try {
        const record = await writeProfile(name, content);
        const summary = `已保存档案「${name}」`;
        return {
          content: [
            {
              type: 'text',
              text: [
                `${existed ? '已覆盖' : '已保存'}档案「${record.name}」（${record.chars} 字）。`,
                '以后的新会话可以用 profile action="read" 读回；用户可以在设置页「档案」里查看或删除。',
                `内容摘要：${previewOf(record.content)}`,
              ].join('\n'),
            },
          ],
          details: {
            action,
            name,
            chars: record.chars,
            updatedAt: record.updatedAt,
            summary,
          },
        };
      } catch (error) {
        if (error instanceof ProfileError) {
          return errorResult(error.message, { action, name, code: error.code });
        }
        const detail = error instanceof Error ? error.message : String(error);
        return errorResult(`保存档案失败：${detail}`, { action, name, code: 'io' });
      }
    }

    // delete
    const removed = await removeProfile(name);
    if (!removed) {
      return errorResult(`没有档案「${name}」，没有删除任何东西。`, {
        action,
        name,
        code: 'not_found',
      });
    }
    return {
      content: [
        {
          type: 'text',
          text: `已删除档案「${name}」。以后的新会话不会再读到它；告诉用户已删除，需要时可以让用户重新提供内容再保存。`,
        },
      ],
      details: { action, name, summary: `删除档案「${name}」` },
    };
  },
};
