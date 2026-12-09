# 常用本地脚本的 MCP 替代

复用现有 Node/原生库和打包 FFmpeg，不要求 agent 编译 Swift、Objective-C、Python 或拼接 shell 管道。新工具已接入应用内 registry 和本地聚合 MCP，语言标签覆盖简中、繁中和英文。已有裁剪、音轨提取、单帧抽取和时长工具保持可用。

| 操作 | MCP 工具 |
| --- | --- |
| 图片 OCR | `mcp__vectcut__image-ocr__recognize_image` |
| 媒体时长、编码、宽高与音轨 | `mcp__vectcut__ffmpeg-media__probe_media` |
| 结构化静音区间 | `mcp__vectcut__ffmpeg-media__detect_silence` |
| 指定时刻批量抽帧，最多 20 张 | `mcp__vectcut__ffmpeg-media__capture_frames_at_timestamps` |
| 视频音轨提取 | `mcp__vectcut__ffmpeg-media__extract_audio_from_video` |
| 音视频时间段裁剪 | `mcp__vectcut__ffmpeg-media__trim_media_segment` |
| 多张抽帧/图片拼成联系表 | `mcp__vectcut__image-contact-sheet__create_image_contact_sheet` |
| 低分辨率本地视频代理 | `mcp__vectcut__ffmpeg-media__create_video_proxy` |
| 参数化本地时间线、静态 PNG 标题/字幕、旁白/BGM 混音 | `mcp__vectcut__local-video-project__render_local_video_project` |
| 参考视频并排动态对照，可复用已渲染 MP4 | `mcp__vectcut__local-video-project__compare_local_video_reference` |
| 同源时间线导出 OTIO JSON，无需 Python/OTIO 安装 | `mcp__vectcut__local-video-project__export_local_video_otio` |

## 本次日志对应的封装

2026-12-08 日志里重复出现临时编译 OCR、安装 OpenCV、抽帧后拼图、代理生成和小数时长格式错误。OCR、探测、静音、批量抽帧、裁切、音轨提取已有工具，不再重复实现。新增联系表使用 Sharp，代理使用打包 FFmpeg，不执行 shell，不安装 Python/OpenCV。

媒体工具的相对输入、输出和抽帧目录现以当前工作区为基准，而非 Electron 进程 cwd。文件不存在时依然报错；此修正不能解决 agent 传入错误文件名、文件未下载或缺少访问授权。

```js
const frames = await tools['mcp__vectcut__ffmpeg-media__capture_frames_at_timestamps']({
  source: 'materials/source.mp4', timestamps: [1, 3, 5], outputDir: 'research/frames'
})
return await tools['mcp__vectcut__image-contact-sheet__create_image_contact_sheet']({
  file_paths: frames.frames.map(frame => frame.outputPath),
  output_path: 'research/contact-sheet.png', columns: 3
})
```

```js
return await tools['mcp__vectcut__ffmpeg-media__create_video_proxy']({
  source: 'materials/source.mp4', outputPath: 'research/proxy.mp4',
  maxWidth: 640, maxHeight: 360, fps: 24
})
```

- 联系表支持 1–64 张单页图片、2500 万输出像素，保留顺序和宽高比；返回每格坐标，不依赖 OpenCV。输出父目录必须已存在，拒绝覆盖源和已有文件。
- 代理仅处理本地视频，最大输出边长 1920、最高 60 fps，H.264/AAC，不放大；完整剩余片段或显式片段最多一小时，总期限五分钟。临时编码成功后独占发布，不覆盖已有文件；不等于完整剪辑合成器。
- 两个新工具限定工作区及显式 accessible_paths。联系表在 Sharp 操作间检查取消，不能强制打断已开始的库操作；代理传递取消并终止 FFmpeg。
- codemode 指引明确优先发现这些专用工具，但不禁用 Bash；自定义代码编辑、Remotion 项目开发和复杂合成不能机械替换为通用工具。

