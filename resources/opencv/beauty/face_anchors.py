"""YuNet face anchors for character effects. Input is only decoded BGR24, never a media path."""
import json
import math
from pathlib import Path
import runpy
import sys

import cv2
import numpy as np

# -I excludes the script directory. Load only the adjacent, bundled implementation.
FaceDetector = runpy.run_path(str(Path(__file__).resolve().with_name('retouch.py')))['FaceDetector']


def detect(detector, frame):
    # Different crops have different coordinate systems; smooth only after projection.
    detector.previous = []
    faces = detector.get_faces(frame)
    if len(faces) > 1:
        raise ValueError('Multiple faces detected; supply manual anchors for the desired face')
    return faces[0] if faces else None


def project(face, matrix):
    inverse = cv2.invertAffineTransform(matrix)
    points = np.vstack((face[:2] + face[2:4] / 2, face[4:8].reshape(2, 2)))
    center, left, right = cv2.transform(points[None], inverse)[0]
    return center, float(face[2]) * math.hypot(*inverse[0, :2]), left, right


def locate(detector, frame, previous):
    height, width = frame.shape[:2]
    face = detect(detector, frame)
    if face is not None:
        seed = project(face, np.eye(2, 3))
    elif previous is not None:
        # Only use the last box to propose a crop, never to emit a missing detection.
        seed = previous
    else:
        # A trimmed clip can start on a tilted face which YuNet misses at thumbnail size.
        for angle in (32, -32):
            matrix = cv2.getRotationMatrix2D((width / 2, height / 2), angle, 1)
            face = detect(detector, cv2.warpAffine(frame, matrix, (width, height)))
            if face is not None:
                seed = project(face, matrix)
                break
        else:
            return None
    center, box_width = seed[:2]
    # At ~200 pixels YuNet resolves eye-line roll much better than on a 30px face.
    for angle in (0, 32, -32):
        matrix = cv2.getRotationMatrix2D(tuple(map(float, center)), angle, 208 / box_width)
        matrix[:, 2] += 192 - center
        fine = detect(detector, cv2.warpAffine(frame, matrix, (384, 384)))
        if fine is not None:
            return project(fine, matrix)
    return seed if face is not None else None


def analyze(width, height, count):
    detector = FaceDetector()
    previous = None
    values = []
    for index in range(count):
        raw = sys.stdin.buffer.read(width * height * 3)
        if len(raw) != width * height * 3:
            raise ValueError(f'Incomplete video at sample {index}')
        frame = np.frombuffer(raw, dtype=np.uint8).reshape(height, width, 3)
        result = locate(detector, frame, previous)
        if result is None:
            raise ValueError(f'No face detected at sample {index}; shorten the interval or supply manual anchors')
        center, size, left, right = result
        if previous is not None and (math.dist(previous[0], center) > max(size, previous[1]) * .65 or
                                     not .55 < size / previous[1] < 1.8):
            raise ValueError(f'Discontinuous face detections at sample {index}; supply manual anchors')
        previous = result
        dx, dy = right - left
        if dx <= 0 or math.hypot(dx, dy) < size * .2:
            raise ValueError('Ambiguous face landmarks; supply manual anchors')
        x, y = (left + right) / 2
        values.append([x, y, math.hypot(dx, dy), math.degrees(math.atan2(dy, dx))])

    # A centered filter avoids motion lag. The local artwork has ~34 design units
    # between eyes and a built-in 4 degree tilt (people-art.tsx / people-face.tsx).
    anchors = []
    for i in range(count):
        samples = values[max(0, i - 2):i + 3]
        x, y, distance, angle = np.mean(samples, axis=0)
        unit = distance / 34
        anchors.append([float(x - 2 * unit), float(y - 19 * unit), float(unit), float(angle - 4)])
    return anchors


if __name__ == '__main__':
    w, h, n = map(int, sys.argv[1:])
    if min(w, h) < 32 or max(w, h) > 1280 or not 1 <= n <= 600:
        raise ValueError('Unsupported face analysis dimensions or sample count')
    try:
        print(json.dumps(analyze(w, h, n), allow_nan=False))
    except ValueError as error:
        sys.exit(str(error))
