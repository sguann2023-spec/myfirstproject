"""Local video retouching; stdin/stdout are fixed-size BGR24 frames.

CPU adaptation of GPUPixel BeautyFaceFilter / BeautyFaceUnitFilter (Apache-2.0).
Original shader: Copyright © 2021 PixPark. All rights reserved.
See THIRD_PARTY_NOTICES.txt for the upstream revision and differences.
"""

import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np

cv2.setNumThreads(2)


def face_mask(shape, face):
    x, y, w, h = face[:4]
    cy, cx = y + h * 0.47, x + w * 0.5
    rx, ry = w * 0.51, h * 0.56
    height, width = shape[:2]
    left, top = max(0, int(cx - rx)), max(0, int(cy - ry))
    right, bottom = min(width, int(cx + rx + 1)), min(height, int(cy + ry + 1))
    if left >= right or top >= bottom:
        return None, None
    yy, xx = np.ogrid[top:bottom, left:right]
    distance = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2
    weight = np.clip((1 - distance) / 0.42, 0, 1).astype(np.float32)
    # Keep the eyes and lips crisp. YuNet reports eye, nose and mouth points.
    for px, py, sx, sy in [(*face[4:6], w * 0.17, h * 0.09),
                           (*face[6:8], w * 0.17, h * 0.09),
                           (*((face[10:12] + face[12:14]) / 2), w * 0.24, h * 0.10)]:
        feature = ((xx - px) / sx) ** 2 + ((yy - py) / sy) ** 2
        weight *= np.clip(0.15 + feature, 0, 1).astype(np.float32)
    return (slice(top, bottom), slice(left, right)), weight


def retouch(frame, faces, smooth, brighten):
    output = frame.copy()
    covered = np.zeros(frame.shape[:2], dtype=np.float32)
    for face in faces:
        region, mask = face_mask(frame.shape, face)
        if region is None:
            continue
        # Largest faces take priority so overlapping detections cannot double the dose.
        prior = covered[region]
        mask = np.minimum(mask, 1 - prior)
        prior += mask
        original = frame[region].astype(np.float32) / 255
        pixels = original
        if smooth:
            radius = min(8, max(2, round(float(face[2]) / 64)))
            kernel = (2 * radius + 1,) * 2
            mean = cv2.blur(original, kernel)
            # GPUPixel's red-channel gate and variance-dependent blend, with a
            # local second-moment variance approximation instead of GL high-pass passes.
            variance = np.maximum(0, cv2.blur(original * original, kernel) - mean * mean).mean(axis=2)
            red_gate = np.clip(4 * (np.minimum(original[:, :, 2], mean[:, :, 2] - 0.1) - 0.2), 0, 1)
            gain = (smooth * 0.1 * red_gate / (variance + 0.1))[:, :, None]
            pixels = original + gain * (mean - original)
        if brighten:
            # A restrained midtone lift, not GPUPixel's bundled color LUTs.
            pixels = pixels + (0.32 * brighten) * pixels * (1 - pixels)
        delta = (pixels - original) * (255 * mask[:, :, None])
        output[region] = np.rint(np.clip(output[region] + delta, 0, 255)).astype(np.uint8)
    return output


def box_iou(a, b):
    distance = np.maximum(0, np.minimum(a[:2] + a[2:4], b[:2] + b[2:4]) - np.maximum(a[:2], b[:2]))
    intersection = distance[0] * distance[1]
    return intersection / max(1, (a[2] * a[3] + b[2] * b[3]) - intersection)


class FaceDetector:
    def __init__(self):
        model = Path(__file__).with_name('yunet.onnx').read_bytes()
        # The buffer overload also works when the Windows app path contains non-ASCII.
        self.detector = cv2.FaceDetectorYN.create('onnx', model, b'', (320, 320), 0.82, 0.3, 1000)
        self.previous = []

    def get_faces(self, frame):
        height, width = frame.shape[:2]
        scale = min(1, 640 / max(width, height))
        small = cv2.resize(frame, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_AREA) if scale < 1 else frame
        self.detector.setInputSize((small.shape[1], small.shape[0]))
        _, detections = self.detector.detect(small)
        faces = []
        if detections is not None:
            for detection in sorted(detections, key=lambda row: row[2] * row[3], reverse=True)[:8]:
                face = detection[:14].copy()
                face[::2] *= width / small.shape[1]
                face[1::2] *= height / small.shape[0]
                if not np.isfinite(face).all() or min(face[2:4]) < 24:
                    continue
                # Stabilize confident matches, but never apply an old box to a frame without a face.
                candidate = max(self.previous, key=lambda old: box_iou(face, old), default=None)
                if candidate is not None and box_iou(face, candidate) > 0.60:
                    face = face * 0.75 + candidate * 0.25
                faces.append(face)
        self.previous = faces
        return faces


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('width', type=int)
    parser.add_argument('height', type=int)
    parser.add_argument('smooth', type=float)
    parser.add_argument('brighten', type=float)
    args = parser.parse_args()
    detector = FaceDetector()
    frame_bytes = args.width * args.height * 3
    count, changed = 0, 0
    while True:
        raw = sys.stdin.buffer.read(frame_bytes)
        if not raw:
            break
        if len(raw) != frame_bytes:
            raise ValueError('Incomplete decoded video frame')
        count += 1
        frame = np.frombuffer(raw, dtype=np.uint8).reshape((args.height, args.width, 3))
        faces = detector.get_faces(frame)
        if faces:
            output = retouch(frame, faces, args.smooth, args.brighten)
            if not np.array_equal(output, frame):
                changed += 1
            sys.stdout.buffer.write(output.tobytes())
        else:
            sys.stdout.buffer.write(raw)
    sys.stdout.buffer.flush()
    print('BEAUTY_RESULT ' + json.dumps({'frames': count, 'retouched_frames': changed}), file=sys.stderr)


if __name__ == '__main__':
    main()
