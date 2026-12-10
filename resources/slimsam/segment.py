"""Offline SlimSAM image segmentation with point or box prompts."""

import argparse
import hashlib
import json
import math
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort


def preprocess(image):
    height, width = image.shape[:2]
    scale = 1024 / max(height, width)
    resized_height = max(1, int(height * scale + 0.5))
    resized_width = max(1, int(width * scale + 0.5))
    rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    rgb = cv2.resize(rgb, (resized_width, resized_height), interpolation=cv2.INTER_LINEAR)
    pixels = rgb.astype(np.float32) / 255.0
    pixels = (pixels - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array(
        [0.229, 0.224, 0.225], dtype=np.float32
    )
    padded = np.zeros((1024, 1024, 3), dtype=np.float32)
    padded[:resized_height, :resized_width] = pixels
    return padded.transpose(2, 0, 1)[None], (resized_height, resized_width)


def prompts(points, box, original_size, resized_size):
    height, width = original_size
    resized_height, resized_width = resized_size
    coordinates, labels = [], []
    for point in points:
        if len(point) not in (2, 3):
            raise ValueError("Each point must be [x, y] or [x, y, label]")
        x, y = map(float, point[:2])
        label = point[2] if len(point) == 3 else 1
        if label not in (0, 1) or not all(map(math.isfinite, [x, y])):
            raise ValueError("Point labels must be 0/1 and coordinates finite")
        if not (0 <= x < width and 0 <= y < height):
            raise ValueError("Point outside the image")
        coordinates.append([x * resized_width / width, y * resized_height / height])
        labels.append(label)
    if box is not None:
        if len(box) != 4 or not all(math.isfinite(float(value)) for value in box):
            raise ValueError("Box must be [x0, y0, x1, y1]")
        x0, y0, x1, y1 = map(float, box)
        if not (0 <= x0 < x1 <= width and 0 <= y0 < y1 <= height):
            raise ValueError("Invalid box bounds")
        coordinates.extend([[x0 * resized_width / width, y0 * resized_height / height],
                            [x1 * resized_width / width, y1 * resized_height / height]])
        labels.extend([2, 3])
    elif coordinates:
        coordinates.append([0, 0])
        labels.append(-1)
    if not coordinates:
        raise ValueError("At least one point or box is required")
    return np.array([[coordinates]], dtype=np.float32), np.array([[labels]], dtype=np.int64)


def restore_mask(logits, original_size, resized_size):
    height, width = original_size
    resized_height, resized_width = resized_size
    padded = cv2.resize(logits, (1024, 1024), interpolation=cv2.INTER_LINEAR)
    cropped = padded[:resized_height, :resized_width]
    original = cv2.resize(cropped, (width, height), interpolation=cv2.INTER_LINEAR)
    return (original > 0).astype(np.uint8) * 255


def load_models(directory):
    metadata = json.loads((Path(__file__).parent / "MODEL_INFO.json").read_text(encoding="utf-8"))
    paths = []
    for name in ["vision_encoder.onnx", "prompt_encoder_mask_decoder.onnx"]:
        expected = metadata["files"][name]
        file = directory / name
        if not file.is_file():
            raise ValueError(f"Missing SlimSAM model: {file}. Run prepare:slimsam:models first.")
        with file.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if digest != expected:
            raise ValueError(f"SlimSAM model checksum mismatch: {name}")
        paths.append(file)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    return [ort.InferenceSession(str(file), sess_options=options, providers=["CPUExecutionProvider"])
            for file in paths]


def segment(image, points, box, models):
    pixels, resized_size = preprocess(image)
    coordinates, labels = prompts(points, box, image.shape[:2], resized_size)
    encoder, decoder = models
    encoded = dict(zip([output.name for output in encoder.get_outputs()], encoder.run(None, {"pixel_values": pixels})))
    inputs = {**encoded, "input_points": coordinates, "input_labels": labels}
    required = {entry.name for entry in decoder.get_inputs()}
    if not required.issubset(inputs):
        raise ValueError(f"Unsupported decoder inputs: {required - inputs.keys()}")
    decoded = dict(zip([output.name for output in decoder.get_outputs()],
                       decoder.run(None, {name: inputs[name] for name in required})))
    scores = decoded["iou_scores"].reshape(-1)
    masks = decoded["pred_masks"].reshape((-1, *decoded["pred_masks"].shape[-2:]))
    if not np.isfinite(scores).all() or not np.isfinite(masks).all():
        raise ValueError("Non-finite SlimSAM output")
    best = int(scores.argmax())
    return restore_mask(masks[best], image.shape[:2], resized_size), float(scores[best])


def read_image(file):
    image = cv2.imdecode(np.fromfile(file, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError(f"Cannot decode image: {file}")
    return image


def write_png(file, image):
    file = Path(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    success, encoded = cv2.imencode(".png", image)
    if not success:
        raise ValueError("PNG encoding failed")
    encoded.tofile(file)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", required=True)
    parser.add_argument("--points", default="[]", help="JSON array: [[x,y,label], ...], label 1 foreground / 0 background")
    parser.add_argument("--box", help="JSON [x0,y0,x1,y1]")
    parser.add_argument("--mask", required=True, help="Output binary mask PNG")
    parser.add_argument("--rgba", help="Optional transparent PNG output")
    parser.add_argument("--model-dir", type=Path, default=Path(__file__).parent / "models")
    args = parser.parse_args()
    if any(Path(output).resolve() == Path(args.image).resolve() for output in [args.mask, args.rgba] if output):
        raise ValueError("Outputs must not overwrite the input image")
    if args.rgba and Path(args.rgba).resolve() == Path(args.mask).resolve():
        raise ValueError("Mask and RGBA outputs must be different files")
    image = read_image(args.image)
    points = json.loads(args.points)
    box = json.loads(args.box) if args.box else None
    # Validate prompts before loading the models.
    _, resized_size = preprocess(image)
    prompts(points, box, image.shape[:2], resized_size)
    mask, score = segment(image, points, box, load_models(args.model_dir))
    write_png(args.mask, mask)
    if args.rgba:
        write_png(args.rgba, np.dstack((image, mask)))
    print(json.dumps({"mask": str(Path(args.mask).resolve()), "rgba": args.rgba,
                      "score": score, "width": image.shape[1], "height": image.shape[0]}))


if __name__ == "__main__":
    main()
