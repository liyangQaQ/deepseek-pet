# DeepSeekPet

一个基于 **Electron + React 19 + TypeScript + Vite** 打造的 Windows AI 桌面伙伴应用，采用**无边框透明桌宠窗 + 独立聊天窗**的双窗口架构，集成 **DeepSeek 对话与可选联网搜索、双路径长期记忆、Token 上下文预算管理、离线本地语音转写（faster-whisper）** 以及严格的 **Electron 进程沙盒安全边界**。

<p align="center">
  <img src="resources/transparent/normal.png" width="120" alt="normal" />
  <img src="resources/transparent/happy.png" width="120" alt="happy" />
  <img src="resources/transparent/tired.png" width="120" alt="tired" />
  <img src="resources/transparent/sleep.png" width="120" alt="sleep" />
  <img src="resources/transparent/angry.png" width="120" alt="angry" />
</p>

---

## 核心亮点

- **桌宠交互与五态动画**：无边框透明桌宠支持 20%–140% 无级缩放、60fps 自定义拖拽（含 Windows DPI 累计误差修正）、Alpha 通道可见区域点击判定与五态状态机（`normal / happy / tired / sleep / angry`），支持自定义全局快捷键（冲突自动回滚）与系统托盘控制。
- **双路径长期记忆系统**：结合“本地保守规则即时提取 + 后台模型异步合批语义整理”，支持版本演进、冲突保护与**删除抑制哈希**（删除记忆后阻止旧原话重新生成，并同步筛除历史上下文）。
- **上下文窗口与 Token 预算引擎**：基于字符权重估算并结合 API 真实 `usage.prompt_tokens` 动态校正系数；达到阈值自动执行带原消息 UUID/sequence 核验的本地有损摘录，原始聊天以 JSONL 独立归档、原子落盘，支持派生状态损坏后的无损重建。
- **离线本地语音输入（faster-whisper）**：通过 `getUserMedia` + `MediaRecorder` 采集音频，经具名 IPC 内存/管道直传主进程 Python 子进程，调用本地离线 `faster-whisper`（CPU INT8）完成中文转写并追加至草稿；音频零落盘、不上传第三方，支持取消杀进程与迟到结果隔离。
- **安全边界与进程隔离**：双窗口严格启用 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` 与 CSP；Preload 仅暴露最小权限具名 `window.api`，主进程校验发送窗口、主框架与精确 URL；API Key 经 `safeStorage` 绑定 API Origin 加密存储，不回显。
- **工程化与 AI 辅助研发规范**：内置 `AGENTS.md`、模块边界地图与 `npm run check` 一键门禁（无缓存零警告 ESLint + Node/Web 双端 TypeScript 检查 + 127 项 Node 单元测试 + 架构通道边界测试 + 隔离 Electron 冒烟测试）。

---

## 系统架构

```mermaid
flowchart LR
  subgraph Renderer["Renderer 渲染进程（sandbox: true / React 19 + TS）"]
    Pet["桌宠透明窗<br/>五态动画 / Alpha 命中 / 缩放"]
    Chat["独立聊天与设置窗<br/>Markdown / 草稿 / 录音采集"]
  end

  Preload["Preload 桥接层<br/>最小权限具名 window.api"]

  subgraph Main["Main 主进程（唯一组装点 / IPC 校验）"]
    Core["Chat / DeepSeek API / 可选联网搜索"]
    Mem["长期记忆（本地规则 + 后台语义整理）<br/>Token 预算与摘录引擎"]
    Sec["safeStorage 加密凭证 / 全局快捷键 / PetDrag"]
    Store["原子写盘（JSONL 原始归档 + JSON 派生状态）"]
  end

  Py["本地 Python Worker<br/>离线 faster-whisper（INT8 CPU）"]

  Pet <--> Preload
  Chat <--> Preload
  Preload <-->|具名 IPC + 来源/URL 校验| Main
  Core <--> Mem
  Mem <--> Store
  Main <-->|内存/管道直传，音频零落盘| Py
