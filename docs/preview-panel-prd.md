# 预览面板 + AI 调试 MCP 方案

> 状态：已实现。目标是让 AI 在调试 Remotion 组件时用"实时 DOM + 确定性抓帧"替代"每次起 headless Chrome 渲染"；成片 / 音轨则改走真实渲染（见"渲染链路"）。

## 背景

现有预览链路都走主进程离线渲染：`src/main/mcpServers/caption-templates/runtime.ts` 用 `@remotion/renderer` 的 `renderStill` / `renderMedia` 配预构建 bundle（`resources/caption-templates/bundle`），`preview_caption_template` 的 `live_render: true` 出一条 mp4 要几十秒。调试动画效果时，这个反馈周期太长。

而模板本身就是纯 React 组件 + `useCurrentFrame()`（`src/main/mcpServers/caption-templates/remotion/index.tsx` 的 `CaptionVideo`），完全可以在渲染进程里实时跑：scrub 就是一次 React 重渲染，浏览器自己合成，不需要任何渲染管线。

## 目标与非目标

目标：

- 在**右侧面板**新增一个预览标签页，实时渲染 Remotion 组件（DOM，不走 headless 渲染）。
- 面板内**没有任何人类操作入口**：无轨道、无 seek、无播放/暂停控件。
- 提供 MCP 让 AI 调整场景（组件代码 + 媒体节点），并截图、截联系表、渲染成片、渲染音频片段。
- 单帧反馈从"起 Chrome 渲染"降到"seek + 一次 capturePage"。

非目标：

- 不替代成片渲染。`render_caption_template` / `draft-render` 仍是唯一出片链路。
- 不导出可编辑草稿。
- 不做时间轴编辑。

## 放置位置

宿主是 `src/components/Chat/ChatShell/WebPagePreview.js`：

- 标签页按 `activeTab.type` 在 `chat-web-preview__body` 里分发，现有类型见文件顶部常量（`file` / `web` / `artifact` / `new-tab` / `stats` / `workspace` / `skill-source`）。
- 新增常量 `MOTION_PREVIEW_TYPE = 'motion-preview'`，在分发链里加一个分支渲染新组件。
- `src/components/Chat/ChatShell/NewPreviewTab.jsx` 的 `entries` 加一项「预览」，走 `handleOpenSessionTab(MOTION_PREVIEW_TYPE)`，补 `previewTab.preview.title` / `description` 两个 i18n key。
- 面板形态参考 `ArtifactPreview.js`：纯展示、无控件。

标签页内容是一个 `<webview>`，加载独立的 `preview.html`（见"隔离"）。

## 架构

```
AI ──MCP──▶ PreviewServer (main, src/main/mcpServers/preview/)
               │  esbuild 编译 code
               │  IPC: 打开/激活预览标签页
               │  webContents.fromId(webviewId).capturePage()
               ▼
        主窗口 renderer ──▶ 右侧面板 MotionPreview 标签页
                              └─ <webview src=preview.html partition=...>
                                   React root
                                   ├─ 模块注册表（react/remotion 单例）
                                   ├─ 内置 node renderer
                                   └─ AI 组件（blob import）

成片 / 音轨（真实渲染，不经过面板）：
AI ──MCP──▶ PreviewController ──▶ renderPreviewScene（src/main/mcpServers/preview/renderer.ts）
               │  本地资产服务 serveCaptionAssets（workspace / readRoots 校验）
               │  openBrowser + selectComposition + renderMedia（预构建 bundle 里的 PreviewScene 合成）
               ▼
        .preview-captures/*.mp4 | *.wav
```

## 场景模型

场景 = `{ nodes, code? }`：

- `nodes` 是声明式媒体清单，默认由内置 renderer 渲染成 Remotion 节点。
- `code` 是可选 TSX，导出组件、拿 `nodes` 当 props，自己接管动画。
- 音频截取始终按 `nodes` 里的 audio / video 节点计算，不解析组件树 —— 这样 `OfflineAudioContext` 拿到的是精确的音量与时间区间。

```ts
type Scene = {
  width: number
  height: number
  fps: number
  duration_sec: number
  nodes: SceneNode[]
  code?: string                      // TSX 源码，export default 一个组件
  props?: Record<string, unknown>    // 透传给 code 组件
}

type SceneNode =
  | { id: string; kind: 'text';  start_sec: number; duration_sec: number; text: string; style?: TextStyle; transform?: Transform }
  | { id: string; kind: 'image'; start_sec: number; duration_sec: number; src: string; fit?: 'cover' | 'contain'; transform?: Transform }
  | { id: string; kind: 'video'; start_sec: number; duration_sec: number; src: string; trim_start_sec?: number; muted?: boolean; volume?: number; transform?: Transform }
  | { id: string; kind: 'audio'; start_sec: number; duration_sec: number; src: string; trim_start_sec?: number; volume?: number }

type Transform = { x: number; y: number; scale?: number; rotation?: number; opacity?: number }  // 像素，锚点为节点中心
```

