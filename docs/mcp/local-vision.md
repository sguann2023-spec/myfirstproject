# Local Vision MCP

The `local-vision` SDK server is mounted in application Agent sessions and the
local aggregate MCP catalog. Call these tools instead of writing temporary
Python/OpenCV/ONNX code. All operations use the bundled Python and fixed
`resources/opencv/worker.py`; callers cannot provide code, executables, model
paths or arbitrary command-line arguments. No cloud service, billing, login,
runtime model download or runtime package installation is involved.

| Tool | Purpose | Required arguments |
| --- | --- | --- |
| `segment_image_local` | Prompted SlimSAM segmentation; binary mask and optional transparent cutout | `image_path`, `mask_path`, plus `points` or `box` |
| `refine_image_mask` | Threshold, largest component, morphological close/grow/shrink, feather/invert | `mask_path`, `output_path` |
| `apply_image_mask` | Apply soft mask, preserve source alpha, optionally replace background | `image_path`, `mask_path`, `output_path` |
| `transform_image_local` | Crop, clockwise rotate, flip, resize and blur | `image_path`, `output_path` |
| `match_image_template` | Locate same-scale logo/watermark patches by normalized correlation | `image_path`, `template_path` |

Each tool returns text JSON and matching `structuredContent`, with a declared
output schema. Success includes `ok: true`, `tool`, image dimensions and saved
paths or matches. Failure includes `isError: true` and `{ok:false,tool,error}`.
Tool names in the external aggregate are normalized by the existing bridge;
always use the exact names returned by its `tools/list`, not guessed prefixes.
Internal names follow `mcp__vectcut__local-vision__<tool>`.

## Examples

Tool: `segment_image_local`

```json
{
  "image_path": "assets/product.jpg",
  "points": [[340, 250, 1], [50, 50, 0]],
  "mask_path": "output/product-mask.png",
  "cutout_path": "output/product-cutout.png"
}
```

Coordinates refer to the EXIF-oriented image. A point is `[x,y,label]`, with
`1` foreground and `0` background. A box is `[x0,y0,x1,y1]`; points and a box
can be combined. There are at most 64 points. The score is the model's predicted
IoU, not measured accuracy. This is static-image segmentation, not video
tracking, text prompts, all-object detection or soft hair matting.

Tool: `refine_image_mask`

```json
{
  "mask_path": "output/product-mask.png",
  "output_path": "output/product-soft-mask.png",
  "keep_largest": true,
  "close_pixels": 2,
  "grow_pixels": -1,
  "feather_pixels": 3
}
```

Order: threshold (default 127), largest component, closing, grow/shrink,
feather, then invert. Morphology/feather radius is 0-64 pixels; negative
`grow_pixels` shrinks. RGB masks use grayscale luminance, not their alpha
channel. Feathered masks contain intermediate alpha values.

Tool: `apply_image_mask`

```json
{
  "image_path": "assets/product.jpg",
  "mask_path": "output/product-soft-mask.png",
  "output_path": "output/product-white.png",
  "background_color": "#ffffff"
}
```

Omit the background for transparent output. Alternatively use
`background_path` (aspect-preserving center cover). Color and image backgrounds
are mutually exclusive. Masks must match oriented source dimensions; source
alpha is multiplied by mask luminance. Background alpha is composited correctly.

Tool: `transform_image_local`

```json
{
  "image_path": "assets/cover.jpg",
  "output_path": "output/cover-portrait.png",
  "crop": [100, 50, 800, 1000],
  "width": 1080,
  "height": 1920,
  "fit": "contain",
  "background_color": "#000000"
}
```

Order: crop `[x,y,width,height]`, clockwise rotation (0/90/180/270), flip
(`none`, `horizontal`, `vertical`, `both`), resize, blur (0-64 pixels). One
dimension preserves aspect ratio; two define a canvas with `contain`, `cover`
or `stretch`. Contain padding is opaque in the requested color. Alpha is
preserved in the source region; blur uses premultiplied colors.

Tool: `match_image_template`

```json
{
  "image_path": "assets/frame.png",
  "template_path": "assets/logo-crop.png",
  "threshold": 0.9,
  "max_matches": 5
}
```

Returns `[x,y,width,height,score]` objects and suppresses overlapping matches.
The template must be nonuniform and no larger than the source. No scale search,
semantic recognition, object tracking, or file output is performed.

## Paths and Limits

- Only workspace and explicitly authorized local paths are accepted; relative
  paths use the workspace. `file://` and `~` are supported, HTTP/data URLs are not.
- Inputs are single-page raster files up to 50 MiB and 25 million pixels, with
  each dimension at most 16384. Sharp applies EXIF orientation and snapshots
  them before Python execution. Python does not reread original source paths.
- Outputs must be new `.png` files in an existing authorized parent directory.
  Exclusive creation refuses source/output overwrite and competing writers.
  Failed, cancelled or timed-out operations remove their reserved outputs.
- Calls share a serial queue (maximum 8 running/pending). `timeout_seconds`
  defaults to 180, maximum 300, measured from dequeue. Active Python is killed
  on abort/deadline/close/disconnect. Sharp cancellation is checked between
  operations, not inside active native decoding.
- Path validation and snapshots are not an OS sandbox or a guarantee against
  hostile filesystem changes by another local process. Do not use untrusted
  application resources or grant unintended directories.

## Preparation and Tests

Existing platform builds prepare Python, OpenCV, ONNX Runtime and SlimSAM.
See [Portable SlimSAM](../portable-slimsam.md) for versions and model hashes.
Restart/update the running application and create a new Agent session to mount
the new server. External clients should refresh tool discovery.

```bash
pnpm exec vitest run --config src/main/mcpServers/__tests__/local-vision.vitest.config.mjs
pnpm exec vitest run --config src/main/mcpServers/__tests__/douyin-shop-search.vitest.config.mjs douyin-shop-registration.test.ts
node --test util/slimsam.test.cjs util/portable-opencv.test.cjs util/packaging-files.test.cjs
```

Tests cover real MCP discovery/call/structured output, real OpenCV and SAM
when prepared, path escapes, schema validation, output races/rollback,
active cancellation/deadline/close and queue bounds. Installer signing and
Windows execution remain separate release verification steps.
