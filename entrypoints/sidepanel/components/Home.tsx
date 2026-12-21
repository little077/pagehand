import { ArrowUpRight, KeyRound, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface HomeProps {
  configured: boolean;
  onPick: (prompt: string) => void;
  onOpenSettings: () => void;
}

interface Suggestion {
  title: string;
  hint: string;
  prompt: string;
}

const SUGGESTIONS: Suggestion[] = [
  {
    title: '周末去哪',
    hint: '把几十篇攻略读完，只留值得去的',
    prompt: `我想去杭州周边玩，计划当天往返，同行两个人。

把「杭州周边一日游攻略」热度最高的笔记逐个点开读正文，排掉带推广、带团购链接、明显是商家自己发的帖子。看点赞量最高的前 10 篇，看它们都在推荐哪些地方。

每条提取：地点、怎么去、停车、门票、要玩多久、人均花费、适合的季节、必须注意的坑。

最后先给一句结论：如果只去一个，最值得去哪、为什么；再把全部条目按推荐度列出来。`,
  },
  {
    title: '投简历之前',
    hint: '这岗位到底要什么，别投了才发现不符',
    prompt: `我想找杭州的前端开发工作，3 到 5 年经验，期望 20 到 25k。

把 BOSS 直聘上这个搜索的前 50 条 JD 抓下来，统计技能关键词出现的频次，告诉我真实门槛是什么：哪些是每条都写的套话，哪些只有少数几家写、但其实是在筛人。

再去员工评价和职场社区查一下排在前面的几家公司：加班强度、绩效怎么打、业务线在扩还是在收缩。区分「在职员工说的」和「道听途说的」。

最后直接说结论：以我现在的背景（3 年前端，做过后台管理系统和浏览器插件），投这些岗位最可能卡在哪一关、该补哪一块。先说结论，再给依据。`,
  },
  {
    title: '买车前',
    hint: '看看真实车主在骂什么，再决定试哪两台',
    prompt: `我预算 20 万，主要市区通勤、偶尔跑长途，在看新能源 SUV。

去车主论坛、评价站、社交平台，把 15 到 25 万这个价位的新能源 SUV 真实车主反馈收集一遍。只看抱怨：故障、维修、续航、售后、贬值。不要看媒体评测和厂家宣传。每条标一下是「车主自己说的」还是「听别人说的」。

最后给一张表：车型 / 最常被吐槽的 3 件事 / 真实续航区间 / 建议避开的年款，然后说哪两台值得去试驾，试驾的时候重点感受什么。`,
  },
  {
    title: '办事指南',
    hint: '一次带齐材料，少跑一趟',
    prompt: `我要把户口从杭州迁到南京。

把两地公安和人社部门官网上所有相关页面读完：办理指南、材料清单、常见问题、办事地点和时间。

整理成一份按顺序执行的清单：每一步带什么材料、去哪办、要多久、能不能线上办。标出哪些环节必须本人到场、哪些材料最容易因为细节被退回。

不同页面说法不一致的地方，单独指出来，告诉我以哪个为准。最后说一句：大概要跑几趟、总共要多久。`,
  },
];

const WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function greetingOf(hour: number): string {
  if (hour >= 5 && hour < 11) return '早上好';
  if (hour >= 11 && hour < 13) return '中午好';
  if (hour >= 13 && hour < 18) return '下午好';
  if (hour >= 18 && hour < 23) return '晚上好';
  return '夜深了';
}

function dateLabel(now: Date): string {
  return `${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${WEEKDAY[now.getDay()]}`;
}

export function Home({ configured, onPick, onOpenSettings }: HomeProps) {
  const now = new Date();

  return (
    <div className="relative">
      <div
        aria-hidden="true"
        className="ph-hero ph-home-hero fixed inset-x-0 top-0 z-0 overflow-hidden bg-[var(--ph-hero-base)]"
      >
        <img src="/hero.jpg" alt="" className="h-full w-full object-cover" />
      </div>

      <div className="ph-home-hero relative">
        <div className="ph-hero-copy absolute left-[22px] right-[26px] top-[92px] z-[2]">
          <div className="text-[12px] font-medium tracking-[0.18em] text-white/70">
            {dateLabel(now)}
          </div>
          <h1 className="mt-3 text-[24px] font-light leading-[1.46] tracking-[0.01em] text-white [text-shadow:0_1px_3px_rgb(24_16_8_/_28%),0_8px_26px_rgb(24_16_8_/_30%)]">
            {greetingOf(now.getHours())}。把这一页的
            <br />
            体力活交给我。
          </h1>
        </div>
      </div>

      <div aria-hidden="true" className="h-[var(--ph-home-composer-space)]" />

      <div data-home-sheet className="relative z-10 rounded-t-[18px] bg-app px-[18px] pb-2 pt-3">
        {!configured && (
          <Button
            type="button"
            variant="ghost"
            onClick={onOpenSettings}
            className="mb-2 flex h-auto w-full items-start justify-start gap-2.5 whitespace-normal rounded-[14px] border border-brand/25 bg-brand/[0.055] px-3 py-2.5 text-left hover:border-brand/40 hover:bg-brand/[0.08]"
          >
            <span className="mt-0.5 flex size-7 flex-shrink-0 items-center justify-center rounded-[9px] bg-brand/10 text-brand">
              <KeyRound size={14} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-[14px] font-semibold text-ink">
                先接上你的模型
                <ArrowUpRight size={12} className="text-brand" />
              </span>
              <span className="mt-0.5 block text-[12px] font-normal leading-relaxed text-ink-soft">
                填入任一 OpenAI 兼容服务的 API Key，密钥只保存在本机。
              </span>
            </span>
          </Button>
        )}

        <div className="px-2 text-[12px] font-semibold tracking-[0.2em] text-ink-faint">常用</div>

        <div className="mt-1">
          {SUGGESTIONS.map((suggestion) => (
            <Button
              key={suggestion.title}
              type="button"
              variant="ghost"
              onClick={() => onPick(suggestion.prompt)}
              className="group flex h-auto w-full items-center justify-start gap-3 whitespace-normal rounded-[10px] px-2 py-2.5 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-medium tracking-[0.01em] text-ink">
                  {suggestion.title}
                </span>
                <span className="mt-0.5 block text-[13px] font-normal text-ink-faint">
                  {suggestion.hint}
                </span>
              </span>
              <span className="flex-shrink-0 text-[17px] leading-none text-ink-faint/70 transition group-hover:translate-x-0.5 group-hover:text-brand">
                ›
              </span>
            </Button>
          ))}
        </div>

        <div className="mt-3 flex items-center gap-1.5 px-2 text-[12px] text-ink-faint">
          <ShieldCheck size={11} className="flex-shrink-0" />
          普通读取和页面操作免确认；高风险动作会先确认
        </div>
      </div>
    </div>
  );
}
