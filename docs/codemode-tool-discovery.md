# Codemode 工具发现

## 目标

Agent 不再通过意图域选择工具。所有运行时 MCP 工具统一在宿主进程注册，只允许通过 Pi Codemode 按需发现和调用，避免把完整 MCP schema 放入主模型上下文。

## 工具面

主模型固定只看到：

- `AskUserQuestion`
- `codemode`

`Bash`、`Read`、`Write`、`Edit`、`Task` 等本地内置工具不再直接暴露。文件、网页、素材、草稿、媒体生成和系统能力均通过 Codemode 内的 MCP 工具完成。

前端 `direct_request` 快捷工具保持直连 MCP，不经过 Codemode。

## 发现流程

1. 使用 `searchTools(query, limit)` 搜索工具。
2. 搜索结果返回工具名、短描述和完整 input schema。宿主自动收集并内联发现结果，脚本不返回 schema 也不会丢失；纯发现调用的自定义输出由去重候选列表替代。
3. 直接根据 schema 构造参数；只有需要完整使用描述或缺少 schema 时才使用 `describeTool(name)`。
4. 使用 `tools[name](args)` 调用工具。

示例：

```js
return await searchTools("create blank draft", 5)
```

```js
return await describeTool("mcp__vectcut__draft-management__create_draft")
```

```js
return await tools["mcp__vectcut__draft-management__create_draft"]({
  name: "空白草稿"
})
```

## 人像抠像发现示例

已有视频需要保留人物、移除背景并输出透明视频时，搜索人像抠像能力，而不是视频生成：

```js
return await searchTools("person video background removal", 5)
```

```js
return await describeTool("mcp__vectcut__video-portrait-matte__submit_video_portrait_matte_task")
```

当前检索按工具名、描述和 input schema 的关键词匹配，不读取 PRD 或技能正文，也不自动理解同义词。若结果不匹配，应继续用 `portrait matting`、`human segmentation`、`transparent video cutout` 等专项词检索，并核对输入是否支持视频、输出是否透明。中文也可使用“人像抠像”“视频去背景”“人像分割”。只搜到图片／视频生成工具不代表不存在人像抠像能力，不应据此直接降级到临时本地实现或省略效果。

桌面该工具接受 URL、file URL 或绝对本地路径，默认输出透明 MOV；外部异步 `submit` / `task_status` 只支持公开 HTTP(S) 视频 URL 和 WEBM 输出，不承诺剪映透明兼容。参见[人像抠像工具说明](prd/mcp-tools/video-portrait-matte.md)。验证发现性不需要提交付费任务。

## 安全边界

Codemode 使用 QuickJS/WASM 沙箱。脚本不能直接访问宿主进程、文件系统、网络、模块加载器或环境变量，只能通过注册工具执行操作。

嵌套 MCP 调用继续经过现有权限校验、超时处理和文件变更快照。

## Schema 与结果边界

searchTools 现在为每个返回候选附带完整 `inputSchema`，不只限于前 1–2 名。不改变默认 5 个候选、20 个上限、排名算法、describeTool 返回值或工具权限检查，也不自动执行搜索结果。描述仍保留 240 字符摘要；需要完整使用说明时仍可调用 describeTool。

```js
// 返回候选及 schema，让下一轮模型直接构造执行参数。
return await searchTools('capture_frames_at_timestamps', 5)
// [{ name, description, inputSchema }]
```

schema 不截断，保留 required、枚举、嵌套约束及引用；没有 schema 的搜索条目明确返回 null，不编造可接受参数。宿主在每次 sandbox 内收集 searchTools/describeTool 的实际结果，按工具名去重（后一次结果覆盖前一次），独立于脚本的 return/text 投影。

成功的纯发现调用直接返回宿主捕获的候选数组，即使脚本只返回名称、过滤掉 schema 或不返回值，也不会丢失参数定义。该场景的自定义文本/投影由标准候选列表替代。包含实际工具调用或图片的混合调用，普通结果仍受 16 KiB 落盘保护，发现列表另作为完整内联文本追加。只有宿主捕获的目录数据绕过落盘，任意脚本文本、图片及普通 MCP 结果不豁免。发现列表没有额外截断上限；单次搜索仍最多 20 个候选，多次搜索累积的大 schema 会增加上下文负担。

结果 details 的 codemodeDiscovery 标记使预请求压缩保留最新 assistant/toolResult 批次的完整 schema，避免模型尚未读取就被摘要化。旧批次仍允许压缩；最新批次超过硬输入预算时明确报错，不静默裁剪 schema。

工具发现继续发送 ToolSearch、ToolDescribe 的 nested 开始、成功或错误事件；实际 MCP 调用继续发送开始、进度和终态事件。`codemodeDiscovery` 是结果与压缩的业务标记，不是诊断 trace。FirstTextTiming、CodemodeDiscovery、CodemodeTiming 和 bootstrap 性能日志已移除，业务错误日志及 token 计费链路保留。

Bash 工具描述现在无条件要求把大型 JSON、API 响应、转录和分析报告完整保存到当前工作区文件，只输出路径、状态、数量及下一步所需字段；避免 cat/tee/完整打印或再次全文读取，使用 jq 字段选择等有界提取。保留必要错误诊断。此规则是命令生成指导，不自动重定向命令、不保证模型遵从，也不改变原生 Bash 截断/超时、普通 MCP 落盘或发现 schema 内联策略。
