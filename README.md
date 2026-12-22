# Task · AI 个人事项清单与电脑版 DSH 远程协同 App

一款**本地优先（Local-First）**、Google Material 3 Expressive 风格的 Android 个人事项与 AI 协同软件。

把零碎文字、聊天记录、微信/相册截图一股脑扔进来，由多模态 AI 自动提炼成结构化日程与待办，按系统时钟精准弹窗提醒；内置 **DeepSeek 助手** 与 **Windows 电脑版 DeepSeek Harness (`dsh`)** 双通道对话，手机出门在外（4G/5G）也能远程指挥电脑查网页、理文件、跑脚本并自动把结果回写到手机清单。

---

## 核心特性

- **极简清晰的事项首页 & 原生日历**
  - 按**自然日**清晰分组（今天 / 近 3 天 / 未来事项 / 待办清单 / 已完成），自动高亮时间、地点与一句话摘要。
  - 原生质感月视图日历：数字下方色块/微条指示日程、待办、逾期与完成态，点选日期即看当日议程与快速新建。
  - 支持 Android 系统分享菜单：在微信、相册、浏览器点「分享 → Task」，直接带图/带文进入 AI 整理。
- **系统时钟级精准提醒（Android `AlarmClock`）**
  - 原生调用 `AlarmManager.setAlarmClock` 对齐手机系统时钟，绕过 Doze 休眠批处理，支持开机/改时区自动重排，点击通知直达对应事项详情。
  - 设置页提供**点击即弹**与 **5 秒精准闹钟测试**，一键诊断通知与精确闹钟权限。
- **双通道旗舰级 AI 对话（内置 DS + 电脑 DSH）**
  - **内置 DS**：支持实时联网搜索与网页直读；凡涉及新增/修改/删除事项或给电脑派单，均通过**交互式确认执行卡片**先由你审批再执行。
  - **电脑版 DSH**：直连免费 Cloudflare Quick Tunnel（无冷却实时交互）+ GitHub Private Gist 跨网信箱兜底，支持一键快捷指令、附件回传与**随时一键终止任务**（Windows 进程树 `taskkill /T /F` 强杀）。
  - 完整 Markdown 渲染（标题/列表/引用/一键复制代码块）、图片灯箱预览、深浅双主题（跟随系统或手动切换）。
- **隐私与数据安全**
  - 所有事项、聊天记录与配置全部存在手机本地 IndexedDB，无强制云端账号，支持 JSON 一键导入/导出备份。

---

## 项目结构

```text
├── packages/shared       # 共享领域模型（Item/Intake/PendingReview/Dispatch/Chat）、分桶算法与 AI 协议
├── apps/mobile           # React 19 + Vite 6 + Capacitor 7 Android App（含 Kotlin 分享/精准闹钟原生插件）
├── apps/pc-bridge        # Windows 电脑版 DSH 桥接守护进程（直连隧道 + Gist/HTTP 轮询 + 托盘图标 + 开机自启）
├── apps/mailbox          # 【可选】自建 HTTP 中转信箱服务端（支持 Cloudflare Workers / Node / 云函数）
├── 电脑桥接助手.bat        # Windows 一体化脚本（启动直连桥接 / 查看手机配对码 / 安装开机自启）
└── .github/workflows     # GitHub Actions 云端自动构建 Android APK
```

### 关于 `apps/mailbox`（可选自建中转服务端）
**绝大多数个人用户不需要部署 `apps/mailbox`。**

电脑桥接（`apps/pc-bridge`）默认支持**零服务器免费方案**：
1. 手机和电脑在跨网（4G/5G）环境下，通过你自己的 **GitHub 私有 Gist** 做信箱索引，并由桥接自动拉起免费 **Cloudflare Quick Tunnel** 建立直连通道（聊天、派单、终止任务均无冷却秒达）。
2. 只有在你**不想依赖 GitHub Gist**，或者希望把中转信箱部署到**自己的域名 / Cloudflare Workers / 国内云服务器（阿里云 FC、腾讯云 SCF、VPS）** 时，才需要用到 `apps/mailbox`。

---

## 快速上手

### 1. 获取 Android APK（无需本机安装 Android SDK）
- **方式 A（推荐 · 云端自动构建）**：Fork 本仓库后，在 GitHub 仓库的 **Actions → Build Android APK** 页面触发构建，完成后直接下载 Artifacts 里的 `Task-android-apk` 安装到 Android 手机即可。
- **方式 B（本机离线构建）**：安装 Node.js 22、JDK 21 与 Android SDK 后执行：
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
2. 进入 **设置 → 通知与精准提醒**：点「立即弹出通知」与「5 秒精准闹钟测试」，并按提示放行系统的横幅通知与精确闹钟权限。

### 3. 连接 Windows 电脑版 DSH（可选，出门 4G/5G 遥控电脑）
确保电脑已安装 Node.js 22+ 与 `DeepSeek Harness (dsh)`，并在项目根目录双击运行 **`电脑桥接助手.bat`**：
1. 选择 **`[1]` 启动电脑 DSH 桥接**：程序以直连免代理模式运行，右下角托盘出现状态绿点，自动在 `~/.shixiang-bridge/config.json` 生成配置（也可配置 GitHub Gist 实现零服务器跨网连接）。
2. 选择 **`[2]` 查看手机配对码**：复制输出的配对 JSON，在手机 **Task → 设置 → 电脑版 DSH 连接** 粘贴导入即可。
3. 如需开机后台常驻（无黑框窗口），选择 **`[3]` 注册 Windows 开机静默自启**。

> **代理软件提示（如 Clash Verge / TUN 模式）**：`电脑桥接助手.bat` 启动桥接时已自动清空进程级代理环境变量；若开启了系统级 TUN 接管，建议将 `dsh` / `cloudflared` / `api.deepseek.com` 加入 `DIRECT` 直连规则，避免隧道或接口波动。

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
npm test            # 运行 shared 与 mailbox 单元测试
```

## License

[MIT](./LICENSE)
