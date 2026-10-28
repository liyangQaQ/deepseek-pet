# 模块地图

本文件是**会话入口**：先在这里选一个模块，再只读该模块列出的文件。它是路径所有权和边界说明，不替代 [架构](ARCHITECTURE.md)、[交接](PROJECT_HANDOFF.md) 和各功能深文档。

## 分区原则

- 一个任务只进一个模块；跨模块先拆分，拆不开再说明原因。
- `src/shared` 是唯一的跨进程公共层：类型、白名单、纯规则；不读文件、不联网、不引 Electron/React。
- `src/main/index.ts` 是唯一组装点：窗口、托盘、权限、IPC、生命周期。业务服务不反向 import 它。
- `src/preload` 只暴露具名 `window.api`，不开放通用 IPC、路径或 Node。
- `src/renderer` 只经 `window.api` 访问主进程；不直接引 `src/main`、`electron`、Node API。
- 模块之间只通过 `shared` 类型、主进程服务调用或 IPC 契约协作；不复制同一份状态机。
- 新文件必须能从生产入口走到；`tests/architecture.test.mjs` 会拦截孤立文件和越界 import。

## 一览

| 模块 | 负责 | 主进程 | 共享 | 渲染进程 | 深文档 |
| --- | --- | --- | --- | --- | --- |
| shell | 窗口、托盘、权限、生命周期、设置、快捷键、IPC 组装 | `main/index.ts`、`pet-drag.ts`、`settings.ts`、`shortcuts.ts`、`errors.ts`、`storage.ts` | `pet.ts`、`shortcuts.ts`、`chat-panel.ts`、`window.ts` | `App`、`PetCharacter`、`WindowTitlebar`、`SettingsPanel`、设置类 Hook、`pet/Appearance` | [架构](ARCHITECTURE.md) |
| chat | 模型请求、凭证、角色、回答、消息显示 | `chat.ts`、`deepseek.ts`、`chat-storage.ts`、`chat-redaction.ts` | `chat.ts`、`role.ts`、`personalities.ts` | `ChatWindow`、`ChatPanel`、`ChatSettings`、`RoleSettings`、`MessageContent`、`useChat` | [角色与回答](ROLE_SETTINGS.md) |
| conversations | 会话、分页、归档、主会话、删除 | `conversations.ts`、`conversation-storage.ts` | `conversations.ts` | 由 `useChat` 消费 | [会话](CONVERSATIONS.md) |
| memory | 长期记忆、自动提取、语义增强、记忆 UI | `memory.ts`、`memory-extraction.ts`、`semantic-memory.ts` | `memory.ts` | `useMemories` | [记忆](MEMORY.md) |
| context | 预算、摘录、压缩、用量统计 | `context.ts`、`context-storage.ts` | `context.ts` | `ContextMeter` | [上下文](CONTEXT_SYSTEM.md) |
| search | 官方搜索适配、来源校验与打开 | `search.ts` | `search.ts` | 由 `ChatPanel` 触发 | [搜索](WEB_SEARCH.md) |
| speech | 本地麦克风、录音、转写、语音入口 | `main/speech/local.ts` | `speech.ts` | `audio/*`、`useSpeech` | [语音](speech.md) |

## 依赖方向

```text
main/index.ts（组装、窗口、IPC、生命周期）
  ├─ chat ─→ conversations、memory、context、search
  ├─ speech/local
  ├─ settings、shortcuts、storage、errors
  └─ 通过 IPC ↔ preload ↔ renderer（只经 window.api）

shared（类型/纯规则）
  ↑ 被 main、preload、renderer 单向引用
```

- `chat` 是聊天编排层，可以依赖 conversations/memory/context/search；被依赖模块不要反向 import `chat.ts`。
- `context` 复用 `chat/deepseek.ts` 的提示构建；改提示格式时同时跑 context 和 chat 测试。
- `memory` 的后台语义整理在主进程内调用 `deepseek.ts`，受记忆开关约束；不新增渲染进程网络能力。
- `conversations`、`memory`、`context`、`shortcuts` 共用 `storage.ts` 的原子写和 `errors.ts` 的 `ChatError`，不再从 `chat-storage.ts` 借基础设施。

