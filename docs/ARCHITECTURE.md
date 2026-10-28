# 当前架构

源码核对：2026-10-27。执行结果仅维护在 [交接](PROJECT_HANDOFF.md)。功能分区、路径所有权和会话阅读范围见 [模块地图](MODULES.md) 与 [Agent 工作流](AGENT_WORKFLOW.md)。

## 入口与模块

| 位置 | 职责 |
| --- | --- |
| `package.json` / `electron.vite.config.ts` | 命令与三进程构建入口 |
| `src/main/index.ts` | 唯一组装点：窗口、托盘、单实例、快捷键、权限、IPC 注册与清理 |
| `src/main/errors.ts` / `storage.ts` | 跨功能共用的域错误与 userData 原子写，不含业务逻辑 |
| `src/preload/index.ts` / `index.d.ts` | 具名 window.api 和类型声明 |
| `src/renderer/index.html` / `src/renderer/src/main.tsx` | CSP、React StrictMode、样式加载 |
| `src/renderer/src/App.tsx` | 按 #chat 选择 ChatWindow，其余为桌宠 |
| `src/shared/` | 跨进程类型、白名单与纯逻辑，不持有凭证/文件权限 |
| `resources/` / `scripts/` | 原图、透明副本与图片处理工具 |
| `tests/` | Node、隔离 Electron、架构边界与本地语音集成 |
| `build/` / `out/` / `dist/` | 打包资源、构建输出、发布输出，不手改产物代替源码 |

React → Preload → main/index 来源/参数校验 → 业务服务。

- `chat.ts` 编排互斥发送、配置、凭证、历史、记忆和上下文。`deepseek.ts` 负责 HTTPS、提示构建、超时、取消和响应校验；`search.ts` 仅在显式搜索时运行。
- `conversations.ts` 管会话/状态/分页，`conversation-storage.ts` 管追加归档和 manifest。见 [会话](CONVERSATIONS.md)。
- `memory-extraction.ts` 本地规则，`semantic-memory.ts` 后台模型调度/校验，`memory.ts` 保存/版本/删除抑制/检索。见 [记忆](MEMORY.md)。
- `context.ts` 组装请求，`context-storage.ts` 保存可重建的摘录/统计。见 [上下文](CONTEXT_SYSTEM.md)。
- `ChatWindow/useChat` 管页面、会话草稿和发送状态，`MessageContent` 管有限 Markdown 与引用显示。消息框统一占满聊天列，上下左右边界与宽度一致，颜色及圆角区分角色；长词与代码块在气泡内换行。
- 外观大小统一使用 shared/pet.ts 百分比（20–140，默认70、步长1），主进程尺寸与 App CSS 同步；低于40%时压缩按钮行间距/留白，按钮至少24 DIP，40%以上保持原布局。
- `Appearance/usePetAppearance` 管 normal/angry/tired/sleep，保留原有三秒 happy 回复反馈。固定空闲一分钟 tired、两分钟 sleep；点击、拖动及具名 pet:interact 转发的聊天操作更新活动时间，悬停和聚焦不唤醒。旧 idleMinutes 仅保留配置兼容，不再控制图片休眠期限。
- `WindowTitlebar` 通过具名窗口动作和 `PetDrag` 拖动。普通最大化保留管理区，全屏隐藏管理区并保留退出按钮、F11/Esc。
- `useSpeech` 复用 `SpeechSession`，通过 `MicrophoneAudioController`/`LocalSpeechProvider` 和具名 IPC 调用 `main/speech/local.ts` 的离线 faster-whisper worker。识别结果只追加草稿，不自动发送、朗读或回退在线。见 [语音](speech.md)。

`main/shortcuts.ts` 负责受限全局快捷键注册、冲突回滚与普通配置持久化；`shared/shortcuts.ts` 校验规范组合，Preload 只暴露具名状态/配置/语音模式接口。只保留“显示/隐藏桌宠”和“开始/停止语音输入”两个快捷键。操作见 [语音](speech.md)。

## 安全与生命周期

