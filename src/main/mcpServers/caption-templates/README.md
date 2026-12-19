# 本地字幕动画 MCP

`caption-template.ts` 提供固定模板目录、动态预览和视频合成，不接受任意 JSX、CSS 或远程模板代码。

## 接口

### 基线对齐

预览和成片共用浏览器文字排版。字体加载完成后，渲染器测量 CSS 字体基线，普通逐词行按基线对齐，逐词缩放围绕基线进行；不按每个词的可见墨迹顶端拼图。无需 Agent 计算 ascent 或生成单词图片。倾斜、弹跳位移和动态主次排版的刻意错位仍保留。

真实 Chrome 基线回归：`CAPTION_TEMPLATE_BASELINE=1 pnpm exec vitest run --config src/main/mcpServers/__tests__/caption-template.vitest.config.mjs src/main/mcpServers/__tests__/caption-template-baseline.test.ts`。

- `list_caption_templates`：返回紧凑文本索引（模板 ID、中文名、描述、动效族、默认样式，字体 ID 与 CJK 支持），不启动浏览器，并内联前 10 个模板的九宫格 JPG；其余模板走 `preview_caption_template`。
- `preview_caption_template`：默认返回预置九宫格 JPG（`template_id` 单张或 `template_ids` 最多 10 张，不启动浏览器）；`live_render:true`（仅单个 `template_id`）返回短 MP4、JPG 海报和 MCP 图片内容，默认使用中文示例。
- `render_caption_template`：使用同一套模板将字幕烧录到本地视频，返回 MP4 路径和 `file://` 链接。

每个应用进程最多同时运行两个预览/成片任务，更多任务按先来先到自动排队，不再因另一任务占用直接报错。每个任务独立浏览器、素材服务和临时目录；排队可取消，等待时间计入原有超时。并行任务须使用不同输出路径，不覆盖已有成片；每个视频内部仍使用两个帧渲染 worker。4K/长视频同时渲染会增加 CPU 和内存负担。

### 样式参数 (Style)

所有接口支持可选的 `style` 对象：

- `font_id`: 字体 ID（如 `huninn`），见 `list_caption_templates`。
- `font_size`: 字号，默认 `64`。
- `color`: 文本颜色，十六进制格式（如 `#ffffff` 或带透明度的 `#ffffff80`）。
- `highlight_color`: 高亮/胶囊颜色，十六进制格式（如 `#e8bd62`）。
- `background_color`: 独立的文字框背景色，目前仅适用于 `captioneer-tutorial-typewriter`，默认透明 `#00000000`。支持六位或八位十六进制色值，例如 `#00000080`；不改变视频背景，不使用高亮色作为背景。该模板的光标始终占位，闪烁不改变文字宽度，光标颜色跟随 `color`，默认不附加边框。
- `position`: 字幕位置，可选 `top`, `center`, `bottom`（默认）。
- `padding`: 胶囊或背景高亮的内边距，默认 `12`。调小此值可使胶囊更紧凑。
- `stroke_width`: 文字边框宽度（像素），默认 `0`（内置模板会自动根据字号计算一个合适的默认值）。
- `stroke_color`: 文字边框颜色，十六进制格式（如 `#000000`）。
- `shadow_color`: 文字阴影颜色，十六进制格式。
- `shadow_blur`: 文字阴影模糊半径（像素），默认 `0`。
- `max_tokens_per_page`: 每页最大单词/字符数，默认 `12`。

```json
{
  "template_id": "karaoke",
  "video_path": "input.mp4",
  "captions": [
    {
      "text": "你好",
      "start_ms": 500,
      "end_ms": 1500,
      "words": [
        { "text": "你", "start_ms": 500, "end_ms": 900 },
        { "text": "好", "start_ms": 900, "end_ms": 1500 }
      ]
    }
  ],
  "output_path": "artifact/captioned.mp4",
  "style": {
    "font_id": "poppins",
    "font_size": 64,
    "color": "#ffffff",
    "stroke_width": 2,
    "stroke_color": "#000000",
    "shadow_blur": 10,
    "shadow_color": "#000000"
  }
}
```

字幕来源三选一：`captions`、`srt_path`、`text`。`text` 可搭配 `start_ms/end_ms`，省略时覆盖视频全长。全部时间均为视频绝对毫秒；字幕不允许重叠，逐字时间必须位于所属字幕区间内。完整文本和 words 必须一致，允许 words 省略词间空白，由原文本补回。

