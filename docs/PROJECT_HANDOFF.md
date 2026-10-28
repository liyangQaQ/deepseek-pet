# 当前项目交接

检查日期：2026-10-27。任务：修复 `npm run dev` 不显示桌宠。开始时已有大量已修改、已删除及未跟踪文件，属于之前的代码清理和工作流整理，均保留；本次未提交或推送 Git。

## 当前实现

- 本轮只处理 shell 启动行为。根因是本地 `node_modules/electron/dist` 继承了 Windows Low 完整性标签：主进程降为 Low 后不能写入普通 AppData/Temp，实例锁创建失败被误判为已有实例；仅修复 EXE 后主进程恢复，但渲染进程仍因其余运行文件标签异常而崩溃。
- 已对本项目 Electron 运行目录执行 `icacls node_modules/electron/dist /setintegritylevel "(OI)(CI)Medium" /T /C /Q`，76 项成功、0 项失败。恢复后主进程为 Medium，临时目录写入正常，沙盒渲染进程正常显示。只改变本地运行文件的完整性标签，没有替换依赖二进制、修改版本或清空用户数据。
- 移除启动包装脚本中“Windows build ≥ 26200 自动关闭沙盒”的分支。保留清除 `ELECTRON_RUN_AS_NODE` 的启动兼容；两个窗口继续使用 contextIsolation=true、nodeIntegration=false、sandbox=true。实测 renderer 命令行包含 `--enable-sandbox`，主进程没有 `--no-sandbox`。
- 已有功能分区、架构约束、具名 IPC、本地录音转写，以及之前移除的不可达旧语音/PTT 链路保持当前工作区状态；本轮没有继续清理或恢复模块。模块范围见 [模块地图](MODULES.md)，架构见 [当前架构](ARCHITECTURE.md)。

## 本次修改文件

- `scripts/run-electron-vite.cjs`：去掉按系统版本关闭沙盒的分支。
- `tests/pet.test.mjs`：新增 Windows dev/preview 启动回归，覆盖清除 Node 模式、保留沙盒、保留父环境和信号退出码。
- `README.md`：用实际完整性标签诊断及局部修复步骤替换未经验证的 GPU/系统版本结论。
- `docs/PROJECT_HANDOFF.md`：以本次实测结果更新当前快照。

## 本次验证

- 修改前 `npm run typecheck` 和 `node --test tests/pet.test.mjs` 退出 0。
- 初始 `npm run dev` 复现锁文件拒绝访问并退出；初始隔离 Electron smoke 失败。探针确认 PowerShell 为 Medium、原 Electron 主进程为 Low，后者无法写入 AppData/Temp。
- 最终 `npm run check` 退出 0：无缓存 lint 零警告、127 项 Node 测试全部通过、node/web 类型检查和三进程构建通过。首次检查因新增测试的空日志桩被 lint 拒绝，修正后完整重跑成功。
- 修复完整性标签后 `npm run test:pet:smoke -- --shortcuts` 退出 0；最终构建后再次执行同命令也退出 0。使用临时配置和模拟音频，验证桌宠/聊天窗口、快捷键注册/保存/冲突、隐藏/显示、第二实例唤起和模拟权限失败，没有接入真实麦克风或真实 API。
- 最终 `npm run dev` 正常持续运行，出现 `pet window ready-to-show`。通过 computer-use 技能检查实际桌面窗口并截图，已看到桌宠角色；保留该开发实例运行。

## 未验证 / 边界

- 本次没有未解决的桌宠启动阻塞。之前关于“Windows 25H2 GPU 故障”“当前会话无可用桌面”的判断不作为当前结论。
- 完整性标签属于本机文件元数据，不进入 Git；重装依赖后若再次从工作目录继承 Low，需要按 README 重新检查并修复，不使用关闭沙盒作为替代。
- 未运行真实麦克风/本地模型、真实 API/搜索、安装包、干净机器和多屏 DPI 验收；历史原生拖动与长期性能问题不在本次范围。