两个窗口保持 contextIsolation=true、nodeIntegration=false、sandbox=true。Preload 不开放任意 IPC、路径或 Node。主进程核对发送窗口、主框架、精确 URL；聊天管理进一步限定聊天页。媒体权限只允许聊天主框架 audio。

配置与 Key 独立，safeStorage 加密凭证绑定 API origin，设置页只提交新 Key。角色只影响表达，不授予网络、文件或记忆写权限。

隐藏保留 React 状态，真正退出释放计时器、快捷键、语音和后台任务。IPC 注册与 closed 清理清单必须同步；`tests/architecture.test.mjs` 会核对 preload/main 通道集合、重复注册和孤立源码文件。

`chat.memoryStatus()` 和 `chat.conversations()` 会同步整理本地记忆，具有写盘副作用；草稿上下文预览不提交整理。历史更新全量克隆/比较、记忆同步读写及预览有性能风险，先测量后局部优化，不预先拆服务或换数据库。

## 修改定位

| 任务 | 先读 | 回归 |
| --- | --- | --- |
| UI/窗口 | 组件、Hook、样式、index、pet-drag | pet/message-content、window 集成，拖动另做原生验收 |
| 聊天/搜索/角色 | shared、chat、deepseek、search、设置 | chat、search/角色集成 |
| 历史/记忆/上下文 | conversations、storage、memory、semantic-memory、context | chat、memory/context/semantic 两进程集成 |
| 语音/快捷键 | useSpeech、MicrophoneAudioController、LocalSpeechProvider、main/speech | speech、shortcuts；真实设备探测单独执行 |

## 图片素材维护

保留 resources/normal.png、happy.png、tired.png、sleep.png、angry.png 原图。normal/happy/tired/sleep/angry 的透明副本统一放在 resources/transparent；均通过原图片组件和 object-fit:contain 显示，不改窗口和缩放尺寸。窗口透明不等于原图像素透明。

scripts/prepare-pet-images.cjs 与 pet-matte.config.json 通过连通背景和逐区种子处理，保护内部白色、文字、衣饰和高光；浅色边缘仍可能需精修。

```powershell
npm run images:prepare
npm run test:images
```

第一条会重写素材，只用于图片任务，不属于日常检查。修改后应查看深色/棋盘格预览并检查种子像素。

新增两张原图为 1254×1254 RGB，无 Alpha；透明副本仍为同尺寸 RGBA PNG，具有透明背景和半透明边缘。使用内置 imagegen 做 background-extraction，提示要求：仅去背景/清理边缘，保留角色姿势、表情、文字、白色服饰、睡垫和玩偶，不重画或裁切；选择较贴近原图的版本。原图未覆盖。旧 images:prepare 仅处理 normal/happy/tired，不能重建新增两张提取素材。

## 图片状态规则

- 默认 normal；1 分钟有效空闲后 tired，2 分钟后 sleep，忙于聊天/语音时沿用现有暂缓休眠规则。点击、拖动、按键和聊天操作更新活动时间，悬停不计。UI 不再展示旧休眠分钟选择器，旧配置字段不删除。
- 只对角色图中有 Alpha 的可见区域统计短点击（按下到抬起不超过 600ms，位移不超过 5 DIP）；拖动、透明空白、按钮和输入控件不累计 angry 次数。3 秒滚动窗口达到 5 次后 angry 显示 4 秒，15 秒互动触发冷却单独计时，重复点击不延长显示。
- angry 优先于 sleep、tired 与 happy。angry 到期按当前活动期限选择 normal/tired/sleep；没有可靠模型情绪字段，第一版不按关键词触发对话 angry。
- 隐藏后清除定时器并暂停空闲时间；angry/happy/冷却按真实期限到期，重新显示时重新计算，不播放已过期状态。销毁时移除监听并释放定时器，版本标记阻止旧回调覆盖新状态。
- 主进程只转发无正文、无按键内容的 pet:activity；pet:interact 校验主框架与来源。构建后 test:pet:smoke -- --appearance 检查点击/拖动/冷却，--idle 真实等待检查一分钟 tired、两分钟 sleep、悬停和唤醒；不代替全部 Windows 原生命中或多屏验收。