## 24 项固定预设（按动画家族去重）

目录版本 `2.0.0`，完整 ID、中文名、动画家族、来源和默认样式由列表接口返回，定义位于 `catalog.ts`。同一动画家族只保留一个代表预设，配色/字号变体已删除，需要不同配色时用 `style` 覆盖。

| 来源 | 数量 | ID 示例 | 固定版本 |
| --- | --- | --- | --- |
| 原有实现 | 6 | `word-highlight`、`popping-word`、`moving-pill`、`karaoke`、`basic`、`sticker-explosion` | 本地目录版本 |
| Remotion Captions Kit | 8 | `kit-HighlightBox`、`kit-KineticSlam`、`kit-NeonGlow` | `1.0.0` |
| Remotion Captions Themes | 2 | `themes-kinetic-01`、`themes-soft-ai` | `1.0.8` |
| Remotion Captioneer | 8 | `captioneer-music-wave`、`captioneer-tutorial-typewriter`、`captioneer-documentary` | `1.1.0` |

这是 24 项有来源的预设，每项对应一个独立动画家族。动态主次排版按文字长度和位置等规则选择强调，不做语义理解。

省略 `style` 时保留预设默认样式；只传 `style.font_id` 不会重置预设颜色、位置或字号。用户显式提供的每个字段才覆盖对应默认值。`captioneer-tutorial-erase` 只在最后一个词结束后的字幕静默余量中擦除，没有余量时不提前擦掉正在说的文字。

## 自带字体

预览和成片均支持 `style.font_id`，使用 `resources/fonts/FONT_MANIFEST.json` 中的 `slug`，例如 `poppins`、`roboto`、`montserrat`。先调用列表工具查看 `fonts`，包含家族、分类、可变字体标记和 CJK 覆盖声明。默认 ID 为 `noto-sans-cjk-sc`，对应原有 Noto 中文字体；它不需要出现在 manifest 中。

字体文件根据 manifest 的 `file` 相对于 `resources/fonts/` 定位，允许 TTF、OTF、WOFF、WOFF2，包括方括号命名的可变字体。禁止 URL、绝对路径、目录穿越、越界符号链接、重复 ID。未知 ID、文件缺失或 manifest 损坏直接报错，不静默替换。新增字体只需随资源分发并更新 manifest，无需将所有字体复制进 Remotion bundle；清单每次调用重新读取，不修改字体资源和授权文件。

渲染器通过随机令牌的本地 HTTP 地址加载选中字体，等待主字体和 Noto 回退字体加载完成，并检查原生 `FontFaceSet` 就绪后计算字号、排版及移动胶囊位置。不使用“与系统回退字体尺寸不同”推测是否加载，避免中文等宽字体被误判。预览和成片使用同一逻辑，返回 `font_id/font_family`。

当前 manifest 已包含中文字体，例如 `huninn`、`iansui`、`dymon-handwriting`、`nanxi-chuxiasong`。CJK 覆盖声明综合 `group/category` 与 `subsets`，避免上游仅提供 `latin` subsets 时误判。列表同时保留 `coverage_check`、`license_file`、`license_provenance` 等已有审计元数据；它们是清单声明，不代表渲染器重新验证完整字库或授权。

只有写入 manifest 的字体会进入接口，目录里未列出的字体不会自动扫描。选择 Latin-only 字体不会改变中文字形；缺字仍由 Noto 回退。中文字体是否覆盖所有生僻字不能仅凭 CJK 分类保证，GB2312 一级覆盖报告也不等于完整 Unicode 覆盖。

无 words 的字幕使用区间内按字符长度加权的估算时间，返回 `timing: estimated` 和警告，不代表语音对齐。中文估算按字拆分，英文按词拆分。真实中文逐字 KTV 需提供字级时间戳。本服务不做 ASR 或强制对齐，可接现有字幕识别工具的 UTF-8 SRT。

输入只允许工作区或会话显式提供的只读路径，输出只允许工作区。外部聚合服务使用应用的 `Data/local-mcp-workspace`，需先将输入下载或复制至该工作区。默认输出 `artifact/caption-templates/`。源视频不变，已有输出不覆盖；音视频以 H.264/AAC 重编码，默认 30 fps，原始分辨率不变。限制 10 分钟、4K 像素数、偶数宽高；同时只执行一个渲染，忙时返回错误。预览最多 5 分钟，成片最多 30 分钟；调用方也应设置至少 31 分钟超时。取消、错误与超时关闭浏览器和临时媒体服务，清理中间文件。

