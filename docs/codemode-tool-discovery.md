# Codemode 官方扩展接入

## 工具面与执行边界

宿主加载 `@earendil-works/pi-coding-agent` 的官方 `createCodemodeExtension({ mode: 'on', models: false })`，由官方 `AgentSession` 管理发现、参数校验、嵌套调用和 QuickJS 执行。主模型保留 `Bash`、`Read`、`Write`、`Edit` 和 `codemode`；支持图像的模型另有 `ReadImageAsContent`。MCP 工具以 codemode exposure 注册。

执行会话只重放宿主已经发出的单个 codemode 工具调用，不请求模型，也不接管主会话历史、技能或压缩。`models.*` 关闭。父调用通过队列串行执行；脚本内的独立工具可并发。

## 无应用工具授权层

VectCut 不再维护工具授权回调、预批准名单、权限模式、审批 IPC 或工具授权界面，也不安装“始终允许”的替代回调。原先依赖 AsyncLocalStorage 的嵌套权限扩展及临时工具包装已删除。

注册工具自己的 execute 路径负责调用文件变更快照等执行前逻辑，因此 SDK 重建工具列表不会覆盖这些逻辑。取消信号仍由官方工具流水线传给实际工具，执行前后检查取消状态。参数校验、工作区路径校验、账号/API 认证及沙箱隔离不是工具审批，不在删除范围内。

`AskUserQuestion` 是独立的交互工具：执行时发送 `user-question:request`，渲染端用 `answerQuestion` 提交答案，完成后发送 `user-question:result`。问题约束由主进程保存，渲染端只提供答案；选择、文本、上传、视频模型选择器和问题持久化均保留。等待用户输入不会借用授权结果或 allow/deny 决策。调用取消时清理等待并拒绝迟到答案。

## 发现和结果

使用官方 `searchTools` / `describeTool` 查看工具和 schema，再调用 `tools[完整工具名](参数)`。不复制官方排名或实现额外发现层。没有 outputSchema 的工具返回文本，有 outputSchema 的工具可返回 structuredContent。以实际 schema 和结果为准。

官方嵌套事件投影为宿主开始、进度、成功、错误事件。保留 nested record、usage 和完整输出路径。脚本返回的 isError 在 PI core 的结果 hook 中投影成实际错误状态，避免把超时或失败记录成成功。

官方 codemode-store 的成功写入保存到宿主 DurableSession。每次执行沿真实父链恢复当前分支，排除兄弟分支；失败不提交 store 写入。成功工具的副作用不会因后续脚本失败自动回滚。

## 隔离与落盘

QuickJS/WASM worker 仍负责脚本隔离、内存限制、排队、取消和超时。脚本不能直接访问 process、require 或 fetch；文件和网络操作通过实际注册的工具。

```js
// @options: {"max_output_tokens": 1000, "timeout_ms": 60000}
return await tools['mcp__vectcut__example__tool']({ /* 根据 describeTool 的 schema 填写 */ })
```

超限文本由官方输出写入器保存，宿主保留大体积 MCP 结果落盘和上下文投影。

## 2026-12-11 验证

- 官方真实 AgentSession 和 QuickJS 回归：11 项通过，包括串行/并发嵌套调用、参数校验、取消、CPU 超时、store 分支恢复、usage 和输出落盘。
- 独立问题服务：6 项通过；工具面：4 项通过。
- loopback 模型、MCP transport 和问题取消的定向集成测试：6 项通过。
- 消息工具生命周期：47 项通过；压缩回调/显示：22 项通过；提问通知：7 项通过；等待状态：5 项通过；频道处理：16 项通过。
- 提问卡片 94 项通过，2 项样式测试失败；两项在原始代码快照中也失败。较大的 harness 集存在 38 项既有失败，主要为 SDK/API 兼容性；本次与原始快照做过对照，不宣称全仓测试通过。
- 主进程、预加载和前端完整构建通过（Node 堆上限 8 GiB），输出在工作区 diagnostics 下；不覆盖运行中的 out，也不自动重启。

历史数据库不执行破坏性删列，旧记录保留；源码模型、运行时、界面和新写入不再提供权限配置。应用重启/重编译后才加载修改，未执行真实抖音搜索或任何发布操作。
