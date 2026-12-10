"""Fixed local image operations for the local-vision MCP (JSON stdin/stdout)."""

import importlib.util
import json
import sys
from pathlib import Path

import cv2
import numpy as np

MAX_PIXELS = 25_000_000
cv2.setNumThreads(2)


def read(file):
    image = cv2.imdecode(np.fromfile(file, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if image is None or image.shape[0] * image.shape[1] > MAX_PIXELS:
        raise ValueError("Invalid image or pixel limit exceeded")
    if image.dtype == np.uint16:
        image = (image / 257).round().astype(np.uint8)
    if image.dtype != np.uint8:
        raise ValueError("Only 8/16-bit raster images are supported")
    return image


def rgba(image):
    if image.ndim == 2:
        return cv2.cvtColor(image, cv2.COLOR_GRAY2BGRA)
    if image.shape[2] == 3:
        return cv2.cvtColor(image, cv2.COLOR_BGR2BGRA)
    if image.shape[2] != 4:
        raise ValueError("Unsupported image channels")
    return image


def gray(image):
    return image if image.ndim == 2 else cv2.cvtColor(image[:, :, :3], cv2.COLOR_BGR2GRAY)


def write(file, image):
    if image.shape[0] * image.shape[1] > MAX_PIXELS:
        raise ValueError("Output exceeds 25 million pixels")
    success, encoded = cv2.imencode(".png", image)
    if not success:
        raise ValueError("PNG encoding failed")
    encoded.tofile(file)
    return {"width": image.shape[1], "height": image.shape[0]}


def bgra_color(color):
    r, g, b = (int(color[index:index + 2], 16) for index in (1, 3, 5))
    return b, g, r, 255


def resize(image, width, height, fit, color):
    original_height, original_width = image.shape[:2]
    if width is None and height is None:
        return image
    if width is None:
        width = max(1, int(original_width * height / original_height + 0.5))
    if height is None:
        height = max(1, int(original_height * width / original_width + 0.5))
    if width * height > MAX_PIXELS or max(width, height) > 16_384:
        raise ValueError("Requested canvas exceeds limits")
    if fit == "stretch":
        return cv2.resize(image, (width, height), interpolation=cv2.INTER_LINEAR)
    scale = (min if fit == "contain" else max)(width / original_width, height / original_height)
    new_width, new_height = max(1, round(original_width * scale)), max(1, round(original_height * scale))
    if fit == "cover":
        # Crop before resizing to avoid allocating an enormous off-canvas image.
        if original_width / original_height > width / height:
            crop_width = max(1, round(original_height * width / height))
            left = (original_width - crop_width) // 2
            image = image[:, left:left + crop_width]
        else:
            crop_height = max(1, round(original_width * height / width))
            top = (original_height - crop_height) // 2
            image = image[top:top + crop_height]
        return cv2.resize(image, (width, height), interpolation=cv2.INTER_LINEAR)
    scaled = cv2.resize(image, (new_width, new_height), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    canvas = np.empty((height, width, 4), dtype=np.uint8)
    canvas[:] = bgra_color(color)
    left, top = (width - new_width) // 2, (height - new_height) // 2
    canvas[top:top + new_height, left:left + new_width] = scaled
    return canvas


def refine(config):
    mask = gray(read(config["mask_path"]))
    mask = (mask > config["threshold"]).astype(np.uint8) * 255
    if config["keep_largest"]:
        count, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
        if count > 1:
            largest = 1 + stats[1:, cv2.CC_STAT_AREA].argmax()
            mask = (labels == largest).astype(np.uint8) * 255
    for key, operation in [("close_pixels", cv2.MORPH_CLOSE), ("grow_pixels", None)]:
        radius = abs(config[key])
        if radius:
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (radius * 2 + 1, radius * 2 + 1))
            if operation is not None:
                mask = cv2.morphologyEx(mask, operation, kernel)
            else:
                mask = (cv2.dilate if config[key] > 0 else cv2.erode)(mask, kernel)
    radius = config["feather_pixels"]
    if radius:
        mask = cv2.GaussianBlur(mask, (radius * 2 + 1, radius * 2 + 1), 0)
    if config["invert"]:
        mask = 255 - mask
    return write(config["output_path"], mask)


def apply(config):
    image = rgba(read(config["image_path"]))
    mask = gray(read(config["mask_path"]))
    if image.shape[:2] != mask.shape:
        raise ValueError("Mask dimensions must match the EXIF-oriented image")
    alpha = image[:, :, 3].astype(np.float32) / 255 * mask.astype(np.float32) / 255
    image[:, :, 3] = np.round(alpha * 255).astype(np.uint8)
    if "background_path" in config or "background_color" in config:
        height, width = mask.shape
        if "background_path" in config:
            background = resize(rgba(read(config["background_path"])), width, height, "cover", "#000000")
        else:
            background = np.empty_like(image)
            background[:] = bgra_color(config["background_color"])
        background_alpha = background[:, :, 3].astype(np.float32) / 255
        output_alpha = alpha + background_alpha * (1 - alpha)
        premultiplied = image[:, :, :3].astype(np.float32) * alpha[:, :, None] + \
            background[:, :, :3].astype(np.float32) * (background_alpha * (1 - alpha))[:, :, None]
        rgb = np.divide(premultiplied, output_alpha[:, :, None],
                        out=np.zeros_like(premultiplied), where=output_alpha[:, :, None] > 0)
        image = np.dstack((np.round(rgb).clip(0, 255).astype(np.uint8), np.round(output_alpha * 255).astype(np.uint8)))
    return write(config["output_path"], image)


def transform(config):
    image = rgba(read(config["image_path"]))
    if "crop" in config:
        x, y, width, height = config["crop"]
        if x + width > image.shape[1] or y + height > image.shape[0]:
            raise ValueError("Crop is outside image bounds")
        image = image[y:y + height, x:x + width]
    if config["rotate"]:
        image = np.rot90(image, -(config["rotate"] // 90)).copy()
    if config["flip"] != "none":
        image = cv2.flip(image, {"horizontal": 1, "vertical": 0, "both": -1}[config["flip"]])
    image = resize(image, config.get("width"), config.get("height"), config["fit"], config["background_color"])
    radius = config["blur_pixels"]
    if radius:
        # Blur premultiplied color and alpha to avoid dark/colored transparent fringes.
        alpha = image[:, :, 3:4].astype(np.float32) / 255
        premultiplied = np.dstack((image[:, :, :3].astype(np.float32) * alpha, alpha))
        blurred = cv2.GaussianBlur(premultiplied, (radius * 2 + 1, radius * 2 + 1), 0)
        alpha = blurred[:, :, 3:4]
        color = np.divide(blurred[:, :, :3], alpha, out=np.zeros_like(blurred[:, :, :3]), where=alpha > 0)
        image = np.dstack((color.clip(0, 255), alpha[:, :, 0] * 255)).round().astype(np.uint8)
    return write(config["output_path"], image)


def match(config):
    image, template = gray(read(config["image_path"])), gray(read(config["template_path"]))
    height, width = template.shape
    if width > image.shape[1] or height > image.shape[0]:
        raise ValueError("Template is larger than source image")
    if template.std() < 1e-6:
        raise ValueError("Uniform templates cannot be matched reliably")
    scores = cv2.matchTemplate(image, template, cv2.TM_CCOEFF_NORMED)
    scores[~np.isfinite(scores)] = -1
    matches = []
    for _ in range(config["max_matches"]):
        _, score, _, (x, y) = cv2.minMaxLoc(scores)
        if score < config["threshold"]:
            break
        matches.append({"x": x, "y": y, "width": width, "height": height, "score": min(1, max(-1, score))})
        scores[max(0, y - height + 1):y + height, max(0, x - width + 1):x + width] = -1
    return {"width": image.shape[1], "height": image.shape[0], "matches": matches}


def segment(config):
    file = Path(__file__).parent.parent / "slimsam" / "segment.py"
    spec = importlib.util.spec_from_file_location("bundled_slimsam", file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    image = rgba(read(config["image_path"]))
    mask, score = module.segment(image[:, :, :3], config["points"], config.get("box"),
                                 module.load_models(Path(config["model_dir"])))
    result = {**write(config["mask_path"], mask), "score": score}
    if "cutout_path" in config:
        image[:, :, 3] = np.round(image[:, :, 3].astype(np.float32) * mask / 255).astype(np.uint8)
        write(config["cutout_path"], image)
    return result


def main():
    config = json.loads(sys.stdin.read(65537))
    operations = {"segment_image_local": segment, "refine_image_mask": refine, "apply_image_mask": apply,
                  "transform_image_local": transform, "match_image_template": match}
    print(json.dumps(operations[config["tool"]](config), allow_nan=False))


if __name__ == "__main__":
    main()
