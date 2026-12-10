# Portable SlimSAM

OpenCV does not include SAM weights or an automatic SlimSAM segmentation tool.
This integration uses OpenCV for image preparation and mask restoration,
ONNX Runtime for inference, and SlimSAM's pretrained ONNX encoder/decoder for
prompted object segmentation. It requires no PyTorch, CUDA, login, or network
at runtime.

## Distribution

| Target | Python | ONNX Runtime |
| --- | --- | --- |
| Windows x64 | 3.14 | 1.32.0 |
| macOS x64 | 3.12 | 1.23.2 |
| macOS arm64 | 3.12 | 1.23.2 |

macOS requires version 13 or later for these wheels. Runtime dependencies are
version-pinned and prepared independently for each target; Windows execution
must still be verified on Windows. The initial provider is CPU only.

The common model is `Xenova/slimsam-77-uniform`, revision
`5850ab45f587c112167512ffef949107115e26a0`, with FP32
`vision_encoder.onnx` and `prompt_encoder_mask_decoder.onnx` (about 38 MiB
combined, excluding the runtime). Both hashes are checked when preparing and
loading the models. Resources include source metadata and the Apache-2.0
license. The two models are shared across platforms and Mac architectures.

Run `pnpm run prepare:slimsam:win` on Windows or
`pnpm run prepare:slimsam:mac` on macOS. Existing platform builds invoke the
same preparation through the portable Python scripts. To prepare only the
weights, run `pnpm run prepare:slimsam:models`.

Models default to Hugging Face. To use a compatible mirror, set
`VECTCUT_MODEL_BASE_URL`, for example `https://hf-mirror.com`; pinned hashes
are still enforced. Verified cached models work without network access.
Partial `.download` files are excluded from packaging.

## Local Invocation

Use the absolute bundled interpreter selected by `findBundledPython()` and
the script under `getResourcePath()/slimsam/segment.py`. Agent subprocesses
receive `CHERRY_STUDIO_PYTHON_PATH`, `VECTCUT_SLIMSAM_SCRIPT`, and
`VECTCUT_SLIMSAM_MODELS`. This is a native Python CLI, not the Pyodide
`python_execute` tool. For direct MCP invocation without writing Python, use
the [Local Vision MCP](mcp/local-vision.md) `segment_image_local` tool.

For development on an ARM64 Mac:

```bash
resources/python/darwin/arm64/python/bin/python3 -I resources/slimsam/segment.py \
  --image /absolute/input.jpg \
  --points '[[340,250,1],[50,50,0]]' \
  --mask /absolute/mask.png \
  --rgba /absolute/cutout.png
```

Points use original-image pixel coordinates. Label `1` is foreground, `0` is
background; a missing label defaults to `1`. Alternatively, provide
`--box '[x0,y0,x1,y1]'`, optionally combined with points. At least one prompt
is required. The script selects the highest predicted IoU mask and writes a
binary 0/255 PNG at the original image size. `--rgba` optionally writes a
transparent PNG. Stdout contains a JSON result with paths, dimensions and the
predicted IoU score; this score is not measured ground-truth accuracy.

The processor converts BGR to RGB, resizes the longest edge to 1024, normalizes
with SAM mean/std, and pads to 1024 square. Mask logits are bilinearly upsampled,
cropped to the unpadded image, resized to the original dimensions, then
thresholded at zero. OpenCV bilinear resize can differ slightly from the
upstream Pillow processor.

This is static-image prompted segmentation, not video tracking, automatic
all-object detection, text-prompt segmentation, or soft hair matting. Existing
cloud video portrait matting is unchanged.

## Validation

```bash
node --test util/slimsam.test.cjs util/portable-opencv.test.cjs util/packaging-files.test.cjs
resources/python/darwin/arm64/python/bin/python3 -I util/slimsam.test.py
```

Tests cover coordinate scaling, labels, invalid prompts, normalization,
padding/cropping, Unicode PNG paths, package filters, hashes, and actual CPU
inference when weights are prepared. Installer signing, notarization and
Windows execution remain separate release validation tasks.