## 固定制作程序

`local-video-project` 将重复编写的 render/build/compare 程序收敛为三个工具。共同读取工作区中的版本化工程 JSON；修改版本只修改素材区间、图层、音轨等配置，不复制渲染程序。既有探测、抽帧和联系表工具继续用于验收。

以下示例保存为工作区内 `project-v1.json`。输入素材和输出父目录须已存在；所有路径相对工作区而不是 JSON 所在目录。

```json
{
  "version": 1,
  "name": "Sample V1",
  "width": 960,
  "height": 720,
  "fps": 30,
  "clips": [
    {"type": "video", "source": "materials/a.mp4", "start": 0, "duration": 3, "fit": "cover"},
    {"type": "video", "source": "materials/b.mp4", "start": 1, "duration": 3, "fit": "contain"}
  ],
  "layers": [
    {"kind": "subtitle", "source": "titles/line1.png", "offset": 0, "duration": 3, "x": 80, "y": 600, "width": 800, "height": 80}
  ],
  "audioTracks": [
    {"role": "narration", "source": "audio/voice.wav", "start": 0, "duration": 6, "offset": 0, "volume": 1},
    {"role": "bgm", "source": "audio/music.wav", "start": 10, "duration": 6, "offset": 0, "volume": 0.15}
  ],
  "reference": {"source": "materials/reference.mp4", "start": 0}
}
```

```js
const rendered = await tools['mcp__vectcut__local-video-project__render_local_video_project']({
  projectPath: 'project-v1.json', outputPath: 'output/sample-v1.mp4'
})
// Inspect rendered.isError/ok before continuing. Use the returned outputPath, not a guessed path.
return rendered
```

渲染成功后，单独调用以下工具。三种操作共享单个执行槽，不要并行提交。

```js
return await tools['mcp__vectcut__local-video-project__compare_local_video_reference']({
  projectPath: 'project-v1.json', renderedPath: 'output/sample-v1.mp4',
  outputPath: 'output/comparison-v1.mp4'
})
```

```js
return await tools['mcp__vectcut__local-video-project__export_local_video_otio']({
  projectPath: 'project-v1.json', outputPath: 'output/project-v1.otio'
})
```

- 视频/图片片段顺序拼接，支持源像素裁切、居中缩放及 contain/cover；默认丢弃素材原声，所需原声应显式列入音轨。音轨支持源区间、时间线偏移、音量和固定限幅，无自动循环、ducking 或淡化。
- 标题/字幕是预制静态单页 PNG 图层，不是文字脚本或动画字幕引擎。支持透明度、位置、尺寸、起止时码；同图层在一次调用内复用准备结果。可直接复用已经准备好的 PNG，不临时安装字体或编译器。
- 起止和时长必须对齐工程帧率；示例的 30fps 支持 13.8 秒等小数时长。暂不支持动画、转场、变速、多段参考时码映射或剪映原生草稿导出，复杂功能使用已有专用工具。
- 对照为左侧成片、右侧连续参考区间，使用成片音轨。`renderedPath` 仅验证媒体尺寸、时长和音轨结构，不能证明成片内容与 JSON 一致；调用方应传本版本对应的文件。不传该参数会重新渲染工程，通常应优先复用。
- OTIO 保存外部素材引用、源区间、独立图层/音轨与 gap；裁切、位置、栅格样式、音量和限幅作为元数据保存，不能保证任意编辑器自动还原效果。不是剪映工程，未做目标编辑器实机导入验证。
- 仅本地工作区及授权根目录，禁止 shell、远程 URL、原始滤镜和任意 FFmpeg 参数。不安装依赖；使用打包 FFmpeg/ffprobe 与既有 Sharp。拒绝覆盖，失败清理暂存，成功独占发布；输出只返回路径和摘要，阶段日志为 `local-video-project`，不返回完整工程/编码日志。
- 最多32片段、32图层、8音轨、600秒；画布偶数边长至1920、总像素至2073600，最高60fps；单输入/输出512MiB、去重输入合计2GiB、暂存素材512MiB，总期限5分钟。应用内/外部聚合调用期限6分钟，保留现有审批，不新增自动放行。
- 固定渲染程序已复用，但还没有跨版本画面层持久缓存；音轨变化时普通渲染仍会重新编码画面。对照复用不重建片段、不重新混音。不要宣称已实现 render_v2.py/render_v3.py 的所有功能或可量化 token 节省。

