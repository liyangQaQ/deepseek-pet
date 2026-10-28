# DeepSeekPet

Windows Electron 桌宠，使用 React 和 TypeScript。桌宠与聊天是独立窗口，提供文字聊天、角色设置、原始历史和长期记忆。

新会话先读 [Agent 工作流](docs/AGENT_WORKFLOW.md) 和 [模块地图](docs/MODULES.md)：先选一个模块，再只读该模块列出的文件。

## 开发与检查

```powershell
npm ci
npm run dev
```

安装会处理 Electron 和原生依赖，已有依赖无需重复安装。启动前从托盘退出旧进程，避免单实例锁唤出旧版本。`npm start` 只预览已有构建。

如果 `npm run dev` 立刻退出并报 `Cannot read properties of undefined (reading 'isPackaged')`，说明终端设置了 `ELECTRON_RUN_AS_NODE=1`，Electron 被当成 Node 运行。`dev` / `start` 已由 `scripts/run-electron-vite.cjs` 清除该变量；若仍失败，可在当前终端执行 `Remove-Item Env:ELECTRON_RUN_AS_NODE` 后重试。

如果在 `starting electron app...` 后退出，先检查托盘是否已有本项目实例，再看 `[deepseek-pet]` 启动日志。出现“锁文件无法创建：拒绝访问”并不代表已有进程；`0x80000003` 也不能单凭退出码判断为 GPU 故障。

Windows 工作目录可能被开发工具设置为 Low 完整性，Electron 及其 DLL 继承后会导致主进程无法写入 AppData、沙盒渲染进程崩溃。先在项目根目录用 `icacls node_modules/electron/dist` 检查；**仅在确认包含 Low Mandatory Level 时**，将本项目 Electron 运行目录恢复为正常的 Medium 标签，再启动：

```powershell
icacls node_modules/electron/dist /setintegritylevel "(OI)(CI)Medium" /T /C
npm run dev
```

此操作只修复本地 Electron 运行文件的完整性标签，不修改用户数据。重新安装依赖后若再次继承 Low，需重新检查。启动脚本保留 Chromium 沙盒，不按 Windows 版本自动添加 `--no-sandbox`。

```powershell
npm run check
```

依次运行无缓存 Lint、全部 Node 单元测试和包含两套类型检查的构建，不调用真实模型或麦克风。Electron 集成和原生验收单独执行，见交接。

## 使用与限制

- 默认 Ctrl+Shift+Space 显示/隐藏桌宠、Ctrl+Shift+F9 开始/停止语音输入，可在设置自定义并保存；托盘提供恢复与退出。聊天窗口关闭只隐藏。
- 设置管理模型连接、角色、外观和快捷键；隐私与数据提供自动记忆说明及清理。Key 仅由主进程加密保存，不回显。
- 桌宠大小支持 20%–140% 连续调节，新配置默认 70%；旧三档迁移为原有比例，调整即时应用并自动保存。
- 空闲 1 分钟切换 tired，2 分钟切换 sleep，点击、拖动、聊天操作唤醒；悬停不唤醒。角色本体 3 秒内点击 5 次触发 angry，显示 4 秒、触发冷却 15 秒。隐藏期间暂停休眠计时。
- 原始历史持久保存，进程重启回固定主会话；草稿只在当前窗口生命周期内保留。
- 搜索需主动开启。后台模型记忆默认运行，会产生额外 API 用量并发送选中的用户原话与有限对照记忆，可在隐私与数据中暂停；已有暂停状态保留。
- 麦克风使用本地 faster-whisper 中文转写，只追加草稿，不自动发送或朗读。启动时不录音；按语音快捷键或点击麦克风开始，再次操作结束并识别。首次运行 `npm run speech:setup` 准备 Python 环境和模型；完成后识别不依赖在线服务。运行成本和换机要求见语音说明。
- 冷启动首次点击/原生拖动有历史间歇失败，多屏 DPI、长期性能、真实记忆质量及安装升级未验收。

## 文档职责

| 文档 | 唯一维护范围 |
| --- | --- |
| [AGENTS](AGENTS.md) | 长期规则、任务范围和验证约定 |
| [Agent 工作流](docs/AGENT_WORKFLOW.md) | 新会话启动、模块阅读范围、验证矩阵、交接格式 |
| [模块地图](docs/MODULES.md) | 功能分区、路径所有权、依赖方向、IPC 与数据归属 |
| [架构](docs/ARCHITECTURE.md) | 入口、职责、进程安全、修改定位与图片维护 |
| [交接](docs/PROJECT_HANDOFF.md) | 当前检查结果、遗留问题和下一步 |
| [会话](docs/CONVERSATIONS.md) | 原始历史、主会话、迁移与删除 |
| [记忆](docs/MEMORY.md) | 自动整理、兼容接口、存储位置和隐私 |
| [上下文](docs/CONTEXT_SYSTEM.md) | 请求预算、摘录、统计及恢复 |
| [角色与回答](docs/ROLE_SETTINGS.md) | 角色配置、回答长度与显示边界 |
| [搜索](docs/WEB_SEARCH.md) | 搜索交互与失败契约 |
| [语音](docs/speech.md) | 输入、快捷键与本地识别 |

普通任务不创建阶段报告，不复制完整目录、命令表和测试数量。当前事实更新对应文档，执行结果覆盖交接快照。
