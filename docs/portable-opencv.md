# Portable OpenCV

OpenCV is installed into the bundled CPython runtime, not Electron's Node.js
dependencies or the Pyodide `python_execute` tool. It uses
`opencv-python-headless`: image processing works without a GUI, but `imshow`
and other desktop-window functions are not supported.

| Target | Python | OpenCV wheel | NumPy | Minimum OpenCV macOS version |
| --- | --- | --- | --- | --- |
| Windows x64 | 3.14 | 4.13.0.92 | 2.3.5 | N/A |
| macOS x64 | 3.12 | 4.12.0.88 | 2.2.6 | 13 |
| macOS arm64 | 3.12 | 4.12.0.88 | 2.2.6 | 13 |

## Preparation

Run `pnpm run prepare:portable-opencv:win` on Windows, or
`pnpm run prepare:portable-opencv:mac` on macOS. Existing platform build scripts
prepare these packages through their portable Python step; macOS CI does so
explicitly as well.

Windows uses `resources/python/x64/python/Lib/site-packages`. macOS uses
`resources/python/darwin/<arch>/python/lib/python3.12/site-packages`. Resource
filters include only the relevant platform and preserve wheel libraries such
as `.dylibs`. macOS currently ships both Python architectures for universal
build compatibility.

The installer selects binary wheels for the target, pins package versions,
and verifies OpenCV, NumPy and ONNX Runtime extension architectures. It never falls back
to compiling a wheel on the build host. Native-host preparation also imports
the packages and performs a grayscale-conversion smoke test. Prepared targets
are reused with a dependency marker and validated again.

Downloads default to `https://pypi.org/simple`; set `VECTCUT_PYPI_INDEX_URL` to
use another package index. Package versions are pinned, but wheel hashes are
not locked. The runtime works offline once preparation is complete.

## Runtime

Use `findBundledPython()` from the main process to select the interpreter. In
an installed application the runtime is under
`process.resourcesPath/resources/python`, outside ASAR. Do not use a system
Python or install packages into a signed application at runtime.

```python
import cv2
import numpy as np

image = np.zeros((8, 8, 3), dtype=np.uint8)
gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
assert gray.shape == (8, 8)
```

Validation: `node --test util/portable-opencv.test.cjs util/packaging-files.test.cjs`.
Cross-target extension checks do not substitute for Windows execution tests or
signed application installation, relocation, and notarization tests.

SlimSAM segmentation and ONNX Runtime are also prepared by this pipeline;
see [Portable SlimSAM](portable-slimsam.md) for the model and CLI details.
