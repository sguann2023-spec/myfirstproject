"""Resolve bundled fonts and inspect them without requiring variation support."""

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path

DEFAULT_FONT_ID = "noto-sans-cjk-sc"
MAX_FONT_BYTES = 50 * 1024 * 1024


def _root(fonts_dir=None):
    return Path(fonts_dir or os.environ.get("VECTCUT_FONTS_DIR") or Path(__file__).parent).resolve()


def _catalog(root):
    manifest_path = root / "FONT_MANIFEST.json"
    manifest_path = manifest_path.resolve()
    if not manifest_path.is_relative_to(root) or manifest_path.stat().st_size > 2 * 1024 * 1024:
        raise ValueError("Invalid bundled font manifest")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    fonts = [{"slug": DEFAULT_FONT_ID, "family": "Noto Sans CJK SC",
              "file": "noto-sans-sc/NotoSansCJKsc-Regular.otf", "variable": False}]
    seen = {DEFAULT_FONT_ID}
    for entry in manifest["fonts"]:
        font_id = entry["slug"]
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}", font_id) or font_id in seen:
            raise ValueError("Invalid or duplicate bundled font ID")
        seen.add(font_id)
        fonts.append(entry)
    return fonts


def _resolve_entry(root, entry):
    relative = entry["file"]
    if not isinstance(relative, str) or "\\" in relative or ":" in relative or relative.startswith("/"):
        raise ValueError("Invalid bundled font path")
    if any(part in ("", ".", "..") for part in relative.split("/")):
        raise ValueError("Invalid bundled font path")
    target = (root / relative).resolve()
    if not target.is_relative_to(root) or target.suffix.lower() not in (".ttf", ".otf"):
        raise ValueError("Bundled font path escapes the font directory or is unsupported")
    if not target.is_file() or not 0 < target.stat().st_size <= MAX_FONT_BYTES:
        raise ValueError("Bundled font is missing, empty, or too large")
    data = target.read_bytes()
    if data[:4] not in (b"\x00\x01\x00\x00", b"OTTO", b"true"):
        raise ValueError("Invalid bundled font header")
    if "bytes" in entry and len(data) != entry["bytes"]:
        raise ValueError("Bundled font size differs from the manifest")
    if entry.get("sha256") and hashlib.sha256(data).hexdigest() != entry["sha256"]:
        raise ValueError("Bundled font checksum differs from the manifest")
    return {"id": entry["slug"], "family": entry["family"],
            "file_path": str(target), "variable": bool(entry.get("variable", False))}


def resolve_font(font_id=DEFAULT_FONT_ID, fonts_dir=None):
    """Use manifest IDs, not a recursive scan (which can find excluded fonts)."""
    root = _root(fonts_dir)
    entry = next((font for font in _catalog(root) if font["slug"] == font_id), None)
    if entry is None:
        raise ValueError("Unknown bundled font ID: " + font_id + "; use --list")
    return _resolve_entry(root, entry)


def safe_variation_axes(font):
    """Static fonts and some FreeType builds reject variation-axis queries."""
    try:
        axes = font.get_variation_axes()
    except (AttributeError, OSError, ValueError, NotImplementedError):
        return []
    return [{key: value.decode("utf-8", errors="replace") if isinstance(value, bytes) else value
             for key, value in axis.items()} for axis in axes]


def _load(font_id, size, fonts_dir, fallback):
    if not isinstance(size, int) or isinstance(size, bool) or not 1 <= size <= 4096:
        raise ValueError("Font size must be an integer from 1 to 4096")
    try:
        from PIL import ImageFont
    except ImportError as error:
        raise RuntimeError("Pillow is unavailable in this Python; use caption-template rendering instead") from error
    # Unknown IDs are caller errors, not a reason to silently change the font.
    root = _root(fonts_dir)
    if not any(entry["slug"] == font_id for entry in _catalog(root)):
        raise ValueError("Unknown bundled font ID: " + font_id + "; use --list")
    warnings = []
    try:
        selected = resolve_font(font_id, root)
        font = ImageFont.truetype(selected["file_path"], size)
    except (OSError, ValueError) as error:
        if not fallback or font_id == DEFAULT_FONT_ID:
            raise
        selected = resolve_font(DEFAULT_FONT_ID, root)
        font = ImageFont.truetype(selected["file_path"], size)
        warnings.append("Requested font could not load; using bundled Noto Sans CJK SC: " + str(error))
    return font, selected, warnings


def load_font(font_id=DEFAULT_FONT_ID, size=40, fonts_dir=None, fallback=True):
    """Return a Pillow font, with bundled CJK fallback for unusable known fonts."""
    return _load(font_id, size, fonts_dir, fallback)[0]


def inspect_font(font_id=DEFAULT_FONT_ID, size=40, text="Caption", fonts_dir=None, fallback=True):
    font, selected, warnings = _load(font_id, size, fonts_dir, fallback)
    axes = safe_variation_axes(font) if selected["variable"] else []
    if selected["variable"] and not axes:
        warnings.append("Variation axes unavailable; the font remains usable at its default variation")
    return {**selected, "requested_id": font_id, "size": size, "axes": axes,
            "bbox": list(font.getbbox(text)), "warnings": warnings}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--list", action="store_true", help="List manifest fonts without importing Pillow")
    parser.add_argument("--font-id", default=DEFAULT_FONT_ID)
    parser.add_argument("--size", type=int, default=40)
    parser.add_argument("--text", default="Caption")
    args = parser.parse_args()
    try:
        if args.list:
            root = _root()
            result = {"fonts_directory": str(root), "fonts": [
                {"id": entry["slug"], "family": entry["family"], "variable": bool(entry.get("variable", False))}
                for entry in _catalog(root)]}
        else:
            result = inspect_font(args.font_id, args.size, args.text)
        print(json.dumps(result, ensure_ascii=True))
        return 0
    except (OSError, ValueError, KeyError, RuntimeError) as error:
        print(json.dumps({"error": str(error)}, ensure_ascii=True), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