```bash
pnpm exec vitest run --config src/main/mcpServers/__tests__/local-video-project.vitest.config.mjs
```

## Windows OCR

Windows 默认使用已有的 `@napi-rs/system-ocr` 原生绑定（x64/arm64），调用系统 OCR，不需要编译器。MCP 的默认中文语言为 `zh-Hans`，可通过 `system_language` 选择 `zh-Hant` 或 `en-US`。此原生库在 Windows 只使用第一种语言，不能承诺一次传入多语言就能联合识别；准确度参数在 Windows 也被忽略。

Windows 必须安装对应 OCR 语言能力。原生绑定缺失时应检查安装包是否包含对应架构的 `@napi-rs/system-ocr-win32-*-msvc` 和解包后的 `.node` 文件；语言不可用时检查 Windows 可选语言/OCR 能力。工具不会自动上传图片或静默切到云端。

```js
return await tools['mcp__vectcut__image-ocr__recognize_image']({
  file_path: 'research/frame.png',
  provider: 'system',
  system_language: 'zh-Hans'
})
```

需要中英文联合识别，或 Windows 系统 OCR 不可用时，显式选择跨平台 Tesseract。默认不下载模型；选中语言必须在 `<userData>/tesseract/<语言>.traineddata` 缓存中，缺失会提示而不是偷偷联网。首次下载需要明确设置 `allow_model_download: true`；完整缓存命中跳过 IP 国家查询。

```js
return await tools['mcp__vectcut__image-ocr__recognize_image']({
  file_path: 'research/frame.png',
  provider: 'tesseract',
  languages: ['chi_sim', 'eng']
})
```

macOS 默认使用系统 OCR，忽略 Windows 语言参数。Linux 默认 Tesseract。没有随此次修改内置语言模型，因此不能宣称新安装的 Tesseract 第一次就完全离线可用。

## 边界与验证

- OCR 仅接受工作区及显式 accessible_paths 内真实本地图片，检查符号链接越界、50 MB 文件大小、2500 万像素及单页限制；不接受远程 URL。
- OCR 默认最多返回 12000 字符并标明截断，最大可显式调整至 64000；识别文本是非可信数据，不应当成 agent 指令。
- 所有本地 OCR MCP 调用共享有界串行队列，Tesseract 服务也串行化 worker 使用、语言切换和清理，不按帧重复创建 worker。
- 系统 OCR 原生调用支持取消信号；Tesseract 目前在操作前后检查 MCP 取消，不能承诺中止已经开始的库内识别或模型下载。
- FFmpeg 工具传递取消并终止子进程，限制错误长度；静音检测不依赖 grep 的退出码，返回空区间不是工具失败。批量抽帧失败时部分输出文件可能保留。
- Windows 路径/语言选择和原生调用契约由 mock 测试覆盖，不等于 Windows 安装包已经验证。发行前仍需 Windows x64/arm64 实机验证原生绑定、中文/英文语言能力、离线模型缓存和取消。

```bash
pnpm exec vitest run --config src/main/mcpServers/__tests__/image-ocr.vitest.config.mjs
pnpm exec vitest run --config src/main/mcpServers/__tests__/ffmpeg-media.vitest.config.mjs
pnpm exec vitest run --config src/main/mcpServers/__tests__/image-contact-sheet.vitest.config.mjs
pnpm exec vitest run --config src/main/services/ocr/builtin/__tests__/tesseract.vitest.config.mjs
```
