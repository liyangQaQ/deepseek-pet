# 会话与原始历史

源码核对：2026-10-19。实现：main/conversations.ts、conversation-storage.ts，类型：shared/conversations.ts。

- companionId 为持久身份；进程重启回 primarySessionId 主会话。窗口重开、配置/角色/密钥变化不创建会话。
- 新会话是独立支线；删除当前选择剩余会话，删除最后一条生成空会话，删除主线重新指定主线，身份保留。忙碌或存储失败拒绝操作。
- 用户消息先保存 pending，成功再保存助手消息，失败保留 failed。重启将中断标为失败，不自动重发。
- UI 每页 50 条，顶部历史控件区分加载、失败重试和已到最早；前插按可见消息锚定，离开底部阅读时不强制跟随。同会话刷新保留已展开窗口，切会话仍重新进入最新页。草稿只在当前窗口生命周期内按会话保留。模型输入见 [上下文](CONTEXT_SYSTEM.md)。

## 存储与恢复

运行文件位于 app.getPath('userData')：conversation-manifest.json 保存状态和提交字节范围，conversation-history/UUID.jsonl 追加带校验的消息修订。旧 conversations.json 迁移后保留原件，新归档不沿用旧单文件 32 MiB 总量限制，旧文件迁移仍有限额。

先追加并同步消息，再原子提交 manifest。未提交尾部不回放，下次转新段；已提交缺失/截断/校验损坏保留原件并报错，不重置为空。

历史是本地明文，删除从活动历史及后续请求移除，不代表安全擦除旧修订或迁移原件。记忆、摘要、配置和凭证分开。启动仍全量回放，更新仍克隆/比较，UI 分页不证明后端增量化。多年数据、断电及安装升级未验收。

验证入口：npm test；构建后 npm run test:pet:smoke -- --sessions 验证隔离双进程恢复。实际结果见 [交接](PROJECT_HANDOFF.md)。
