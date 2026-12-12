import importlib.util
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

SPEC = importlib.util.spec_from_file_location(
    "bundled_font", Path(__file__).resolve().parents[1] / "resources/fonts/bundled_font.py"
)
bundled_font = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(bundled_font)


class BundledFontTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.default = self.root / "noto-sans-sc/NotoSansCJKsc-Regular.otf"
        self.default.parent.mkdir()
        self.default.write_bytes(b"OTTO" + b"test-font")
        self.custom = self.root / "custom.ttf"
        self.custom.write_bytes(b"\x00\x01\x00\x00" + b"test-font")
        self.entry = {"slug": "custom", "family": "Custom", "file": "custom.ttf", "variable": False}
        self.manifest(self.entry)

    def manifest(self, *entries):
        (self.root / "FONT_MANIFEST.json").write_text(json.dumps({"fonts": list(entries)}), encoding="utf-8")

    def pillow(self, factory):
        module = types.ModuleType("PIL")
        module.ImageFont = types.SimpleNamespace(truetype=factory)
        return patch.dict(sys.modules, {"PIL": module})

    def test_static_font_never_requires_variation_axes(self):
        font = Mock()
        font.getbbox.return_value = (0, 1, 20, 40)
        font.get_variation_axes.side_effect = OSError("invalid argument")
        with self.pillow(Mock(return_value=font)):
            result = bundled_font.inspect_font("custom", fonts_dir=self.root)
        self.assertEqual(result["axes"], [])
        self.assertEqual(result["warnings"], [])
        self.assertEqual(result["bbox"], [0, 1, 20, 40])
        font.get_variation_axes.assert_not_called()

    def test_variable_font_remains_usable_when_freetype_rejects_axes(self):
        self.manifest({**self.entry, "variable": True})
        font = Mock()
        font.getbbox.return_value = (0, 0, 20, 30)
        font.get_variation_axes.side_effect = OSError("invalid argument")
        with self.pillow(Mock(return_value=font)):
            result = bundled_font.inspect_font("custom", fonts_dir=self.root)
        self.assertEqual(result["id"], "custom")
        self.assertEqual(result["axes"], [])
        self.assertIn("default variation", result["warnings"][0])

    def test_axis_names_are_json_serializable(self):
        font = Mock()
        font.get_variation_axes.return_value = [{"name": b"Weight", "minimum": 100, "default": 400, "maximum": 900}]
        self.assertEqual(bundled_font.safe_variation_axes(font)[0]["name"], "Weight")

    def test_safe_axes_supports_static_fonts_and_missing_api(self):
        self.assertEqual(bundled_font.safe_variation_axes(object()), [])
        for error in (OSError("invalid argument"), ValueError("unsupported"), NotImplementedError()):
            font = Mock()
            font.get_variation_axes.side_effect = error
            self.assertEqual(bundled_font.safe_variation_axes(font), [])

    def test_truncated_font_falls_back_to_bundled_cjk_font(self):
        self.custom.write_bytes(b"OT")
        font = Mock()
        font.getbbox.return_value = (0, 0, 20, 30)
        factory = Mock(return_value=font)
        with self.pillow(factory):
            result = bundled_font.inspect_font("custom", fonts_dir=self.root)
        self.assertEqual(result["requested_id"], "custom")
        self.assertEqual(result["id"], bundled_font.DEFAULT_FONT_ID)
        self.assertTrue(result["warnings"])
        factory.assert_called_once_with(str(self.default), 40)

    def test_pillow_load_failure_falls_back_without_downloading(self):
        font = Mock()
        factory = Mock(side_effect=[OSError("unknown file format"), font])
        with self.pillow(factory):
            self.assertIs(bundled_font.load_font("custom", fonts_dir=self.root), font)
        self.assertEqual(factory.call_args_list[-1].args[0], str(self.default))

    def test_corrupt_default_font_does_not_hide_failure(self):
        self.default.write_bytes(b"bad")
        with self.pillow(Mock()):
            with self.assertRaisesRegex(ValueError, "header"):
                bundled_font.load_font(fonts_dir=self.root)

    def test_unknown_ids_do_not_silently_fallback(self):
        with self.pillow(Mock()):
            with self.assertRaisesRegex(ValueError, "Unknown bundled font ID"):
                bundled_font.load_font("excluded-font", fonts_dir=self.root)

    def test_manifest_integrity_rejects_wrong_size_and_checksum(self):
        for field in ({"bytes": 999}, {"sha256": "0" * 64}):
            self.manifest({**self.entry, **field})
            with self.assertRaisesRegex(ValueError, "manifest"):
                bundled_font.resolve_font("custom", self.root)

    def test_paths_cannot_escape_font_resources(self):
        for file in ("../outside.ttf", "/tmp/outside.ttf", "C:\\outside.ttf", "https://example.com/font.ttf"):
            self.manifest({**self.entry, "file": file})
            with self.assertRaises(ValueError):
                bundled_font.resolve_font("custom", self.root)
        external = self.root.parent / (self.root.name + ".ttf")
        external.write_bytes(b"OTTOtest")
        self.addCleanup(external.unlink)
        link = self.root / "linked.ttf"
        link.symlink_to(external)
        self.manifest({**self.entry, "file": "linked.ttf"})
        with self.assertRaises(ValueError):
            bundled_font.resolve_font("custom", self.root)

    def test_missing_pillow_has_actionable_error(self):
        with patch.dict(sys.modules, {"PIL": None}):
            with self.assertRaisesRegex(RuntimeError, "caption-template"):
                bundled_font.load_font(fonts_dir=self.root)

    def test_list_does_not_import_pillow_or_scan_excluded_fonts(self):
        (self.root / "excluded.ttf").write_bytes(b"invalid")
        self.assertEqual([font["slug"] for font in bundled_font._catalog(self.root)], [bundled_font.DEFAULT_FONT_ID, "custom"])


if __name__ == "__main__":
    unittest.main()