时间单位在 schema 边界用**秒**，内部 `Math.round(sec * fps)` 换算成帧，返回状态里回显换算结果。理由：AI 写秒比写帧不容易算错，而 `useCurrentFrame()` 那一侧仍然按帧。

## 运行时编译

主进程 esbuild：

```ts
build({
  stdin: { contents: code, loader: 'tsx', resolveDir: workspaceRoot },
  bundle: true, format: 'esm', platform: 'browser', write: false,
  external: ['react', 'react-dom', 'react/jsx-runtime', 'remotion', '@remotion/*', /* 模板包 */]
})
```

external 通过 esbuild plugin（`onResolve` / `onLoad`）改写成 `window.__preview_modules['remotion']` 之类的引用，产物是普通 ESM，预览页用 blob URL 动态 `import()`。

**必须复用同一份 React / Remotion 实例**：`useCurrentFrame` 依赖 React context，Player 提供的 context 和 AI 组件必须来自同一个 `remotion` 模块实例，否则运行时报错。

错误回传：

- 编译错误：esbuild 的 errors（带行列）原样回传给 AI。
- 运行错误：ErrorBoundary + `window.onerror` / `unhandledrejection` 捕获，回传 stack。
- 兜底：同步死循环或长时间卡死 → 超时后重载 webview（不影响主界面，见"隔离"）。

限制：`platform: 'browser'` + 白名单 external，`electron` / node 内置模块 / `require` 一律编译期失败。

## 生命周期与抓帧时序

MCP 每次调用都要先保证预览标签页**存在且激活**：

```
preview_screenshot(frame)
  → 主进程 IPC: 打开面板 + 激活/创建 motion-preview 标签页
  → 等 webview dom-ready（renderer 把 webContentsId 报给主进程）
  → guest: player.seekTo(frame)
  → guest: await ensureReady()
           ├─ delayRender 队列清空
           ├─ document.fonts.ready
           ├─ 所有媒体 seeking === false && readyState >= 2
           └─ 连续两帧 requestAnimationFrame
  → 主进程: webContents.fromId(webviewId).capturePage()
```

抓帧只截 webview 自身的画面，不需要裁剪主窗口。

## MCP 工具

| 工具 | 入参 | 返回 |
| --- | --- | --- |
| `preview_set` | `{ nodes?, code?, props?, width?, height?, fps?, duration_sec? }` | `{ ok, compile_errors?, runtime_errors?, ready, fps, duration_in_frames }` |
| `preview_screenshot` | `{ frame \| time_sec, scale?, format? }` | 图片 |
| `preview_contact_sheet` | `{ frames: number \| number[], cols?, scale? }` | 拼图 |
| `preview_export_video` | — | 整个场景完整渲染的成片 mp4 路径（≤3600 帧、≤120 秒） |
| `preview_capture_audio` | `{ start_sec, end_sec }` | 局部渲染的 wav 路径（≤30 秒） |
| `preview_export_audio` | — | 整个场景的 wav 路径（≤120 秒） |
| `preview_close` | — | ok |

不需要 `preview_open`：面板标签页由 MCP 按需自动打开，用户只是在旁边看。

实现约定：

- `inputSchema` 用 `z.toJSONSchema(schema, { target: 'draft-7' })`，与 `src/main/mcpServers/caption-template.ts` 一致。
- 联系表用 sharp 拼（`util/build-remocn-previews.mjs` 已在用）。
- 视频 / 音频：走真实渲染（见下节），不再逐帧抓屏拼接。
- 截图默认**落 workspace 并以 base64 image content 返回**，不走 OSS 上传 —— 预览内容可能含用户素材，不应外发。

## 渲染链路（成片 / 音轨）

`preview_export_video` / `preview_capture_audio` / `preview_export_audio` 统一走 `renderPreviewScene`（`src/main/mcpServers/preview/renderer.ts`）：

- 复用 `caption-templates/runtime.ts` 的 `browserExecutable()` / `binariesDirectory()` / `acquireRenderSlot()` / `serveCaptionAssets()` / `resolveReadableFile()`。
- 合成是预构建 bundle 里新增的 `PreviewScene`（`src/main/mcpServers/preview/remotion/previewScene.tsx`），与 `CaptionTemplate` 同包，不额外增加体积；`NodeRenderer` 通过 webpack alias `@shared` 复用。
- 该合成在页面里安装 `window.__preview_modules`，所以 AI 代码编译产物（external 化的 react / remotion 等）与面板里跑的是同一套机制。
- 音轨片段 = `renderMedia({ frameRange: [start, end], codec: 'wav' })`，成片 = 整段帧区间（h264 + AAC），整轨 = `codec: 'wav'`。视频不做局部渲染：成片只能整段导出。
- 渲染期间不再 seek 面板，预览画面不会跳动；也不要求面板可见。
- 依赖本机 Chrome/Chromium（不自动下载），浏览器启动约 1–3 秒。