## shell

负责：Electron 生命周期、单实例、托盘、桌宠/聊天两个窗口、窗口拖动、媒体权限、设置与全局快捷键、IPC 注册和关闭清理。

- 先读：`src/main/index.ts`、`src/preload/index.ts`、`src/preload/index.d.ts`、`src/renderer/src/App.tsx`、`src/main/settings.ts`、`src/main/shortcuts.ts`、[架构](ARCHITECTURE.md)。
- IPC：`pet:*`、`chat:open-panel`/`close-panel`/`panel-*`/`window-control`/`begin-drag`/`end-drag`、`pet:shortcuts-*`、`speech:voice-mode`。
- 数据：`settings.json`、`shortcuts.json`（均在 `userData`）。
- 验收：`npm run test:pet`、`node --test tests/shortcuts.test.mjs`、`node --test tests/architecture.test.mjs`、`npm run build`。
- 不要：把业务逻辑写进 `index.ts`；新增 IPC 不写发送者校验或关闭清理；改窗口安全选项。

## chat

负责：聊天配置与凭证、DeepSeek HTTPS 请求、提示构建、角色/性格/回答长度、模拟回复、消息显示与发送互斥。

- 先读：`src/main/chat.ts`、`src/main/deepseek.ts`、`src/main/chat-storage.ts`、`src/shared/chat.ts`、`src/renderer/src/hooks/useChat.ts`、`src/renderer/src/components/ChatPanel.tsx`、[角色与回答](ROLE_SETTINGS.md)。
- 边界：Key 只在主进程 `safeStorage` 读写，不回显、不进日志、不进前端；请求失败保留原始历史；模拟模式不联网；角色只影响表达，不授予网络/文件/记忆权限。
- IPC：`chat:status`、`chat:configure`、`chat:save-key`、`chat:remove-key`、`chat:send`、`chat:clear`。
- 数据：`chat-settings.json`、`deepseek-credential.bin`。
- 验收：`npm run test:chat`、`node --test tests/chat-history-ui.test.mjs`、`node --test tests/message-content.test.mjs`。
- 不要：在渲染进程读凭证；把搜索逻辑塞进 `chat.ts`；删除失败消息或截断标记。

## conversations

负责：会话创建/选择/删除、主会话规则、消息序列、分页、归档 manifest、旧 `conversations.json` 迁移。

- 先读：`src/main/conversations.ts`、`src/main/conversation-storage.ts`、`src/shared/conversations.ts`、[会话](CONVERSATIONS.md)。
- 边界：只有 `chat.ts` 调用；原始消息不改写；读取/迁移失败保留原文件；删除会话不删除长期记忆。
- IPC：`chat:conversations`、`chat:history-page`、`chat:create-conversation`、`chat:select-conversation`、`chat:delete-conversation`。
- 数据：`conversation-manifest.json`、`conversation-history/`。
- 验收：`npm run test:chat` 中的会话、分页、归档、删除用例。
- 不要：把 UI 分页状态放进存储；在归档里保存未提交的半条消息。

## memory

负责：本地记忆提取、保存/编辑/删除、删除抑制、检索、后台语义增强、记忆 UI 状态。

- 先读：`src/main/memory.ts`、`src/main/memory-extraction.ts`、`src/main/semantic-memory.ts`、`src/shared/memory.ts`、`src/renderer/src/hooks/useMemories.ts`、[记忆](MEMORY.md)。
- 边界：默认自动整理会产生额外 API 用量；暂停状态必须保留；敏感信息不写入；后台结果不能复活已删除记忆；记忆文件损坏时失败关闭，不能覆盖原文件。
- IPC：`memory:status`、`memory:save`、`memory:enable`、`memory:delete`、`memory:clear`、`memory:propose`。
- 数据：`memories.json`、`memory-semantic.json`。
- 验收：`npm run test:chat` 的记忆用例；按需 `npm run test:memory:smoke`、`npm run test:semantic:smoke`。
- 不要：把记忆写权限交给角色或渲染进程；用模型输出直接覆盖人工记忆。

