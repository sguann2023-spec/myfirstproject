# 字体资源库

当前 `FONT_MANIFEST.json` 登记 54 款字体：10 款拉丁字体和 44 款中文字体。每个家族优先保留一个用于字幕的字体版本。默认中文字体与清单中的 `noto-sans-sc/NotoSansCJKsc-Regular.otf` 共用同一份文件，不重复计入清单数量。

## 授权和分发

- `google/` 中的 10 款拉丁字体来自 Google Fonts；其他目录包含之前下载的中文字体及用户提供的 30 款新增中文字体。
- 本次用户确认所提供字体均采用 OFL。每款新增字体保留 `OFL.txt`、`FONT_INFO.json` 和包内有效的 `source-notices/` 材料。
- 原包缺少有效 OFL 正文时，`OFL.txt` 包含标准 OFL 1.1 条款及字体内部声明，并明确记录用户确认的授权来源；它不是伪称作者提供的许可证原件。具体来源见 `license_provenance`。
- 允许商业使用、嵌入应用、随收费软件打包分发。发布程序时，请保留每个字体目录中的 `OFL.txt`，其中包含对应的版权声明。
- 不能将字体本身单独出售。修改字体时须遵守许可证中的保留字体名称等要求；字体软件及其修改版本须维持 OFL 授权。
- 使用这些字体不会要求你的程序源码使用 OFL 授权。许可证原文是具体授权条件的依据。
- 包中的 GitHub 429/404 错误页面不作为授权材料复制。未对原有 `noto/` 文件的来源和授权进行重新核验。

## 字体选择

- 保留的拉丁字体：Roboto、Open Sans、Lato、Montserrat、Poppins、Playfair Display、Lora、Fira Code、JetBrains Mono、Dancing Script。
- 新增中文字体优先选择静态 TTF/OTF、中文版本和常规字重；单文件不超过 50 MiB。没有复制重复压缩包、安装程序或同一家族的全部字重。
- 30 款新增字体均通过 GB2312 一级 3,755 个汉字及简体字幕样例的字符映射检查。该检查不保证所有繁体、生僻字、字形风格或轮廓质量，实际文本仍应设置 Noto 回退。
- 黒華明朝缺少 1,030 个受测常用字，未导入。喵咛狗爬黑仅提供当前字幕加载器不支持的 TTC，未导入，也未转换原字体。
- 柳皓升方润黑体选用静态 Regular；芝士奶盖乌龙宋选用 Lite；馆阁楷选用 Regular 而非缺字的 Real 版本。
- 原下载的 Noto 宋体文件被截断，保留原文件但从可用清单排除。LXGW Bright GB 的旧清单哈希已在用户确认后按现有文件重新核验并更新。

## 加载和检查

- 字幕链路读取 `FONT_MANIFEST.json`，不是递归扫描目录。新增条目包含中文覆盖标记、可变字体标记、大小和 SHA-256；本次未修改应用加载代码。
- 当前 `src/main/mcpServers/preview/cjkFont.ts` 仅注册原有 Noto 字体，新增资源不会通过该代码自动加载。
- 原有拉丁可变字体继续保留；当前字幕渲染使用 400 字重，不提供完整的可变轴控制。
- `FONT_CATALOG.csv` 是完整清单；`FONT_IMPORT_REPORT.json` 记录本次来源、入选和跳过原因；各新增目录中的 `FONT_INFO.json` 记录压缩包和字体 SHA-256、覆盖检查及授权来源。
- `FONT_LOAD_CHECK.json` 记录 Chrome 的 `FontFace.load()` 和 Canvas 字幕样例绘制结果；它不替代逐字的视觉质量验收。

## Python / PIL 字体探测

- Agent 环境提供 `VECTCUT_FONTS_DIR` 和 `VECTCUT_FONT_HELPER`，分别指向当前安装包的字体目录和 `bundled_font.py`。不需要下载字体或枚举系统字体。
- `python "$VECTCUT_FONT_HELPER" --list` 返回可用字体 ID；`python "$VECTCUT_FONT_HELPER" --font-id chuanqu --size 40 --text "字幕测试"` 返回文件路径、字形边界和安全的可变轴信息。
- helper 只使用清单字体，校验文件大小、哈希和路径，不会扫描到已排除的截断 Noto 宋体。静态字体不调用变体轴 API；可变字体的轴探测失败时保留默认字重并返回警告，不影响正常使用。
- Python 脚本可以将 `VECTCUT_FONTS_DIR` 加入 `sys.path`，再使用 `bundled_font.load_font()` 和 `bundled_font.safe_variation_axes()`。不要直接依赖 `ImageFont.get_variation_axes()` 成功。
- 已知字体无法加载时回退到内置 Noto Sans CJK SC；未知 ID 则明确报错。helper 不安装 Pillow，未安装时应使用现有 `caption-template` 渲染链路。

参考：https://github.com/google/fonts 和 https://openfontlicense.org/
