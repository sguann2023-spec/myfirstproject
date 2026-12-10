# Codemode 官方扩展接入

## 实现与工具面

依赖固定为 `@earendil-works/pi-coding-agent@1.9.0`。宿主原生动态导入该包，由官方 `createCodemodeExtension({ mode: 'on', models: false })` 注册 codemode，官方 `AgentSession` 提供扩展上下文及嵌套工具流水线。项目不再实现 `buildCodemodeTool`、自行构造沙箱或维护发现排名，也没有失败回退。

主模型保留现有 `Bash`、`Read`、`Write`、`Edit` 和 `codemode`；支持图像的模型还可见 `ReadImageAsContent`。MCP 工具在执行会话中以 `codemode` exposure 注册，不直接作为主模型工具声明。脚本目前只调用已桥接的 MCP 工具，主模型原生工具不重复注册到脚本。前端 `direct_request` 保持直连 MCP。

官方执行会话仅用于 codemode，不请求模型、不接管主对话循环。通过公开 `Agent.prompt` 和 `createAssistantMessageEventStream` 本地重放宿主已发起的单个工具调用，`finishTurn` 在该批结束后停止。主对话、技能、压缩和 SQLite 历史仍属于现有宿主适配器。`models.*` 明确关闭，不能据此宣称启用了官方分类器、图片模型调用或完整对话管理。

## AgentSession 桥接

- `DefaultResourceLoader` 只加载指定的官方 codemode 和宿主权限扩展，不发现用户/项目扩展或技能。
- `bindExtensions` 启动官方扩展；明确激活 codemode，并将官方 `before_agent_start` 生成的 catalog section 加入主模型系统提示。
- 每次脚本运行，从宿主历史取得真实发起该调用的 assistant 消息；缺失时直接报错，不伪造发起消息。
- 通过公开 `wrapRegisteredTool` 包装官方定义，执行上下文仍调用官方 `ctx.executeTool`。参数校验、嵌套调用 ID 和执行事件由官方流水线生成，不访问私有 recorder 或事件处理方法。
- 权限扩展接回 `canUseTool`，通过 AsyncLocalStorage 取得 `ctx.executeTool` 的实际嵌套 signal；沙箱 `timeout_ms` 和父调用取消均取消权限等待，并等待嵌套事件收尾。自动批准返回同一个 `updatedInput` 对象时不清空参数，直接工具也使用此保护。
- 官方 nested execution 事件投影为宿主开始/进度/成功/错误事件；查询结束和引导失败时释放执行会话。
- 官方 `codemode-store` 成功写入转存到宿主 DurableSession；每次执行通过公开 `getLeafId/getEntry` 沿完整父链恢复当前分支，不使用 compaction 截断的模型历史，也不混入兄弟分支。脚本失败不提交 store 写入。
- 父结果经过官方 `message_start` 和 `agent_end` 生命周期，由官方回收 nested record、汇总 usage；宿主保留 `details.nestedCalls`、顶层历史 `nestedCalls` 和 `usage`。执行会话串行运行父调用，复用 ID 不继承上次记录。

## 发现与执行

优先按官方描述使用 `api(...)`。工具 namespace 是完整 MCP 前缀，如 `mcp__vectcut__video`。兼容发现全局由官方实现，不再由宿主复制实现。

```js
return await api({ query: 'generate video' })
```

```js
return await api('mcp__vectcut__video__generate_video')
```

```js
return await tools['mcp__vectcut__video__generate_video']({ /* 按实际 API 声明填写 */ })
```

`api()` 使用官方紧凑 TypeScript 声明与排名。`searchTools`、`describeTool`、`describeNamespace` 和 `ALL_TOOLS` 也是官方能力。只有脚本 `return` 或 `text()` 的输出回到模型，宿主不再自动追加 schema，也不再把纯发现调用的自定义输出替换为候选数组。旧 `codemodeDiscovery` 历史兼容逻辑仍保留，但新调用不生成该标记。发现全局不额外伪造 ToolSearch/ToolDescribe 工具事件；实际 MCP 调用仍有嵌套执行事件。

真实工具目录测试记录了官方 BM25 的语义歧义：`remove person`、`transparent cutout` 会先命中视频抠像，`replace person in reference video` 会先命中图片编辑，但相应图片/视频生成工具仍在候选中。宿主不纠正官方排名。调用前必须查看 API 的输入媒体类型和能力范围，不能把第一名当成意图判定；明确的抠像、调色和多数图片编辑查询仍有针对性测试。

没有 `outputSchema` 的工具在脚本内返回文本；有 `outputSchema` 和 `structuredContent` 的工具返回结构化内容。脚本应检查实际结果和错误，不假设所有 MCP 结果都是对象。

## 安全与落盘

官方 QuickJS/WASM worker 负责脚本隔离、内存限制、worker 排队、取消、超时和输出格式。脚本不能直接访问宿主 process、require 或 fetch；文件/网络操作仍必须通过已注册 MCP 工具和宿主权限。

脚本选项采用官方 snake_case：

```js
// @options: {"max_output_tokens": 1000, "timeout_ms": 60000}
return await api({ query: 'person video background removal' })
```

官方默认输出预算为 10000 tokens，超限文本由官方保存到临时文件并给出 `details.fullOutputPath`。宿主另外保留既有 16 KiB MCP/脚本结果落盘和模型上下文 artifact 投影；两者可能同时产生文件，不改写官方截断算法。成功工具的副作用不会因后续脚本失败自动回滚。

## 验证边界

针对性测试使用真实 npm 官方扩展、AgentSession 和 QuickJS worker，覆盖执行、发现、拒绝/改参、同对象自动批准、嵌套进度、权限超时取消、CPU 超时、压缩后 store 恢复及分支隔离、失败不提交、父调用 record/usage 和复用 ID，以及完整输出文件。生产 harness 测试通过 loopback HTTP 模型响应和真实 MCP transport 验证结果、nested record 和 custom entry 进入宿主历史。SQLite 额外覆盖普通 compaction 和 retainedTail compaction，不请求付费服务。

本次 review 修复验证：四项新增回归先在旧实现上失败，再由修复转绿。项目自带 Electron 的 `ELECTRON_RUN_AS_NODE=1` 运行 Vitest，11 个文件、614 项测试全部通过，覆盖上述官方扩展、生产 harness、查询投影、权限、落盘、DurableAgent、压缩、SQLite，以及三个真实 MCP 目录的发现性测试。普通 Node 下 SQLite 原生模块 ABI 不匹配（136 对 127），因此改用现有 Electron，而不是重编译或更换依赖。全仓 `tsc -p tsconfig.main.json --noEmit` 仍有未修改模块的错误，本次修改模块不在错误列表中；新桥接文件无编辑器诊断，既有文件仍存在旧版 SDK 类型缓存等诊断；`git diff --check` 通过。

Electron 安装包中的 WASM/worker 资源、Windows 和 macOS 双架构实机运行需单独验证；不能仅凭 Node 单测宣称这些发行路径已可用。现有 asarUnpack 规则保留。
