# Task · 本地优先 AI 事项清单与 Windows 电脑版 DSH 远程协同系统

> **一句话定位**：这是一个 **Android 本地优先（Local-First）个人事项管理 App + Windows 电脑版 DeepSeek Harness (`dsh`) 零服务器跨网桥接系统**（TypeScript Monorepo）。
>
> 它解决两个核心场景：
> 1. **随手扔进来就能自动整理并准点提醒**：把零碎文字、微信/相册截图直接分享或发给 App，内置多模态 AI 提炼为结构化**日程（Event）**与**待办（Task）**，存入手机本地 IndexedDB，并调用 Android 原生 `AlarmManager.setAlarmClock` 按系统时钟精准弹窗提醒。
> 2. **出门在外（4G/5G）也能用手机指挥家里 Windows 电脑干活并自动回写结果**：通过免费 **Cloudflare Quick Tunnel 直连隧道 + GitHub 私有 Gist 跨网信箱**（无需公网 IP、无需购买服务器），把手机上的对话/派单送达电脑端 `dsh` 执行（查网页、理文件、跑脚本），执行完通过结构化 JSON 协议自动把结果和新增事项同步回手机首页。

---

## 📦 成品软件直接下载（开箱即用）

本仓库**不仅包含完整源码，还直接提供现成可安装的成品软件**（为避免二进制大文件污染 Git 历史，APK 通过 **GitHub Releases** 发布而非直接堆在源码树里）：

