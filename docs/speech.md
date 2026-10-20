# 语音输入与本地识别

检查日期：2026-10-20。沿用桌宠/聊天麦克风图标、HoldToTalk和SpeechSession，输入使用本地faster-whisper，未另建聊天系统。

## 当前路径与操作

麦克风/全局语音快捷键 → 现有聊天窗口 → MicrophoneAudioController（getUserMedia + MediaRecorder）→ SpeechSession → LocalSpeechProvider → 具名IPC → 主进程local.ts → Python worker CPU/INT8中文转写 → 追加已有草稿 → 用户点击原发送按钮。

不自动发送或朗读。角色、历史和记忆全部继续由原聊天服务处理。开始/停止、启动中快速松开、取消和迟到结果隔离沿用现有状态机；输入达到30秒自动停止并转写，主进程识别120秒超时。取消、窗口重载/关闭/销毁、锁屏/休眠和退出取消相关任务；录音停止即释放麦克风轨道。取消时杀死识别进程，不把迟到结果写入草稿。

权限仍只允许聊天窗口精确URL、主框架audio。新增speech:local-transcribe/local-cancel仅接受聊天主框架；不接受模型路径/命令，录音限制2MB、30秒，并核对容器签名和解码采样上限。音频通过内存/管道传递，不写入磁盘或日志，不向第三方发送。

## 首次准备与成本

```powershell
npm run speech:setup
npm run dev
```

当前本机已完成准备，无需每次启动重复运行。setup显式联网下载Python依赖与Systran/faster-whisper-base模型；转写时只读本地文件，HF_HUB_OFFLINE、TRANSFORMERS_OFFLINE和local_files_only均启用，不自动下载或退回在线识别。

Windows默认运行环境：`%APPDATA%/deepseek-pet/speech-runtime/venv`；模型：同目录`model/`。可信启动环境可用DEEPSEEK_PET_SPEECH_ROOT改根目录，渲染端不能传路径。未就绪会提示先运行setup，保留Win+H人工备用。

- 本机Python3.14 x64、Windows二进制依赖已实测，CPU四线程INT8，不安装CUDA，不新增npm依赖。faster-whisper与Python通过主进程子进程连接，不涉及Electron原生ABI重编译。
- faster-whisper 1.2.1、PyAV16.1.0已验证；PyAV19移除了旧解码参数，首次实测失败后收敛版本，setup可重复修复。huggingface-hub约束在兼容范围。
- base多语言模型约148MB，环境/模型本机总计约430MB；每次识别独立进程，加载有额外耗时，结束释放模型内存。峰值内存、长录音速度和复杂口音尚未量化。
- worker通过electron-builder extraResources放在安装包外部资源，运行环境与模型留在userData，不入仓库或安装包。当前venv依赖该机器的Python安装；换机需Python及setup，不是已经交付自包含免安装运行时。完整安装包、干净机器和签名未验收；若未来内置独立Python/冻结worker，需另外承担运行时体积和许可证核验成本。

依据：[faster-whisper官方说明](https://github.com/SYSTRAN/faster-whisper)、[PyAV变更](https://github.com/PyAV-Org/PyAV/releases)。

## 快捷键与模拟兼容

设置 → 全局快捷键，可录入或输入两个组合，点击“保存快捷键 / 重试注册”。默认桌宠显隐为 Ctrl+Shift+Space，语音输入为 Ctrl+Shift+F9；接受 Ctrl/Alt 搭配字母、数字、Space 或 F1–F12，可加 Shift。大小写不敏感，例如 control+t 保存为 Control+T。主进程通过 Electron globalShortcut 注册；冲突、重复组合、注册或保存失败显示错误并尝试恢复原绑定，托盘保留恢复入口。普通配置原子保存至 userData/shortcuts.json，重启读取；不含凭证。

语音快捷键与麦克风按钮共用同一入口：第一次打开聊天并开始录音，录音中再次操作停止并识别；识别中再按则取消。即使当前停留在设置页，也会返回聊天并执行录音。结果只追加原会话草稿，仍需用户手动发送；不创建新会话或新识别模块。全局按住说话设置及前端配置 Hook 已删除，旧底层接口和配置数据仅保留兼容，不自动注册快捷键或启动原生 Hook。

每次启动默认不录音，不包含持续监听或唤醒词。桌宠仅通过原麦克风图标、按钮按下/禁用状态反馈，不再在图片下显示语音状态文字；语音状态同步与聊天页错误提示保留。取消、聊天窗口关闭、锁屏、休眠会停止录音/转写，隔离迟到结果并释放麦克风。

旧MockAudioController、IpcSpeechProvider、模拟STT/TTS和mockOnly演示聊天仍独立保留，不作为本地识别失败时的回退。

## 验证入口

npm run check包括录音释放/迟到启动、主进程格式与并发/取消/输出限制、输入30秒自动转写和IPC来源限制。普通UI冒烟显式模拟麦克风权限拒绝，不访问真实设备或模型。

准备后npm run test:speech:local使用Windows惠惠合成已知中文WAV，以Chromium合成麦克风输入，运行实际MediaRecorder→IPC→本地模型→追加原草稿→原聊天发送，阻断HTTP/HTTPS且不读取日常配置/凭证。需要已安装Microsoft Huihui Desktop语音；不纳入常规check。

构建后 `npm run test:pet:smoke -- --shortcuts` 验证自定义保存、真实注册、受控回调及语音输入触发；不注入系统按键。`npm run test:ptt:native` 单独验证原生 Hook 可启动/停止，不录音。

实测结果只维护在 [交接](PROJECT_HANDOFF.md)。合成音频成功不代表已验收用户实体麦克风、噪声、口音和所有设备。