## context

负责：token 预算、系统提示/历史组装、摘录压缩、用量统计、上下文预览。

- 先读：`src/main/context.ts`、`src/main/context-storage.ts`、`src/shared/context.ts`、`src/renderer/src/components/ContextMeter.tsx`、[上下文](CONTEXT_SYSTEM.md)。
- 边界：摘要可重建，不替代原始历史；预览不写盘；压缩失败不发送请求；统计失败不能撤销已收到的回复。
- IPC：`chat:context-status`、`chat:rebuild-context`。
- 数据：`context-state.json`。
- 验收：`npm run test:chat` 的上下文/压缩用例；按需 `npm run test:context:smoke`。
- 不要：把预算常量散落在组件里；在渲染进程计算真实 token 用量。

## search

负责：官方 DeepSeek 搜索适配、查询提取、来源校验、失败契约。

- 先读：`src/main/search.ts`、`src/shared/search.ts`、[搜索](WEB_SEARCH.md)。
- 边界：只有用户显式勾选才搜索；失败不得静默转普通模型回答；只允许官方 origin；来源只接受可打开的 HTTPS 网页。
- IPC：作为 `chat:send` 的参数；打开来源用 `chat:open-source`。
- 数据：搜索证据随消息保存在会话归档中，不单独建文件。
- 验收：`npm run test:chat` 的搜索用例。
- 不要：把搜索加到普通聊天；把上游错误正文或密钥写进日志。

## speech

负责：聊天窗口麦克风录音、本地 faster-whisper 转写、语音快捷键、草稿追加、取消与资源释放。

- 先读：`src/main/speech/local.ts`、`src/renderer/src/audio/MicrophoneAudioController.ts`、`SpeechSession.ts`、`LocalSpeechProvider.ts`、`src/renderer/src/hooks/useSpeech.ts`、`src/shared/speech.ts`、[语音](speech.md)。
- 边界：只追加草稿，不自动发送、不朗读、不上传；录音只走聊天主框架；取消必须终止 worker 并隔离迟到结果；不新增在线 STT 或语音 SDK。
- IPC：`speech:local-transcribe`、`speech:local-cancel`、`speech:voice-mode`、`chat:toggle-voice`、`chat:panel-command`。
- 数据：`userData/speech-runtime/`（Python 环境与模型），不进仓库和安装包。
- 验收：`npm run test:speech`、`node --test tests/local-speech.test.mjs`；真实设备/模型按需 `npm run test:speech:local`。
- 不要：把录音写磁盘或日志；在本地识别失败时自动切在线服务。

## 数据文件归属

| 路径（`app.getPath('userData')` 下） | 模块 | 说明 |
| --- | --- | --- |
| `settings.json` | shell | 桌宠大小、动画、旧字段兼容 |
| `shortcuts.json` | shell | 两个全局快捷键 |
| `chat-settings.json` | chat | 地址、模型、角色、模拟开关 |
| `deepseek-credential.bin` | chat | 加密 Key，绑定 API origin |
| `conversation-manifest.json`、`conversation-history/` | conversations | 会话归档与 manifest |
| `memories.json`、`memory-semantic.json` | memory | 长期记忆与语义进度 |
| `context-state.json` | context | 可重建的摘要与统计 |
| `speech-runtime/` | speech | Python venv 与本地模型 |

删除、迁移或清理数据前先确认归属；不要用“清理旧代码”的理由碰用户运行数据。

## 维护本文件

- 新增模块：补一览和详情，确保生产入口可达，跑 `node --test tests/architecture.test.mjs`。
- 移动/重命名：同步更新本文件、深文档、`tests/*.mjs` 的加载路径和 IPC 清理列表。
- 边界变化：先更新本文件，再改代码；架构测试失败时按报错修 import，不要绕过。
- 本文件只维护模块职责和路径；执行结果、测试数量、遗留问题只写在 [交接](PROJECT_HANDOFF.md)。
