// 识别文本的 AI 修正 —— 预留 seam。
//
// 设计取舍（已定，不改）：修正是「送一段文本 → 模型修正 → 返回」的一次性纯转换，
// 与对话 session 无关。所以它不走有状态的 agent Port，而是走一条独立的一次性
// IPC 消息；又因为 AGENTS 规定 UI 不得直接请求模型，真正的模型调用必须落在后台。
//
// 本层只定义注入点与默认实现（直通）。上层 hook 只认 correct 这个签名，将来把
// 后台实现接上时，hook、UI、调用点全部不变。
//
// 接后台时的做法（届时新增，均收敛在 background 侧 + lib/ipc/protocol.ts）：
//   1. protocol.ts 增加一条 UiToBg / BgToUi 消息（如 speech_correct），UI 只发消息，
//      不碰密钥、不直接 fetch；
//   2. background 读 storage 里的修正配置与模型，复用现有 providers 基建调模型；
//   3. 任何失败（未配置 / 网络 / 超时）降级返回原文——修正绝不能阻断输入。

/** 修正器：接收一段已清洗文本，返回修正后文本；须支持 AbortSignal 取消。 */
export type TranscriptCorrector = (text: string, signal?: AbortSignal) => Promise<string>;

/** 默认直通实现：未启用 / 未接入后台时，原样返回，不做任何模型调用。 */
export const passthroughCorrector: TranscriptCorrector = async (text) => text;