## 预览页 API 契约

主进程通过 guest webContents 的 `executeJavaScript` 调用，媒体读取走专用 preload：

```ts
window.__preview = {
  setScene(bundle: string | null, scene: Scene): Promise<{ errors: string[] }>
  seek(frame: number): Promise<void>
  ensureReady(timeoutMs: number): Promise<{ ok: boolean; pending: string[] }>
  getState(): { fps: number; durationInFrames: number; width: number; height: number; errors: string[] }
}
```

## 音频

音轨由 Remotion 渲染管线混音（`renderMedia` 的音频管线），不再在预览页里用 `OfflineAudioContext` 手工建图：

- 片段 = `preview_capture_audio`（区间），整轨 = `preview_export_audio`（整个场景）。
- 成片里的音轨由同一条管线混进 AAC。
- 已知边界：`nodes` 与 `code` 里用 `<Audio volume={...}>` 做的动态音量都能反映，但 `staticFile()` 未声明的本地路径不会被解析。

## 隔离

沿用浏览器标签页已有的 webview 隔离模式：

- `WindowService.setupContextMenu` 里的 `will-attach-webview` 现在对所有 webview 强制 `preload/webviewEnv.js`。需要按 `params.src` 分流：预览页用专用的 `src/preload/preview.ts`，只暴露媒体读取。
- webview 用独立 partition（建议**不用** `persist:`，预览内容含用户素材，不落盘）。
- `webPreferences`：`contextIsolation: true`、`nodeIntegration: false`。
- 媒体路径校验复用 `validatePath`（`src/main/mcpServers/filesystem/types`）+ workspace / readRoots，与 caption-template runtime 一致。
- 产物（截图 / mp4 / wav）只写 workspace，不外发。

附带收益：AI 写的代码跑在独立渲染进程里，卡死或死循环不会冻住主界面。

## 文件落点

- `src/main/mcpServers/preview/` — server、tools、scene schema、esbuild 编译、webview 控制、真实渲染（`renderer.ts` + `remotion/previewScene.tsx`）
- `src/preload/preview.ts` — 最小 preload（媒体读取）
- `src/renderer/preview.html` + `src/renderer/src/preview/` — root、模块注册表、内置 node renderer
- `src/components/Chat/ChatShell/MotionPreview.jsx` — 标签页内容（webview 容器 + webContentsId 上报）
- `WebPagePreview.js` / `NewPreviewTab.jsx` — 标签类型、分发分支、入口项、i18n key
- `electron.vite.config.mjs` — renderer input 加 `preview.html`，preload input 加 `preview.ts`

## 打包与体积

- `esbuild` 目前只是 vite 的间接依赖，pnpm 下需作为直接依赖安装；原生二进制要确认随包分发（asar unpack）。
- 渲染进程新增懒加载 chunk：remotion + `@remotion/player` + 模板包（kit / themes / captioneer），只在预览页加载，不影响主窗口首屏。

## 风险与验证清单

- [ ] 面板折叠（`InlinePreviewPane` 关闭时 `inert`）或标签页未激活（webview 带 `is-hidden`）时 webview 不渲染，抓帧会空白 → MCP 必须先打开面板并激活标签页。
- [ ] 主窗口被遮挡 / 最小化时 `capturePage` 是否拿到新帧。
- [ ] 视频节点帧对齐：退化成 `<video>` 后必须等 `seeked`（必要时 `requestVideoFrameCallback`），否则截到上一帧。
- [ ] 字体：字体文件经主进程读成 Blob URL 传给预览页，`document.fonts.ready` 之后再判定 ready。
- [ ] React / Remotion 单例：external 映射必须命中预览页注册表，不能被 bundler 打进产物。
- [ ] 单帧 `capturePage` 耗时与分辨率的关系，联系表是否需要降采样。
- [ ] AI 代码长时间同步阻塞的兜底（超时重载 webview）。

## 分阶段

- **M1 单帧闭环**：预览标签页 + 运行时编译 + `preview_set` + `preview_screenshot`。先暴露编译 / 单例 / 抓帧三类风险。
- **M2 联系表**。
- **M3 音频片段**。
- **M4 接入**：注册到 `src/main/services/agents/services/claudecode/tools/registry.ts` 与 `src/main/services/LocalAggregateMcpService.ts`，补权限与打包配置。

## 未决问题

1. `nodes` 时间单位最终用秒还是帧（当前方案：边界用秒，内部换帧）。
2. 截图返回方式：base64 image content 还是 workspace 路径 + 资源链接。
3. 是否复用 caption-template 的字体解析（`src/main/mcpServers/caption-templates/fonts.ts`）。
4. `code` 允许 import 的范围：模板包白名单，还是 node_modules 全量。
5. 预览标签页是否需要保留用户手动入口（当前方案：只在「新标签页」列表里加一项，主要由 MCP 自动打开）。
