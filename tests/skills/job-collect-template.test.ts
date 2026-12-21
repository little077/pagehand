import 'fake-indexeddb/auto';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';
import { collectInPage } from '@/lib/page/collect';
import { SKILL_TEMPLATES, templateProblem } from '@/lib/skills/templates';
import { collectTool } from '@/lib/tools/collect';
import { inspectTool } from '@/lib/tools/inspect';
import { jobReportTool } from '@/lib/tools/job-report';
import { readPageTool } from '@/lib/tools/read-page';
import { setReadScope } from '@/lib/tools/runtime';
import { listFiles, readTextFile } from '@/lib/vfs/store';
import { isDeliverableFile } from '@/lib/vfs/types';

const template = SKILL_TEMPLATES.find((item) => item.name === 'job-collect');
const body = template?.body ?? '';

describe('招聘岗位采集内置模板', () => {
  it('可作为普通技能安装，提示词和试采入口指向同一个任务', () => {
    if (!template) throw new Error('缺少招聘岗位采集模板');
    expect(templateProblem(template)).toBeNull();
    expect(template.flow).toBeUndefined();
    expect(template.description.slice(0, 80)).toMatch(/BOSS 直聘.*Agent.*智能体/);
    expect(template.hint).toContain('试采 20 个');
    expect(template.hint).toContain('试采报告');
  });

  it('使用模板中的真实参数在左栏试采，保留同名不同链接的岗位，详情只读右栏', async () => {
    const tools = [inspectTool, collectTool, readPageTool];
    const examples = [...body.matchAll(/`(inspect|collect|read_page) (\{[^\n`]+\})`/g)];
    expect(examples.map(([, name]) => name)).toEqual(tools.map((tool) => tool.name));
    const [inspect, collect, detail] = tools.map((tool, index) => {
      const args = JSON.parse(examples[index]?.[2] ?? '');
      expect(Value.Check(tool.parameters, args)).toBe(true);
      return args;
    });
    expect(collect.limit).toBe(20);
    expect(collect.viewport_only).toBe(true);
    expect(body).toContain('scroll={"to":"next"}');
    expect(collect.scroll).toBeUndefined();
    expect(detail.mode).toBe('text');

    const card = (id: number) => `<li class="job-card-box">
      <a class="job-name" href="/job_detail/${id}.html">Agent 开发</a>
      <span class="boss-name">甲公司</span><span class="company-location">西安</span>
      <ul class="tag-list"><li>本科</li></ul><span class="job-salary">\uE032\uE031K</span>
    </li>`;
    document.body.innerHTML = `<ul>${[1, 1, 2, 3, 4, 5, 6].map(card).join('')}</ul>
      <div class="job-detail-container">负责智能体工具调用</div>`;
    try {
      expect(document.querySelectorAll(inspect.selector)).toHaveLength(7);
      expect(inspect.all).toBe(true);
      document.querySelectorAll('li.job-card-box').forEach((node, i) => {
        node.getBoundingClientRect = () => new DOMRect(0, i * 40, 300, 40);
      });
      const result = await collectInPage(collect);
      if (!result.ok) throw new Error(result.message);
      expect(result.items.map((item) => item.link)).toEqual(
        [1, 2, 3, 4, 5, 6].map((id) => new URL(`/job_detail/${id}.html`, location.href).href),
      );
      expect(result.items[0]).toMatchObject({
        title: 'Agent 开发',
        company: '甲公司',
        location: '西安',
        tags: '本科',
        salary: '\uE032\uE031K',
      });
      expect(document.querySelector(detail.selector)?.textContent).toBe('负责智能体工具调用');
    } finally {
      document.body.replaceChildren();
    }
  });

  it('薪资乱码时只核对可见信息，限制重试并保留跨档岗位', () => {
    expect(body).toContain('全程禁止调用 `execute_js`');
    expect(body).toContain('同一问题最多尝试两次');
    expect(body).toContain('乱码时若支持图片');
    expect(body).toContain('复用这张截图核对本屏所有岗位');
    expect(body).toContain('薪资待核实');
    expect(body).toContain('继续读职责');
    expect(body).toContain('禁止猜数字、解码字体');
    expect(body).toContain('7–12K、15–25K 均有交集，21–30K 排除');
  });

  it('按职责筛选，试采数包含排除和待核实，保留续采位置', () => {
    expect(body).toContain('「Agent 开发」「智能体开发」');
    expect(body).toContain('模板示例为 20 个');
    expect(body).toMatch(/仅要求用 Codex.*无智能体职责的 AI 全栈开发均排除/);
    expect(body).toContain('符合、排除、待核实都计入，重复项不计');
    expect(body).toContain('试采不加载更多、不换词、不切到下一城');
    expect(body).toContain('试采不生成正式城市报告，不勾选完成');
    expect(body).toContain('从首个未处理岗位接上');
    expect(body).toContain('每处理 20 个不同岗位');
    expect(body).toContain('正式多城默认连续采集');
    expect(body).toContain('files/西安-Agent开发岗位.md');
    expect(body).toContain('ask_user');
    expect(body).not.toMatch(/批次号\.md|\/\d+\.md/);
    expect(body.length).toBeLessThanOrEqual(4000);
    expect(body).toContain('单城市任务和试采不创建 TODO');
    expect(body).toContain('先用 `todo {"items":[]}` 清空，避免显示旧清单');
    expect(body).toContain('不要为每条详情截图');
    expect(body).not.toContain('cache/岗位采集');
    expect(body).toContain('下一个未处理项的 `offset`');
  });

  it('试采与跨城续采更新同一份成果，去重后按结论、月薪上限和下限排序并展开公司详情', async () => {
    const path = body.match(/`(files\/Agent开发岗位汇总\.md)`/)?.[1];
    if (!path) throw new Error('缺少合并报告路径');
    const session = 'job-collect-sample';
    const cursor = 'snapshot_id=sample, offset=20';
    const job = {
      company: '甲公司',
      title: 'Agent 开发',
      link: '/job_detail/first.html?source=card',
      salary: '10–20K · 14薪',
      experience: '3 年',
      location: '西安',
      requirements: '本科',
      duties: '智能体开发',
      verdict: '符合' as const,
      reason: '负责工具调用',
    };
    const cities = ['西安', '杭州', '上海', '北京', '成都'];
    const batch = {
      cities,
      city: '西安',
      status: '试采' as const,
      criteria: 'Agent 开发',
      progress: cursor,
      jobs: [job],
    };
    setReadScope(session);
    try {
      await jobReportTool.execute('sample', { path, batch }, undefined);
      const first = (await readTextFile(session, path))?.text;
      expect(first).toContain('阶段报告');
      expect(first).toContain('杭州、上海、北京、成都尚未开始');
      expect(first).toContain('offset=20');
      const resume = await jobReportTool.execute('resume', { path }, undefined);
      expect(resume.content).toEqual([
        expect.objectContaining({ text: expect.stringContaining(cursor) }),
      ]);
      await jobReportTool.execute(
        'continue',
        {
          path,
          batch: {
            ...batch,
            status: '已完成',
            progress: '已查完',
            jobs: [
              { ...job, link: '/job_detail/first.html?source=other' },
              { ...job, link: '/job_detail/second.html', salary: '面议' },
              { ...job, link: '/job_detail/third.html', salary: '12-20K' },
              { ...job, link: '/job_detail/excluded.html', salary: '40-60K', verdict: '排除' },
            ],
          },
        },
        undefined,
      );
      await jobReportTool.execute(
        'next',
        {
          path,
          batch: {
            ...batch,
            city: '杭州',
            status: '暂停',
            jobs: [
              {
                ...job,
                company: '乙公司',
                location: '杭州',
                link: '/job_detail/fourth.html',
                salary: '15-25K',
              },
            ],
          },
        },
        undefined,
      );
      const files = await listFiles(session);
      expect(files.filter(isDeliverableFile).map((file) => file.path)).toEqual([path]);
      const md = (await readTextFile(session, path))?.text ?? '';
      expect(md).toContain('已扫描 5 个去重岗位');
      expect(md).toContain('| 公司 | 岗位 | 城市 | 月薪 | 经验 | 学历 | 核心招聘要求 | 主要职责 |');
      expect(md).not.toContain('?source=');
      expect(md).not.toContain('/excluded.html');
      expect(md).toContain('1 个排除');
      expect(
        [...(md.split('## 岗位详情')[0] ?? '').matchAll(/job_detail\/(\w+)\.html/g)].map(
          (m) => m[1],
        ),
      ).toEqual(['fourth', 'third', 'first', 'second']);
      expect(md.match(/^### 甲公司$/gm)).toHaveLength(1);
      expect(md.indexOf('## 乙公司')).toBeLessThan(md.indexOf('## 甲公司'));
      expect(md).toContain('**招聘要求**');
      expect(md).toContain('**主要职责**');
      expect(md).toContain('**杭州进度**　暂停');
      expect(md).toContain('上海、北京、成都尚未开始');
    } finally {
      setReadScope(null);
    }
  });
});
