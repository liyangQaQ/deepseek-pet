# Agent 工作流

适用对象：任何新会话、任何模型。目标是一次会话只加载一个功能区的上下文，结束时留下可接续的事实，不把旧代码和旧结论带进下一次会话。

## 0. 先选模块

打开 [模块地图](MODULES.md)，确定本次只改哪一个模块。一个任务跨两个以上模块时，先说明为什么不能拆成多次会话；不要因为“顺手”扩大范围。

## 1. 开工检查

按顺序执行，不跳步：

1. `pwd` 确认在项目根目录；`git status --short --branch` 记录已有改动。
2. 读 `AGENTS.md`、本文件、[模块地图](MODULES.md) 的对应模块段。
3. 只读该模块段“先读”列出的文件。不要全仓库通读；需要具体文件时再按路径读。
4. 用 3–5 行写下本次约定：目标 / 涉及模块和文件 / 不做什么 / 怎么验收。
5. 跑基线 `npm run typecheck`。涉及主进程或 IPC 时，再跑 `node --test tests/pet.test.mjs`。
6. 已有未提交、暂存或未跟踪文件一律保留；不 reset、不 clean、不 checkout 覆盖。

如果第 3 步发现需要读另一个模块超过 3 个文件，停下来重新拆分任务。

## 2. 实施规则

- 一次会话只做一个可独立验证的行为。修 UI 不顺便改存储，修记忆不顺便重写聊天。
- 先读后改，最小 diff；不对无关文件全量格式化。
- 保持 `shared → preload/renderer/main` 的方向：
  - `src/shared` 只放类型和纯逻辑，不读文件、不联网、不引 Electron/React。
  - `src/renderer` 只经 `window.api` 访问主进程，不直接引 `src/main`、`electron` 或 Node API。
  - `src/main/index.ts` 是唯一组装点；业务服务不得反向 import 它。
  - 新增 IPC 必须同时改 preload、`index.d.ts`、main 的发送者校验和关闭清理列表。
- 删除旧代码的准入条件（全部满足才删）：
  1. 全仓库 grep 无生产调用；仅测试或文档引用不算生产调用。
  2. `node --test tests/architecture.test.mjs` 的孤立文件列表为空。
  3. 相关测试、文档、脚本、打包配置同步更新。
  4. 不删除 `userData` 里的用户数据；只删仓库内的代码和测试。
- 新增依赖前先说明必要性、替代方案、体积/原生 ABI 影响；能不加就不加。
- 不提交 Git、不推送，除非用户明确要求。

## 3. 验证矩阵

| 改动类型 | 最小验证 | 完成前 |
| --- | --- | --- |
| 纯文档 | 核对路径、链接、命令是否存在 | 不强制 `npm run check` |
| shared 类型/纯逻辑 | `npm run typecheck` + 对应模块单测 | `npm test` |
| main 服务/存储 | 对应模块单测 + `node --test tests/architecture.test.mjs` | `npm run check` |
| IPC/preload | `node --test tests/pet.test.mjs` + 架构测试 | `npm run check` |
| renderer/UI | `npm run typecheck` + 对应组件测试 + `npm run build` | `npm run check` |
| 语音 | `npm run test:speech` + `node --test tests/local-speech.test.mjs` | `npm run check`；真实麦克风另做 |
| 发布前 | `npm run check` | 再按影响跑隔离 smoke |

`npm run check` = 无缓存 lint + 全部 Node 单测 + node/web 类型检查 + 三进程构建。Electron 隔离 smoke、真实语音、安装包和多屏 DPI 不属于常规回归，按需单独执行。

不要声称测试通过，除非实际运行并拿到成功输出。失败时先读完整报错，做定点修复；不要为了变绿静默跳过测试或切换到真实服务。

## 4. 结束（必须）

1. 更新 [当前交接](PROJECT_HANDOFF.md)，只保留当前快照，不追加多段“最新交接”。
2. 如果路径、IPC、数据文件或模块边界变了，同步更新 [模块地图](MODULES.md) 和对应深文档。
3. 最终回复按顺序给出：目标、修改文件（带链接）、执行命令与真实结果、未验证/未解决、建议下一步。
4. 最后跑一次 `git status --short`，确认只包含预期文件；不提交。

交接模板：

```md
# 当前项目交接

检查日期：YYYY-MM-DD。任务：<一句话>。开始时 <git 状态>；本次未提交或推送 Git。

## 当前实现

- <改了什么，为什么>
- <保留了什么旧行为/兼容字段>

## 本次修改文件

- <路径>：<一句话>

## 本次验证

- `npm run check` 退出 0：<lint/测试数/类型检查/构建>
- <单独 smoke/手工检查及结果>

## 未验证 / 边界

- <没跑的真实设备、安装包、性能、多屏等>
- <已知风险，不夸大>

## 下一步（可选，最多 3 条）

- <具体、可执行>
```

## 5. 新会话开场模板

用户复制下面这段，填入模块和任务即可；Agent 看到后先按第 1 节开工，不要直接改代码。

```text
模块：<chat | conversations | memory | context | search | speech | shell>
任务：<一句话说明要达成的行为>
验收：<可观察结果 + 要跑的命令>
不做：<明确排除的范围>
约束：先读 AGENTS.md、docs/AGENT_WORKFLOW.md、docs/MODULES.md 的对应模块段；保留所有未提交改动；不提交 Git。
```

## 6. 上下文预算

- 优先读 `docs/MODULES.md` 的模块段和 `docs/PROJECT_HANDOFF.md`，不要从旧聊天记录里找事实。
- 大文件先 grep 再按 offset 读：`src/main/index.ts`、`tests/chat.test.mjs`、`tests/pet.test.mjs`、`tests/pet-smoke.cjs`。
- 不读 `docs/archive`，除非任务就是排查历史。
- 不复制整张目录树、完整命令表或测试数量进文档；事实只维护在对应文档。
- 文档和代码冲突时以代码为准，并顺手修正文档；不要同时相信两边。

## 7. 卡住时

- 先说明具体阻塞：缺什么文件、哪条命令失败、哪条验收无法执行。
- 不把“没验证”写成“通过”；不把“源码存在”当成“已运行”。
- 需要真实设备、真实 API、安装包或跨模块重构时，先问用户，不要自行扩大范围。
