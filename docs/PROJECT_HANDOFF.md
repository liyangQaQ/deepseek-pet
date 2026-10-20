# 当前项目交接

检查日期：2026-10-20。任务：合并透明图片目录，恢复一分钟 tired、两分钟 sleep。开始时已有多轮未提交及未跟踪改动，均保留；未提交或推送 Git。

## 当前实现

- 五种透明图片统一使用 resources/transparent；原先误拼目录中的 sleep.png、angry.png 原样移入，空目录已移除。原图及既有 tired.png 未覆盖，组件和测试引用同步更新。
- Appearance 增加 tired 状态与一分钟期限，保留两分钟 sleep。交互重置两个期限；忙碌暂停、隐藏暂停、迟到回调与销毁保护沿用原实现。身体五次点击触发 angry、三秒 happy 回复反馈保持原有行为，详细规则见 [架构](ARCHITECTURE.md)。
- 此前移除桌宠下方语音文字、快捷键设置、本地语音、聊天和长期记忆等已有改动保留；本次未改动主进程、Preload、存储或网络接口，未增加依赖。

## 本次修改文件

- resources/transparent/sleep.png、angry.png：从误拼目录迁移。
- src/renderer/src/pet/Appearance.ts、components/PetCharacter.tsx：恢复 tired 计时和图片显示。
- tests/pet.test.mjs、images.test.mjs、pet-smoke.cjs：更新状态断言、图片路径与实际一分钟/两分钟集成检查。
- README.md、docs/ARCHITECTURE.md、本交接：同步当前行为与验证快照。

## 本次验证

- npm run test:pet 退出 0：状态、忙碌、隐藏、唤醒与 IPC 等单测通过。
- 最终 npm run check 退出 0：lint 零警告、全部 144 项单测、node/web 类型检查及三进程构建通过；构建包含 tired 图片。
- 首次 check 因本次写入的测试文件换行格式导致 lint 警告退出，已仅格式化三个修改的测试文件，重跑成功。
- npm run test:pet:smoke -- --idle 退出 0：隔离 Electron 实际等待 125 秒，确认一分钟 tired、两分钟 sleep 的状态和对应图片可见，悬停/聚焦不唤醒、点击恢复 normal；已查看 tired、sleep 截图。后续模拟聊天与麦克风权限失败检查通过。
- git diff --check 通过；当前源码、测试、脚本和架构文档中无误拼目录引用。

## 保留边界

本次未运行真实语音服务或实体设备探测、安装包及多屏 DPI 验收。此前记录的原生首次点击/拖动间歇问题、窗口销毁迟到 IPC 日志仍需单独排查，本次未扩展修复。
