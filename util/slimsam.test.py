import importlib.util
import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("slimsam", ROOT / "resources/slimsam/segment.py")
sam = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sam)


class SlimSamTests(unittest.TestCase):
    def test_preprocessing_normalizes_rgb_then_pads(self):
        image = np.zeros((2, 4, 3), dtype=np.uint8)
        image[:, :, 2] = 255
        pixels, shape = sam.preprocess(image)
        self.assertEqual(shape, (512, 1024))
        self.assertEqual(pixels.shape, (1, 3, 1024, 1024))
        self.assertEqual(pixels.dtype, np.float32)
        np.testing.assert_allclose(pixels[0, :, 0, 0], [(1 - 0.485) / 0.229, -0.456 / 0.224, -0.406 / 0.225], rtol=1e-6)
        self.assertFalse(pixels[:, :, 512:, :].any())

    def test_points_scale_to_resized_coordinates_with_sam_padding(self):
        points, labels = sam.prompts([[25, 10, 1], [30, 20, 0]], None, (50, 100), (512, 1024))
        np.testing.assert_allclose(points[0, 0], [[256, 102.4], [307.2, 204.8], [0, 0]], rtol=1e-6)
        np.testing.assert_array_equal(labels, [[[1, 0, -1]]])

    def test_box_uses_corner_labels_without_point_padding(self):
        points, labels = sam.prompts([], [10, 5, 90, 45], (50, 100), (512, 1024))
        np.testing.assert_allclose(points[0, 0], [[102.4, 51.2], [921.6, 460.8]], rtol=1e-6)
        np.testing.assert_array_equal(labels, [[[2, 3]]])

    def test_invalid_prompts_fail_before_model_loading(self):
        for points, box in [([], None), ([[100, 0]], None), ([[0, 0, 2]], None),
                            ([[float("nan"), 0]], None), ([], [10, 10, 5, 5])]:
            with self.subTest(points=points, box=box), self.assertRaises(ValueError):
                sam.prompts(points, box, (50, 100), (512, 1024))

    def test_mask_restoration_crops_padding_before_resizing(self):
        logits = np.ones((256, 256), dtype=np.float32)
        logits[128:] = -1
        mask = sam.restore_mask(logits, (50, 100), (512, 1024))
        self.assertEqual(mask.shape, (50, 100))
        self.assertTrue((mask == 255).all())

    def test_png_round_trip_supports_unicode_paths_and_alpha(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / "\u5206\u5272 image.png"
            image = np.full((8, 8, 4), 128, dtype=np.uint8)
            sam.write_png(file, image)
            actual = cv2.imdecode(np.fromfile(file, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
            np.testing.assert_array_equal(actual, image)

    def test_missing_or_tampered_model_is_rejected_before_session_creation(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaisesRegex(ValueError, "Missing SlimSAM model"):
                sam.load_models(Path(directory))
            (Path(directory) / "vision_encoder.onnx").write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "checksum mismatch"):
                sam.load_models(Path(directory))

    @unittest.skipUnless((ROOT / "resources/slimsam/models/vision_encoder.onnx").exists(), "Models not prepared")
    def test_actual_models_execute_on_cpu_and_return_original_size(self):
        models = sam.load_models(ROOT / "resources/slimsam/models")
        image = np.zeros((64, 96, 3), dtype=np.uint8)
        cv2.circle(image, (48, 32), 20, (60, 120, 240), -1)
        mask, score = sam.segment(image, [[48, 32, 1]], None, models)
        self.assertEqual(mask.shape, image.shape[:2])
        self.assertTrue(set(np.unique(mask)).issubset({0, 255}))
        self.assertTrue(np.isfinite(score))


if __name__ == "__main__":
    unittest.main()
