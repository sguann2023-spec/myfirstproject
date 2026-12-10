# 字幕预设验证记录

日期：2026-11-28。环境：本机 macOS、本地 Google Chrome、Remotion 4.0.547。记录针对固定发布包与兼容补丁，不代表未来上游版本。

## 实际结果

| 分组 | 逐项真实渲染通过 | 包版本 |
| --- | --- | --- |
| 原有样式 | 5 / 5 | 本地目录 2.0.0 |
| Captions Kit | 11 / 11 | 1.0.0 |
| Captions Themes | 12 / 12 | 1.0.8 |
| Captioneer | 23 / 23 | 1.1.0 |
| 合计 | 51 / 51，无重复 ID | |

另外，基础测试 76 项通过；单独启用的真实 smoke 测试 8 项通过；`pnpm run typecheck:caption-templates` 通过。基础测试默认跳过 51 项矩阵和 8 项 smoke，不应把默认跳过计作真实渲染通过。

工具展示名称回归 72 项通过，包含字幕接口简体中文、繁体中文、英文名称。`pnpm run build:caption-templates` 成功生成 bundle 和第三方许可证文件。

`pnpm run build:main` 完成产物输出，但其脚本使用 `--noEmitOnError false || true`，因此退出码 0 不代表类型检查通过。本次输出仍有其他模块的类型错误（例如 API validator、Mistral、ShortcutService），未报出字幕服务或字幕目录的类型错误；未修改这些无关模块来掩盖构建问题。

## 每项检查

- 通过真实 MCP 接口生成 360×640、2 秒中文预览 MP4 和 PNG 海报，使用 `dymon-handwriting` 字体。
- 将显式字时间戳字幕烧录进 360×640、3 秒视频，使用 `huninn` 字体；ffprobe 检查 H.264、音轨、尺寸及输出时长。
- 抽帧比较确认字幕区间有显示，1.5 秒的中间停顿和 2.9 秒的结束后画面没有字幕残留。
- 同帧对比 Noto 和 `dymon-handwriting`，要求有实际像素差异，避免只验证返回的字体 ID。
- 先渲染目标帧，再回看较早帧，重新渲染目标帧，要求 PNG 完全一致。
- 中文长句混合英文按 8-token 分页，检查目标帧成功生成并含可见内容，保留截图用于复核。

## 产物和边界

本次产物位于项目 `.caption-template-validation/2026-11-28/`。最终分组记录为 `report-builtin.json`、`report-kit.json`、`report-themes.json` 和 `report-captioneer.json`，共 51 个通过的唯一模板 ID。早期 `report-all.json` 是字体对比测试工具修复前的记录，不是最终结果。

测试工具修复了重复 still 渲染时只更新 `inputProps` 而未更新已解析 `composition.props` 的问题；修复后重新执行四个分组。

本次未完成所有海报与长句截图的逐项人工视觉验收。像素变化不证明文字完整可读，也不证明所有画幅下无裁切；长句检查不是几何包含性验证。未覆盖 Windows、正式安装包、全部字体、生僻字、全部画幅和长视频性能。需要本地浏览器与 FFmpeg/ffprobe，素材不上传。