```

---

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| 桌面端与前端 | Electron 44、React 19、TypeScript 5.9、Vite 8（`electron-vite`） |
| 音频与离线语音 | HTML5 `getUserMedia` / `MediaRecorder`、Node 子进程、Python + `faster-whisper`（PyAV） |
| AI 与持久化 | DeepSeek Chat / Search API、本地规则 + 异步语义记忆、JSONL 归档与原子写盘 |
| 安全与工程质量 | `safeStorage`、Electron Sandbox / CSP、ESLint 9、Node Test Runner（127 项单测） |

---

## 快速启动与验证

```powershell
# 1. 安装依赖（处理 Electron 与原生依赖）
npm ci

# 2. 启动开发环境
npm run dev

# 3. 运行全量质量检查（零警告 Lint + 127 项单元测试 + 双端类型检查 + 三进程构建）
npm run check

# 4. 可选：首次准备离线语音 Python 环境与 faster-whisper 模型
npm run speech:setup
```

> **Windows 环境排查提示**：
> - 若启动前托盘已有旧实例，请先从托盘退出，避免单实例锁唤出旧进程。`npm start` 用于预览已有构建。
> - 若 `npm run dev` 报 `Cannot read properties of undefined (reading 'isPackaged')`，说明终端存在 `ELECTRON_RUN_AS_NODE=1`；启动脚本已自动清理，必要时可手动执行 `Remove-Item Env:ELECTRON_RUN_AS_NODE`。
> - 若 `node_modules/electron/dist` 被开发工具继承为 Windows Low 完整性标签导致无法写入 AppData 或渲染进程异常，先用 `icacls node_modules/electron/dist` 确认，仅在包含 Low Mandatory Level 时执行：
>   ```powershell
>   icacls node_modules/electron/dist /setintegritylevel "(OI)(CI)Medium" /T /C
>   ```

---

## 使用说明与设计约束

- **快捷键与窗口**：默认 `Ctrl+Shift+Space` 显示/隐藏桌宠、`Ctrl+Shift+F9` 开始/停止语音输入（可在设置自定义）；关闭聊天窗仅隐藏，托盘提供恢复与退出。
- **桌宠互动**：空闲 1 分钟切换 `tired`，2 分钟切换 `sleep`，点击/拖动/聊天操作唤醒（悬停不唤醒）；角色可见区 3 秒内点击 5 次触发 `angry`（显示 4 秒，冷却 15 秒）；隐藏期间暂停休眠计时。
- **数据与隐私**：原始对话持久保存在本地，API Key 由主进程加密保存且不回显；联网搜索需主动开启；后台语义记忆可在「设置 → 隐私与数据」中随时暂停或清除（清除记忆不删除原始聊天）。
- **离线语音**：启动时不录音，按快捷键或点击麦克风开始、再次操作结束并本地转写，结果仅追加至草稿（不自动发送或朗读），不依赖在线语音服务。

---

## 项目文档导航

| 文档 | 维护范围 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | 长期工程规则、任务范围与验证约定 |
| [Agent 工作流](docs/AGENT_WORKFLOW.md) | AI 协作开工检查、模块阅读范围、验证矩阵与交接模板 |
| [模块地图](docs/MODULES.md) | 功能分区、路径所有权、依赖方向与 IPC / 数据归属 |
| [系统架构](docs/ARCHITECTURE.md) | 进程职责、安全边界、图片素材处理与状态机规则 |
| [当前交接](docs/PROJECT_HANDOFF.md) | 最新检查结果、遗留边界与下一步计划 |
| [会话管理](docs/CONVERSATIONS.md) | 原始历史、主会话、迁移与删除语义 |
| [长期记忆](docs/MEMORY.md) | 本地提取、后台语义整理、存储位置与隐私保护 |
| [上下文系统](docs/CONTEXT_SYSTEM.md) | Token 预算、本地摘录、统计与故障恢复 |
| [角色与回答](docs/ROLE_SETTINGS.md) | 角色配置、回答长度与显示边界 |
| [联网搜索](docs/WEB_SEARCH.md) | 搜索交互与失败契约 |
| [离线语音](docs/speech.md) | 录音输入、快捷键与本地 `faster-whisper` 识别 |