## 运行和打包

```bash
pnpm run build:caption-templates
pnpm run typecheck:caption-templates
pnpm exec vitest run --config src/main/mcpServers/__tests__/caption-template.vitest.config.mjs
CAPTION_TEMPLATE_SMOKE=1 pnpm exec vitest run --config src/main/mcpServers/__tests__/caption-template.vitest.config.mjs src/main/mcpServers/__tests__/caption-template.smoke.test.ts
```

完整逐样式真实渲染矩阵需要显式开启，默认基础测试不会启动这些昂贵的渲染：

```bash
CAPTION_TEMPLATE_MATRIX=1 CAPTION_TEMPLATE_VALIDATION_DIR="$PWD/.caption-template-validation/manual" pnpm exec vitest run --config src/main/mcpServers/__tests__/caption-template.vitest.config.mjs src/main/mcpServers/__tests__/caption-template-matrix.test.ts
```

可追加 `CAPTION_TEMPLATE_MATRIX_GROUP=builtin|kit|themes|captioneer` 中的一个值分组执行。输出包含逐项 JSON 结果、预览和成片 MP4、PNG 海报及长句截图。输出目录允许保留用于复核，已加入 Git 忽略；重复执行自动生成新的视频路径。验证范围和本次结果见 `VALIDATION.md`。

`dev`、`build:vite` 自动预编译 Remotion bundle 到 `resources/caption-templates/bundle/`，安装包通过既有 `extraResources` 分发。模板使用随包 Noto CJK 或 manifest 中指定的本地字体，不访问 Google Fonts。Remotion compositor 通过 ASAR 解包与 `binariesDirectory` 运行；新增 Remotion 依赖版本必须保持一致，并重新编译 bundle。

需要本地 Chrome/Chromium，默认查找常见安装路径，也可在启动应用前设置 `CAPTION_TEMPLATE_BROWSER_EXECUTABLE` 指向 Chrome、Chromium 或 Chrome Headless Shell。不会自动下载或安装浏览器。需要现有随包 ffprobe。媒体只通过带随机令牌的 loopback HTTP 地址供本地渲染器读取，接口不暴露任意文件目录，不上传素材。

## 模板来源与授权

`remotion/index.tsx` 复用并合并了 Remotion 官方 Elements 的布局、逐词高亮、弹出 spring 及移动胶囊的测量/插值实现，2026-11-28 获取：

- https://www.remotion.dev/elements/captions/word-highlight-captions.md
- https://www.remotion.dev/elements/captions/popping-word-captions.md
- https://www.remotion.dev/elements/captions/moving-pill-captions.md

改动：替换在线 Montserrat 为随包中文字体；固定输入协议和样式参数；使用上游准备的分页与字幕结束边界，避免跨长停顿残留；统一预览与成片。`karaoke` 为本地连续遮罩扫色扩展，`basic` 为本地无动画分支，不能称为官方模板。移动胶囊保留按帧计算的 spring，而非依赖播放历史或 CSS transition。

新增三个社区包为 MIT 授权；构建时将对应发布包的 LICENSE 汇总到 bundle 中的 `THIRD_PARTY_LICENSES.md`。具体仓库 URL 和版本在每项目录记录中，不将官方 TikTok 完整项目计作几十种字幕模板。

兼容补丁通过 `pnpm.patchedDependencies` 固定在 `patches/` 中，重新安装仍会应用：

- Captioneer：增加浏览器安全的组件/预设入口，避免引入 Whisper 和 Node provider；打字机按词时间和 Unicode 字素显示，保留原文空白；擦除只使用静默余量；逐词 spring 使用词局部帧。
- Themes：字体测量与绘制使用同一本地字体，主词判断支持 Unicode，不擅自删除 filler；Beast 支持颜色覆盖。
- 适配层：禁用依赖播放历史的 CSS transition/animation，保留逐帧计算效果；统一中文间距、字号适配、位置和绝对时间戳。Captioneer 的 React/Remotion 依赖通过 overrides 与项目版本统一。

本文件不替代上游许可证。Remotion 及官方模板使用须遵循上游授权，模板免费不代表任意规模公司免费商用：https://www.remotion.dev/docs/license 和 https://www.remotion.dev/pricing 。字体资源的分发授权见 `resources/fonts/`；本次不修改已有字体资源。
