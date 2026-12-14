workspace "Pagehand（页工）" "BYOK、本地优先的 Chrome MV3 侧边栏 Agent。Agent 循环只在后台 Service Worker 中运行；没有自有服务器，页面内容与密钥只发往用户自己配置的模型端点。"

    model {

        user = person "用户" "已登录浏览器的人；给出任务、在高风险动作前授权、查看结果。"

        pagehand = softwareSystem "Pagehand 扩展" "运行在用户浏览器内的 MV3 扩展；不含云端账号、后端服务或遥测。" {

            sidepanel = container "侧边栏 UI" "React 19 + Tailwind + TipTap；输入任务、展示运行过程、交互卡、文件抽屉、设置。" "Chrome side panel"

            background = container "后台 Service Worker" "扩展唯一 Agent 运行时：Agent 循环、模型请求、工具执行、会话读写、IPC 分发、保活。" "WXT + pi-agent-core"

            offscreen = container "离屏文档" "没有界面的 DOM 环境：HTML → Markdown（Readability/Turndown）、截图裁剪缩放、PDF 解析。" "Chrome offscreen document + pdfjs-dist"

            vfsPage = container "文件页" "独立标签页查看会话交付物，支持改名、删除、下载。" "vfs.html + React"

            printPage = container "导出预览页" "把侧边栏生成的正文排成可打印页面，交给浏览器打印对话框存成 PDF。" "print.html"

            permissionPage = container "麦克风授权页" "在普通标签页里完成 getUserMedia 授权，绕开侧边栏里授权气泡不弹出的问题。" "permission.html"

            storageLocal = container "本地配置存储" "模型配置（含 API Key）、授权名单、UI 设置、当前会话指针。" "chrome.storage.local"

            storageSession = container "会话级临时存储" "打印页正文的一次性交接，读完即删。" "chrome.storage.session"

            sessionDb = container "会话数据库" "会话正文与消息、摘要元数据、附件、上下文档归档、会话文件元数据/内容/删除记号。" "IndexedDB · pagehand-sessions"
        }

        llm = softwareSystem "LLM 服务商" "用户自带的 OpenAI 兼容端点；流式补全、思考增量、工具调用。" "External"
        web = softwareSystem "用户已登录的网页" "当前标签页及其子框架；只做只读提取或合成输入，不读密码框。" "External"
        searchEngine = softwareSystem "搜索引擎结果页" "Bing / 百度 / Google / DuckDuckGo 或自定义模板。" "External"
        browserApis = softwareSystem "Chrome 浏览器 API" "标签页、窗口、书签、历史、下载、会话列表、常访问站点；部分能力按需授权。" "External"

        user -> sidepanel "输入任务、回答提问、授权高风险动作、查看结果"
        sidepanel -> background "Port 消息：send / abort / 会话与文件操作 / 交互回执" "chrome.runtime.Port · pagehand.sidepanel"
        sidepanel -> vfsPage "打开文件页" "chrome.tabs.create"
        sidepanel -> printPage "导出 HTML / PDF 预览" "chrome.storage.session 一次性交接"
        sidepanel -> permissionPage "申请麦克风授权" "chrome.tabs.create"

        background -> llm "流式补全与工具调用；Key 由用户提供" "HTTPS · OpenAI-compatible"
        background -> web "注入自包含函数：读 DOM、抓列表、合成点击/输入、执行 JS" "chrome.scripting.executeScript"
        background -> offscreen "HTML→Markdown、截图裁剪、PDF 信息/正文/搜索" "chrome.runtime 消息"
        background -> searchEngine "后台标签页打开结果页并抽取标题/链接/摘要" "chrome.tabs"
        background -> browserApis "白名单内的浏览器数据与动作" "chrome.* API"
        background -> sessionDb "串行写入会话；读取附件、归档与文件" "IndexedDB"
        background -> storageLocal "启动读配置；读写授权与 UI 设置" "chrome.storage.local"

        vfsPage -> sessionDb "直接读写交付文件（files/）" "IndexedDB"
        vfsPage -> background "vfs_mutated：通知侧边栏重拉清单" "chrome.runtime 消息"
        printPage -> storageSession "取走并删除一次性正文" "chrome.storage.session"
        user -> permissionPage "在浏览器弹窗中允许麦克风"
    }

    views {
        systemContext pagehand "系统上下文" {
            include *
            autolayout lr
        }

        container pagehand "容器视图" {
            include *
            autolayout tb
        }

        theme default
    }
}
