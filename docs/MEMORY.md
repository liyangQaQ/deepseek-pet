# 长期记忆

源码与运行路径核对：2026-10-20。长期记忆是内部自动能力，不再提供独立设置页、手动编辑或 AI 候选入口。设置 → 隐私与数据保留数据发送说明、暂停/恢复及清除且暂停；清除不删除原始聊天，升级保留旧暂停选择。

## 三条路径

| 路径 | 实现 | 保存语义 |
| --- | --- | --- |
| 本地自动 | memory-extraction.ts → memory.ts | 成功真实轮次用户原话，保守规则即时兜底 |
| 后台模型 | semantic-memory.ts → memory.ts | 批量理解原话/标签，程序校验后合并 |
| 兼容管理接口 | chat.ts、Preload | 保留旧具名接口及已有数据兼容，不在设置中展示管理表单 |

失败、pending、模拟轮次与助手猜测不作为自动事实来源。明确表达不等于外部事实核验；uncertain、禁止和待核对条目不作为确定事实使用。

## 保存、检索与删除

userData/memories.json 使用 v2，保存 ID、主题、原话、来源/时间、事件日期、版本、允许/待核对及可选 tags；最多 2000 条、24 MiB。校验损坏保留原文件，不清空。与聊天、角色、凭证和摘要分开。

自动正文只能是连续用户原话；标签最多十二个、每个二十四字，只辅助检索。按主题/原话/日期去重、合并来源；明确且时间更新的用户来源可以更新同主题旧事实（包括旧人工条目），保留 ID/旧版本；早于人工确认或更新来源的迟到结果不覆盖，含糊来源转待核对。手动编辑去除旧自动标签。

本地词/标签/日期评分，当前问题权重高于近期话题，最多五条/约 2000 字符，不使用向量服务。检索只读，本轮明确陈述临时屏蔽同主题旧事实；不再用整条文本差异写入冲突标记，也不因全库待核对项反复提醒。

删除保留来源/正文/旧版本抑制哈希，阻止旧原话重新生成，并筛除历史/摘要相关整轮；不能保证识别同义改写。暂停推进进度且不回补。

## 后台模型

成功回复保存后排程；满四条约 2.5 秒空闲合批，不足四条约三十秒；正常自动调用间隔至少约三十秒，二十五秒超时，单任务。每批最多六条用户来源、二十条相关记忆，按容量预算缩减。首次升级不整库重传旧聊天，已有进度可重启续排。

复用 requestDeepSeek，严格核对 JSON 字段、消息 ID、连续原话、类型、确定性和目标；截断/非法/敏感候选不写入。提交前重读配置、来源和目标版本。memory-semantic.json 只存进度/时间，损坏不覆盖、不发模型请求；失败保留聊天和本地兜底，后续聊天可重试。

编辑/删除/清空/暂停使旧任务失效并尝试取消，且跳过当时全部待整理消息，其他消息也可能不再语义回补；换连接/凭证和退出也取消旧任务。

模型整理把选中原话及有限对照发往配置服务，产生额外 API 用量，不计入聊天圆环的主请求统计。过滤有局限，已发送数据不能撤回，删除记忆不删聊天原件。旧安装包降级识别 tags 未验收。

## 验证与限制

npm test 覆盖来源、合并、迟到返回、取消/删除；构建后的 test:memory:smoke、test:semantic:smoke 使用隔离 Electron、明确替身与网络阻断。重启夹具会修改临时冷却时间，不等于真实等待完整间隔。

真实模型质量、复杂否定/反讽、长期成本、限流、多年数据未验收。没有完整关系阶段、情绪识别或无损人生摘要。结果见 [交接](PROJECT_HANDOFF.md)，请求注入见 [上下文](CONTEXT_SYSTEM.md)。

## 实际存储位置与查看

记忆不是项目中的 data 文件。`main/memory.ts` 的 `Memories.file()` 使用 `join(app.getPath('userData'), 'memories.json')`；database() 读取/校验，write() 通过 `main/chat-storage.ts` 的 atomicWrite() 写同目录临时文件并替换目标。save/organize/enable/remove/clear 经该写入路径保存。

Windows 默认位置为 `%APPDATA%/deepseek-pet/memories.json`。本次使用相同 package 应用名的隔离 Electron 探针读取默认 userData 路径，并确认实际文件存在、version=2；探针在启动业务前改用临时用户目录，没有启动日常服务或写入日常记忆。具体本机绝对路径以运行环境为准，不硬编码到源码。

| userData 相对路径 | 内容与格式 | 负责模块 |
| --- | --- | --- |
| memories.json | 长期记忆正文/原话/来源/版本、游标与删除抑制，UTF-8 明文 JSON | main/memory.ts |
| memory-semantic.json | 后台整理游标、尝试/成功时间，JSON，不另存正文 | main/semantic-memory.ts |
| context-state.json | 当前请求的摘录、压缩进度和用量，JSON，属于派生数据 | main/context-storage.ts |
| conversation-manifest.json、conversation-history/*.jsonl | 原始聊天状态与追加修订，JSON/逐行 JSON | main/conversation-storage.ts |

在资源管理器地址栏输入 `%APPDATA%/deepseek-pet`，用 UTF-8 文本编辑器只读打开 memories.json。读取前退出托盘程序可取得静止快照；不要直接编辑运行中的文件。当前设置页仅提供暂停/恢复和清除，旧单条管理接口兼容保留。

实际文件结构节选如下，所有文字和 ID 均替换，不是用户数据副本：

```json
{
  "version": 2,
  "enabled": true,
  "items": [{
    "id": "<脱敏 UUID>",
    "topic": "<脱敏主题>",
    "content": "<脱敏用户原话>",
    "kind": "communication",
    "origin": "automatic",
    "certainty": "explicit",
    "sources": [{
      "sessionId": "<脱敏 UUID>",
      "messageId": "<脱敏 UUID>",
      "createdAt": "<脱敏时间>",
      "quote": "<脱敏原话>"
    }]
  }]
}
```

完整文件还含 organizer、cursors、blocked，条目还含时间、允许状态、revisions、relatedIds 和可选 tags。它不是纯散文或数据库；凭证位于独立加密文件，不在该记忆 JSON 中。
