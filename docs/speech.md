# 语音输入与本地识别

检查日期：2026-10-27。只保留本地语音输入：麦克风/快捷键 → 聊天窗口 → `MicrophoneAudioController` → `SpeechSession` → `LocalSpeechProvider` → 具名 IPC → 主进程 `local.ts` → Python worker 中文转写 → 追加原草稿。不另建聊天系统，不自动朗读。

## 当前路径与操作

录音使用 `getUserMedia` + `MediaRecorder`，停止后把音频交给本地 faster-whisper。30 秒自动停止并转写，主进程识别 120 秒超时；识别结果只追加到当前会话草稿，仍需用户点击原发送按钮。

开始/停止、启动中快速松开、取消和迟到结果隔离沿用现有状态机。取消、窗口重载/关闭/销毁、锁屏/休眠和退出会取消相关任务；录音停止即释放麦克风轨道，取消时杀死识别进程，不把迟到结果写入草稿。

权限只允许聊天窗口精确 URL、主框架 audio。`speech:local-transcribe` / `speech:local-cancel` 只接受聊天主框架；不接受模型路径或命令，录音限制 2MB、30 秒，并核对容器签名和解码采样上限。音频通过内存/管道传递，不写入磁盘或日志，不向第三方发送。

## 首次准备与成本

```powershell
npm run speech:setup
npm run dev
```

当前本机已完成准备，无需每次启动重复运行。setup 显式联网下载 Python 依赖与 Systran/faster-whisper-base 模型；转写时只读本地文件，`HF_HUB_OFFLINE`、`TRANSFORMERS_OFFLINE` 和 `local_files_only` 均启用，不自动下载或退回在线识别。

Windows 默认运行环境：`%APPDATA%/deepseek-pet/speech-runtime/venv`；模型：同目录 `model/`。可信启动环境可用 `DEEPSEEK_PET_SPEECH_ROOT` 改根目录，渲染端不能传路径。未就绪会提示先运行 setup，保留 Win+H 人工备用。

- 本机 Python 3.14 x64、Windows 二进制依赖已实测，CPU 四线程 INT8，不安装 CUDA，不新增 npm 依赖。faster-whisper 与 Python 通过主进程子进程连接，不涉及 Electron 原生 ABI 重编译。
- faster-whisper 1.2.1、PyAV 16.1.0 已验证；PyAV 19 移除了旧解码参数，首次实测失败后收敛版本，setup 可重复修复。huggingface-hub 约束在兼容范围。
- base 多语言模型约 148MB，环境/模型本机总计约 430MB；每次识别独立进程，加载有额外耗时，结束释放模型内存。峰值内存、长录音速度和复杂口音尚未量化。
- worker 通过 electron-builder `extraResources` 放在安装包外部资源，运行环境与模型留在 userData，不入仓库或安装包。当前 venv 依赖该机器的 Python 安装；换机需 Python 及 setup，不是已经交付自包含免安装运行时。完整安装包、干净机器和签名未验收；若未来内置独立 Python/冻结 worker，需另外承担运行时体积和许可证核验成本。

依据：[faster-whisper 官方说明](https://github.com/SYSTRAN/faster-whisper)、[PyAV 变更](https://github.com/PyAV-Org/PyAV/releases)。

## 快捷键与输入行为

设置 → 全局快捷键，可录入或输入两个组合，点击“保存快捷键 / 重试注册”。默认桌宠显隐为 Ctrl+Shift+Space，语音输入为 Ctrl+Shift+F9；接受 Ctrl/Alt 搭配字母、数字、Space 或 F1–F12，可加 Shift。大小写不敏感，例如 `control+t` 保存为 `Control+T`。

主进程通过 Electron `globalShortcut` 注册；冲突、重复组合、注册或保存失败显示错误并尝试恢复原绑定，托盘保留恢复入口。普通配置原子保存至 `userData/shortcuts.json`，重启读取；不含凭证。

语音快捷键与麦克风按钮共用同一入口：第一次打开聊天并开始录音，录音中再次操作停止并识别；识别中再按则取消。即使当前停留在设置页，也会返回聊天并执行录音。结果只追加原会话草稿，仍需用户手动发送；不创建新会话或新识别模块。

每次启动默认不录音，不包含持续监听或唤醒词。桌宠只通过麦克风图标、按钮按下/禁用状态反馈，不在图片下显示语音状态文字；语音状态同步与聊天页错误提示保留。聊天窗口关闭、锁屏、休眠会停止录音/转写，隔离迟到结果并释放麦克风。

## 已删除的旧路径

模拟录音/在线 STT/TTS、`mockOnly` 演示聊天和已禁用的按住说话模块已经删除；它们没有生产入口，保留只会让新会话误以为还有第二套语音链路。语音输入失败时明确报错，不自动切换在线服务，也不合成朗读。

## 验证入口

`npm run check` 包含录音释放、迟到结果、主进程格式/并发/取消/输出限制、语音状态机和 IPC 来源限制。普通 UI 冒烟显式模拟麦克风权限拒绝，不访问真实设备或模型。

准备后 `npm run test:speech:local` 使用 Windows 惠惠合成已知中文 WAV，以 Chromium 合成麦克风输入，运行实际 `MediaRecorder → IPC → 本地模型 → 追加原草稿 → 原聊天发送`，阻断 HTTP/HTTPS 且不读取日常配置/凭证。需要已安装 Microsoft Huihui Desktop 语音，不纳入常规 check。

构建后 `npm run test:pet:smoke -- --shortcuts` 验证自定义保存、真实注册、受控回调及语音输入触发；不注入系统按键。

实测结果只维护在 [交接](PROJECT_HANDOFF.md)。合成音频成功不代表已验收用户实体麦克风、噪声、口音和所有设备。