| 端侧 | 成品形态 | 获取方式 | 说明 |
| :--- | :--- | :--- | :--- |
| **Android 手机端（Task App）** | 已打包好的 `.apk` 安装包 | 👉 **[前往 Releases 下载最新 APK](https://github.com/leike70/Task/releases/latest)** | 手机装上即用：AI 图文整理、原生日历、精准闹钟、内置 DS 对话，**不连电脑也能独立使用** |
| **Windows 电脑端（DSH 桥接）** | 仓库内一键启动助手 | 克隆/下载本仓库，双击根目录 [`电脑桥接助手.bat`](./电脑桥接助手.bat) | 可选组件：与电脑版 `dsh` 打通后，出门 4G/5G 可直接用手机指挥电脑干活并静默托盘常驻 |

> 每次推送到 `main` 分支也会通过 [GitHub Actions (`Build Android APK`)](https://github.com/leike70/Task/actions/workflows/build-android-apk.yml) 自动编译最新测试版 APK 并产出为构建产物（Artifact）。

---

## 系统整体架构与通信拓扑

```mermaid
flowchart TB
    subgraph Phone["Android 手机端 · apps/mobile (React 19 + Capacitor 7 + Kotlin)"]
        UI["首页自然日清单 / 原生月历 / 双通道 AI 对话"]
        Share["MainActivity.kt<br/>系统分享菜单图文接收"]
        Alarm["ExactReminderReceiver.kt<br/>AlarmManager.setAlarmClock 精准闹钟"]
        DB[("IndexedDB<br/>shixiang_flow_db")]
        UI <--> DB
        Share --> UI
        DB --> Alarm
    end

    subgraph LLM["模型 API（手机直连）"]
        DS["DeepSeek / 任意 OpenAI 兼容接口<br/>（多模态整理 + 内置 DS 对话）"]
    end

    subgraph Relay["零服务器跨网通信层（无需公网 IP）"]
        Tunnel["主通道：Cloudflare Quick Tunnel<br/>直连电脑本地 HTTP（零冷却、低延迟）"]
        Gist["兜底信箱：GitHub Private Gist<br/>发布最新隧道地址 + 离线排队"]
        OptMailbox["可选自建：apps/mailbox<br/>Cloudflare Workers / Node HTTP 信箱"]
    end

    subgraph PC["Windows 电脑端 · apps/pc-bridge (Node 22 + 系统托盘)"]
        Bridge["poller.ts + tunnel.ts<br/>收单 / 心跳 / 取消任务"]
        Runner["dsh-runner.ts<br/>调用 dsh --profile headless --json"]
        DSH["本地 DeepSeek Harness (dsh)<br/>联网网页 / 读写文件 / 运行脚本"]
        Bridge --> Runner --> DSH
    end

    UI <-->|"HTTPS 直连"| DS
    UI <-->|"优先直连（秒达 & 急停）"| Tunnel <--> Bridge
    UI <-->|"获取隧道地址 / 离线兜底"| Gist <--> Bridge
    UI -.->|"仅自建模式"| OptMailbox -.-> Bridge
```

---

## 五大核心实现流程（源码级拆解）

### 流程 1：随手投递 & 多模态 AI 结构化入库
1. **多入口收集**：
   - 应用内点底部「投递事项」打开 `CaptureSheet.tsx`，支持输入文字、粘贴、选多张图片（前端 `compressImageFile` 自动压缩）。
   - 系统级分享：Android 原生 `MainActivity.kt` 监听 `ACTION_SEND` / `ACTION_SEND_MULTIPLE`，将微信/相册/浏览器分享过来的文本和图片（缩放到 ≤1440px JPEG Base64）暂存至 `PendingShareStore`，App 启动或切回前台时通过 `WidgetBridgePlugin.consumePendingShare()` 自动拉起投递页。
   - **系统「以其他方式打开 (`ACTION_VIEW`)」直达内置 DS**：在微信/QQ/文件管理器点击图片、PDF、`.docx`/`.xlsx`/`.pptx` 或文本文件选择「用其他应用打开 → Task」，`MainActivity.kt` 原生抽取文档文本或通过 `PdfRenderer` 渲染前 4 页截图，自动切入内置 DS 对话框并预填附件与内容，结合「我的信息」即可直接发问筛选本人相关安排。
2. **结构化解析**：
   - `ai-intake.ts` 读取 `packages/shared/src/intake-prompt.ts` 的提示词，带上手机当前活跃事项摘要与本地时间，调用用户配置的 OpenAI 兼容多模态接口（默认 `deepseek-flash`），并用 `parseIntakeResponse()` 剥离 `<think>` 思考块与 Markdown 代码围栏，提取候选事项数组 `ExtractedItemCandidate[]`。
3. **冲突门控与落库**：
   - `packages/shared/src/classifier.ts` 的 `reconcileCandidates()` 负责把关：
     - **高置信度新事项**：直接自动写入 `items` 并存入本地 IndexedDB（`shixiang_flow_db`）。
     - **时间模糊 / 疑似重复 / 修改已有事项**：不盲目覆盖，进入 `PendingReviewPanel.tsx` 待确认队列，由用户一键采纳或忽略。

### 流程 2：自然日分桶、原生日历与系统时钟级精准闹钟
1. **按自然日分桶（而非滚动 24/72 小时）**：
   - `classifier.ts` 的 `getCalendarDayDiff()` 与 `classifyItemBucket()` 按本地日历零点计算天数差，将活跃事项精确分为：`overdue`（逾期）/ `urgent`（今天及未来 3 个自然日）/ `future`（3 天后或无日期）/ `completed`（已完成）。
   - `HomeTimeline.tsx` 与 `CalendarView.tsx` 共用同一份 `items` 状态，日历数字下方的蓝/橙/红/绿色块实时反映当日日程、待办、逾期与完成态。
2. **Android 原生系统时钟精准提醒**：
   - 每次 `items` 或通知配置变化时，`useAppStore.ts` 调用 `native-bridge.ts` 的 `rescheduleLocalReminders()`，按用户设置的提前量（默认 1 天 / 1 小时 / 15 分钟 / 准点）计算精确触发时间戳，通过 `WidgetBridgePlugin.syncExactReminders()` 交给原生层。
   - `ExactReminderReceiver.kt` 持久化提醒列表到 `SharedPreferences`，并使用 Android 最高优先级的 `AlarmManager.setAlarmClock()` 对齐手机系统时间排程（绕过 Doze 省电批处理），同时监听 `BOOT_COMPLETED` / `TIME_SET` / `TIMEZONE_CHANGED` 自动重排。
   - 通知触发时弹出 `PRIORITY_MAX` + `CATEGORY_ALARM` 横幅，点击通知通过 `PendingShareStore.pendingNotificationItemId` 直达对应事项详情页。
   - 设置页提供「立即弹出通知」与「5 秒精准闹钟测试」（对齐 Android `AlarmManager` 5 秒最低触发下限）及系统通知/精确闹钟权限一键诊断与跳转。

### 流程 3：内置 DS 对话 + 工具调用与人工审批闭环
1. **双通道设计**：`ChatView.tsx` 顶部切换「内置 DS」与「电脑 DSH」，支持完整 Markdown 渲染（标题、列表、引用、一键复制代码块）、聊天图片灯箱预览、自适应多行输入与 IME 防误触回车。
2. **内置 DS 的分级权限工具循环（`ai-chat.ts`）与个人档案注入**：
   - **「我的信息」自动上下文**：在「设置 → 我的信息」填写姓名、学号与学院/班级/分组等补充信息（仅存本机），自动注入到内置 DS 与 AI 整理提示词中，分析通知/课表/考场名单时可直接定位与你相关的条目。
   - **只读工具自动执行**：`web_search`（DuckDuckGo 实时联网搜索）、`open_webpage`（通过 Jina Reader / 直连读取网页正文）、`query_school_info`（经 `pc-bridge` 直连查询本机岱宗盒子 `dzhz :server` 课表/考试/思源作业/成绩/通知/空教室）自动执行并返回结果摘要胶囊。
   - **写操作与派单强制人工确认（Human-in-the-Loop）**：当 DS 调用 `create_item`、`update_item`、`delete_item` 或 `dispatch_to_pc_dsh` 时，代码**绝不直接落库或发单**，而是生成 `DsPendingAction` 确认卡片附在回复气泡底部，直到用户点击「确认执行」才通过 `useAppStore.approveDsAction()` 真正执行。
   - **随时终止**：内置 DS 通过 `AbortController` 立即中断 HTTP 请求；电脑 DSH 则走取消接口终止远端进程。

### 流程 4：手机 ↔ Windows 电脑版 DSH 跨网零服务器协同（核心机制）
整套远程联动完全不依赖 ToDesk 或付费服务器，核心都在 `apps/pc-bridge`：

1. **双通道通信（自愈直连隧道优先 + 私有 Gist 兜底）**：
   - **主通道（自愈直连无冷却）**：`tunnel.ts` 在电脑本地启动鉴权 HTTP 服务，并托管 `cloudflared`（通过本机 `--metrics` `/ready` 探活、断线自动退避重连与系统休眠唤醒恢复），将最新公网 HTTPS 地址同步给手机。手机端发消息、拉进度、急停任务以及校园教务代理（`/api/school/*`）全部走该直连通道，零 GitHub API 限流。
   - **可选校园教务联动（零手机后台耗电）**：`dzhz.ts` 将本机独立运行的开源 [岱宗盒子 `dzhz :server`](https://github.com/xjtu-dzhz/dzhz)（`127.0.0.1:8123`，独立进程隔离以保持本仓库 MIT 协议清洁）安全代理至手机端；支持手机端登录/MFA 验证、一键同步考试与思源学堂作业 DDL 进首页并自动绑定原生闹钟，仅在手动点击或打开 App 距上次超过 6 小时时同步，无手机后台轮询耗电。
   - **兜底信箱（免服务器跨网）**：`poller.ts` 支持 `gist`（GitHub 私有 Gist）和 `http`（本地/自建 `apps/mailbox`）两种模式。Gist 模式下自动限频（轮询 ≥10s、心跳 ≥10min）以防触发 GitHub API 限流，主要负责**首次发现隧道地址**以及**电脑离线时排队暂存任务**。
2. **电脑端调用本地 `dsh` 执行（`dsh-runner.ts`）**：
   - 收到派单后，先将手机传来的附件图片解码落盘到 `~/.shixiang-bridge/attachments/`。
   - 拼接 `packages/shared/src/dsh-protocol.ts` 的执行提示词（包含当前事项列表、附件路径、权限说明及结构化回写要求）。
   - 子进程调用 `dsh.cmd --profile headless --json --patch dsh-bridge.patch.yml`（启用本地凭据与网页抓取能力，支持 `--resume <sessionId>` 多轮上下文续聊）。
   - **可靠急停**：手机点击「终止任务」→ 调 `POST /api/dispatches/:id/cancel` → `AbortSignal` 触发 Windows `taskkill /PID <pid> /T /F` 整棵进程树强杀，并锁定状态防止旧输出覆盖 `cancelled`。
3. **结构化回写手机首页（`dsh-protocol.ts`）**：
   - 提示词要求 `dsh` 在回复末尾附带 ```` ```shixiang-result-json ```` 代码块（包含 `summary`、`artifacts` 电脑文件路径、`extractedChanges` 新增/更新事项）。
   - `parseDshExecutionResult()` 解析该 JSON 并写回派单结果；手机端拉取到完成状态后，自动将 `extractedChanges` 走 `reconcileCandidates()` 合并进首页事项列表，并把 `artifacts` 渲染为可一键复制路径的卡片。
4. **直连防代理干扰 & 静默驻留**：
   - `apps/pc-bridge/src/index.ts` 启动时默认清除进程级 `HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`（可用 `BRIDGE_USE_PROXY=1` 覆写），配合根目录 `电脑桥接助手.bat` 与 `tray.ts`（PowerShell WinForms 系统托盘绿点）及 `install-startup.ps1`（生成 UTF-16 LE `TaskDshBridge.vbs` 写入 Windows Startup 目录）实现开机无黑框静默常驻。

### 流程 5：Android 原生构建、返回手势与升级保数据约束
- **自动化原生注入（`apps/mobile/scripts/sync-android-native.mjs`）**：
  - `apps/mobile/android/` 不入 Git 仓库；无论是本地还是 GitHub Actions，执行 `npx cap add android && npx cap sync android && node scripts/sync-android-native.mjs` 即可自动完成：复制 Kotlin 源码、替换谷歌简约风自适应矢量/多分辨率图标、同步桌面应用名 `Task`、启用 Kotlin 2.0 + JDK 21、注入系统分享 `intent-filter` 与 `ExactReminderReceiver` 权限。
- **原生返回手势**：`App.tsx` 监听 `@capacitor/app` 的 `backButton` 事件——逐层关闭弹窗/详情页 → 切回首页 → 首页 2 秒内双划返回调用 `CapApp.exitApp()` 退出。
- **升级保数据硬约束**：任何二次开发请**保持 `applicationId = "com.shixiang.flow"`、签名 keystore 与 IndexedDB 库名 `shixiang_flow_db` 不变**，即可覆盖安装新版 APK 而不丢失手机内既有事项与聊天记录。

---

## 目录结构与核心文件索引

```text
├── packages/shared/src/
│   ├── types.ts                # 全仓领域模型（Item / Intake / PendingReview / DispatchRecord / ChatMessage / DsPendingAction）
│   ├── classifier.ts           # 自然日分桶（classifyItemBucket）与候选事项去重/冲突门控（reconcileCandidates）
│   ├── intake-prompt.ts        # 多模态 AI 整理提示词与 JSON 容错解析器
│   └── dsh-protocol.ts         # 电脑版 DSH 执行提示词构造与 shixiang-result-json 回写解析协议
├── apps/mobile/
│   ├── src/App.tsx             # 3-Tab 主框架（事项/日历/AI对话）、全局弹窗与 Android 双划返回退出
│   ├── src/store/useAppStore.ts# 全量状态机、IndexedDB 持久化、派单轮询、DS 审批执行与取消逻辑
│   ├── src/lib/ai-intake.ts    # 多模态图文压缩与 OpenAI 兼容整理请求
│   ├── src/lib/ai-chat.ts      # 内置 DS 多轮工具调用引擎（联网/读网页自动跑，改清单/派单生成审批卡片）
│   ├── src/lib/mailbox.ts      # 手机端跨网客户端（直连隧道优先 → GitHub Gist / HTTP Mailbox 兜底）
│   ├── src/lib/native-bridge.ts# Capacitor 原生桥接封装（精准闹钟同步、系统时钟、系统分享、震动反馈）
│   ├── src/components/         # Header / HomeTimeline / CalendarView / ChatView / CaptureSheet / ItemDetailSheet / SettingsSheet / DispatchCenterSheet
│   ├── android-native/         # Kotlin 原生插件（MainActivity / WidgetBridgePlugin / ExactReminderReceiver）与谷歌风矢量/PNG 图标
│   └── scripts/sync-android-native.mjs  # Capacitor Android 工程自动注入脚本
├── apps/pc-bridge/
│   ├── src/index.ts            # CLI 入口（start / setup-gist / pair）、PID 单实例锁与去代理直连初始化
│   ├── src/config.ts           # ~/.shixiang-bridge/config.json 配置与日志管理
│   ├── src/tunnel.ts           # 本地鉴权 HTTP 服务、/api/school/* 代理与 cloudflared 自愈看门狗
│   ├── src/dzhz.ts             # 本机岱宗盒子 dzhz :server (127.0.0.1:8123) 独立进程客户端
│   ├── src/poller.ts           # Gist / HTTP 信箱轮询、心跳上报、休眠恢复与取消状态同步
│   ├── src/dsh-runner.ts       # 本地 dsh --profile headless --json 调用与 Windows 进程树强杀
│   ├── src/tray.ts             # Windows 右下角轻量托盘状态图标
│   ├── dsh-bridge.patch.yml    # DSH headless profile 补丁（启用凭据服务与网页抓取）
│   ├── scripts/install-startup.ps1  # Windows 开机静默自启安装/卸载脚本（Unicode VBS + 直连）
│   └── scripts/setup-dzhz.ps1       # 一键拉取/启动本机岱宗盒子 dzhz :server 并写入桥接配置
├── apps/mailbox/               # 【可选】自建 HTTP 中转信箱（Cloudflare Workers / Node / 云函数）
│   ├── src/core.ts             # 统一 REST 逻辑（派单/认领/更新/取消/心跳，含防过期覆盖锁）
│   ├── src/worker.ts           # Cloudflare Workers KV 适配器
│   └── src/node-server.ts      # 独立 Node.js JSON 文件存储服务
├── 电脑桥接助手.bat             # Windows 一体化启动脚本（[1] 直连启动 / [2] 配对码 / [3] 开机自启 / [4] 岱宗盒子校园接口）
└── .github/workflows/build-android-apk.yml  # GitHub Actions 云端自动构建 Android APK
```

### 关于 `apps/mailbox`（可选自建中转服务端）
**绝大多数个人用户不需要部署 `apps/mailbox`。**
- 默认推荐**零服务器免费方案**：在电脑端运行一次 `node apps/pc-bridge/src/index.ts setup-gist` 创建私有 Gist，启动桥接后会自动叠加免费 Cloudflare Quick Tunnel 实现 4G/5G 实时直连。
- 只有在你**不想用 GitHub Gist**，或希望把中转信箱部署到**自有域名 / Cloudflare Workers / 国内云服务器（阿里云 FC、腾讯云 SCF、VPS）** 时，才需要部署 `apps/mailbox`。

---

## 快速上手

### 1. 获取 Android 成品软件（Task APK，无需本机安装 Android SDK）
- **方式 A（最简单 · 直接下载成品安装包）**：打开本仓库右侧 **[Releases 页面](https://github.com/leike70/Task/releases/latest)**，直接下载最新 `.apk` 传到安卓手机安装即可。
- **方式 B（云端自动构建最新版）**：在 GitHub 仓库的 **Actions → Build Android APK** 下载最新一次构建 Artifacts 里的 `Task-android-apk`（Fork 后二次开发同样自动出包）。
- **方式 C（本机离线源码构建）**：安装 Node.js 22、JDK 21 与 Android SDK 后执行：
  ```powershell
  npm install
  npm run build
  cd apps/mobile
  npx cap add android
  npm run android:sync
  cd android
  .\gradlew.bat assembleDebug
  ```
  产出的 APK 位于 `apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk`。

### 2. 手机端基础配置
1. 打开 **Task** → 右上角 **设置** → **内置模型 API**：填入 DeepSeek（或任意 OpenAI 兼容接口）的 Base URL、API Key 与模型名（默认 `deepseek-flash`）。
2. 进入 **设置 → 通知与精准提醒**：点「立即弹出通知」与「5 秒精准闹钟测试」，并按提示开启系统的横幅通知与精确闹钟权限。

### 3. 连接 Windows 电脑版 DSH（可选，出门 4G/5G 遥控电脑）
确保电脑已安装 Node.js 22+ 与 `DeepSeek Harness (dsh)`：
1. **首次初始化免费跨网 Gist 信箱（推荐）**：登录 `gh auth login` 后在根目录运行：
   ```powershell
   node apps/pc-bridge/src/index.ts setup-gist
   ```
2. **双击根目录 `电脑桥接助手.bat`**：
   - 按 **`1`** 启动电脑 DSH 桥接（直连免代理模式，右下角托盘出现绿点）；
   - 按 **`2`** 查看手机配对码 JSON，复制到手机 **Task → 设置 → 电脑版 DSH 连接** 粘贴导入；
   - 按 **`3`** 注册 Windows 开机静默自启（托盘常驻、无黑框）；
   - 按 **`4`**（可选）一键配置并启动本机岱宗盒子 `dzhz :server` 校园教务接口，再在手机 **设置 → 校园教务（岱宗盒子）** 登录并开启低耗电同步。

> **代理软件提示（如 Clash Verge / TUN 模式）**：桥接启动时已自动清空进程级代理环境变量；若开启了系统级 TUN 接管，建议将 `dsh`、`cloudflared`、`api.deepseek.com` 加入 `DIRECT` 直连规则，避免隧道或接口波动。

### 4. 可选：自建 `apps/mailbox` HTTP 中转信箱
- **Cloudflare Workers 免费层**：
  ```powershell
  cd apps/mailbox
  npx wrangler kv namespace create MAILBOX_KV
  # 将返回的 KV id 填入 apps/mailbox/wrangler.toml
  npx wrangler secret put MAILBOX_TOKEN
  npx wrangler deploy
  ```
- **自有 Node 服务器 / 国内云函数**：设置环境变量 `PORT` 与 `MAILBOX_TOKEN` 后运行 `npm --workspace=@shixiang/mailbox run dev:node`。

---

## 本地开发与校验

```powershell
npm install
npm run build       # 全仓编译（shared / mobile / mailbox / pc-bridge）
npm run typecheck   # 全仓 TypeScript 严格类型检查
npm test            # 运行 shared (5项) 与 mailbox (2项) 单元测试
```

## License

[MIT](./LICENSE)
