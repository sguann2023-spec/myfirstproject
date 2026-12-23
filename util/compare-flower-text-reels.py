#!/usr/bin/env python3
"""Compare three local, ordered flower-text reels. Requires ffmpeg, ffprobe, NumPy and Pillow >= 10.1."""

import argparse
from contextlib import ExitStack, contextmanager
from fractions import Fraction
import json
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image, ImageDraw, ImageFont


FPS = 30
FRAMES_PER_PRESET = 3 * FPS
PRESET_COUNT = 75
TOTAL_FRAMES = PRESET_COUNT * FRAMES_PER_PRESET
WIDTH, HEIGHT = 480, 270
DEFAULT_ROI = (112, 79, 256, 112)  # x, y, width, height on the 480 × 270 canvas.
ANIMATED_IDS = (8, 11, 19, 20, 24, 25, 27, 32, 40, 48, 50, 54, 55, 56, 58, 61)
DYNAMIC_FRAMES = (0, 15, 30, 45, 60, 75, 89)
ROLES = ('original', 'before', 'after')


def preset_id(number):
    return f'flower-v1-{number:02d}'


def probe(path):
    # Read packet metadata, not decoded frames. MP4 reels have one video sample per packet.
    data = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v:0',
        '-show_streams', '-show_packets', '-show_entries',
        'stream=width,height,r_frame_rate,avg_frame_rate,time_base,nb_frames,sample_aspect_ratio,'
        'color_space,color_range:stream_side_data=rotation:packet=pts',
        '-of', 'json', str(path),
    ]))
    streams = data.get('streams', [])
    if not streams:
        raise ValueError(f'{path}: no video stream')
    stream = streams[0]
    if stream.get('sample_aspect_ratio') not in (None, 'N/A', '1:1') or any(
        side.get('rotation', 0) % 360 for side in stream.get('side_data_list', [])
    ):
        raise ValueError(f'{path}: expected square pixels and no rotation')
    if Fraction(stream['r_frame_rate']) != FPS:
        raise ValueError(f'{path}: expected nominal {FPS} fps, got {stream["r_frame_rate"]}')
    size = [stream['width'], stream['height']]
    declared = stream.get('nb_frames', 'N/A')
    if declared != 'N/A' and int(declared) != TOTAL_FRAMES:
        raise ValueError(f'{path}: expected {TOTAL_FRAMES} video frames, container declares {declared}')
    packets = data.get('packets', [])
    if len(packets) != TOTAL_FRAMES:
        raise ValueError(f'{path}: expected {TOTAL_FRAMES} video packets, found {len(packets)}')
    if any('pts' not in packet for packet in packets):
        raise ValueError(f'{path}: missing packet presentation timestamps')
    pts = sorted(int(packet['pts']) for packet in packets)  # H.264 B-frames arrive out of order.
    time_base = Fraction(stream['time_base'])
    grid_error = max(abs((stamp - pts[0]) * time_base - Fraction(frame, FPS))
                     for frame, stamp in enumerate(pts))
    if len(set(pts)) != TOTAL_FRAMES or grid_error > time_base:
        raise ValueError(f'{path}: presentation timestamps do not follow the {FPS} fps grid '
                         f'(maximum deviation {float(grid_error):.6g} s)')
    return {
        'path': str(path), 'size': size, 'declared_frames': None if declared == 'N/A' else int(declared),
        'video_packets': len(packets), 'nominal_fps': stream['r_frame_rate'],
        'average_fps': stream['avg_frame_rate'], 'time_base': stream['time_base'],
        'first_pts': pts[0], 'max_pts_grid_error_seconds': float(grid_error),
        'color_space': stream.get('color_space'), 'color_range': stream.get('color_range'),
    }


@contextmanager
def decoder(path):
    # No seek, rate conversion, frame limit or timestamp-based frame selection.
    command = [
        'ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file,pipe',
        '-threads', '3', '-noautorotate', '-i', str(path), '-map', '0:v:0', '-an', '-sn', '-dn',
        '-filter_threads', '2', '-vf', f'scale={WIDTH}:{HEIGHT}:flags=area,format=rgb24',
        '-threads:v', '1', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1',
    ]
    frame_bytes = WIDTH * HEIGHT * 3
    chunk_bytes = FRAMES_PER_PRESET * frame_bytes
    with subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
        decoded = 0

        def read_chunk():
            nonlocal decoded
            data = proc.stdout.read(chunk_bytes)
            if len(data) != chunk_bytes:
                actual, partial = divmod(len(data), frame_bytes)
                raise ValueError(f'{path}: short decode after {decoded + actual} full frames '
                                 f'({partial} trailing bytes); expected {TOTAL_FRAMES} frames')
            decoded += FRAMES_PER_PRESET
            return np.frombuffer(data, dtype=np.uint8).reshape(FRAMES_PER_PRESET, HEIGHT, WIDTH, 3)

        try:
            yield read_chunk
            if proc.stdout.read(1):
                raise ValueError(f'{path}: decoded output exceeds {TOTAL_FRAMES} frames')
            if proc.wait() != 0:
                raise ValueError(f'{path}: ffmpeg decoder failed')
        finally:
            if proc.poll() is None:
                proc.kill()


def foreground_sample(frame, roi, threshold):
    mask = np.any(frame >= threshold, axis=-1)
    xs, ys = np.flatnonzero(mask.any(axis=0)), np.flatnonzero(mask.any(axis=1))
    x, y, w, h = roi
    crop_mask = mask[y:y + h, x:x + w]
    pixels = frame[y:y + h, x:x + w][crop_mask]
    bounds = None if not xs.size else [
        int(xs[0]) / WIDTH, int(ys[0]) / HEIGHT,
        int(xs[-1] + 1) / WIDTH, int(ys[-1] + 1) / HEIGHT,
    ]
    return crop_mask, {
        'normalized_bounds_ltrb': bounds,
        'foreground_pixels_in_roi': len(pixels),
        'foreground_pixels_outside_roi': int(mask.sum()) - len(pixels),
        'foreground_mean_rgb_255': pixels.mean(axis=0).tolist() if len(pixels) else None,
    }


def rgb_mae(a, b, axis=None):
    diff = np.subtract(a, b, dtype=np.int16)
    np.abs(diff, out=diff)
    return diff.mean(axis=axis) / 255


def compare_sample(a, b, mask_a, mask_b):
    intersection = mask_a & mask_b
    overlap = int(intersection.sum())
    union = int((mask_a | mask_b).sum())
    return {
        'silhouette_iou_01': overlap / union if union else None,
        'overlap_foreground_pixels': overlap,
        'overlap_foreground_rgb_mae_01': float(rgb_mae(a[intersection], b[intersection])) if overlap else None,
    }


def compare_chunk(chunks, number, sample_frame, roi, threshold):
    x, y, w, h = roi
    crops = {role: chunks[role][:, y:y + h, x:x + w] for role in ROLES}
    masks, views = {}, {}
    for role in ROLES:
        masks[role], views[role] = foreground_sample(chunks[role][sample_frame], roi, threshold)
    sample_comparison, errors = {}, {}
    for role in ROLES[1:]:
        sample_comparison[role] = compare_sample(
            crops['original'][sample_frame], crops[role][sample_frame], masks['original'], masks[role],
        )
        error = rgb_mae(crops['original'], crops[role], axis=(1, 2, 3))
        errors[role] = {'mean_rgb_mae_01': float(error.mean()), 'rgb_mae_01_by_elapsed_frame': error.tolist()}
    start = (number - 1) * FRAMES_PER_PRESET
    return {
        'preset_id': preset_id(number), 'start_frame_inclusive': start,
        'end_frame_exclusive': start + FRAMES_PER_PRESET,
        'sample': {
            'elapsed_frame': sample_frame, 'elapsed_seconds': sample_frame / FPS,
            'reel_frame': start + sample_frame,
            'inputs': views, 'compared_to_original': sample_comparison,
        },
        'same_elapsed_frame_error': errors,
    }, crops


def sheet(path, title, subtitle, rows, size):
    """Each row has an ID/time label and exact-size pixels for the three roles."""
    w, h = size
    pad, gap, gutter, top = 16, 16, 144, 96
    # Keep corresponding tiles on identical JPEG block boundaries.
    col_width = max((w + 7) // 8 * 8, 120)
    row_height = max(h, 48)
    width = 2 * pad + gutter + 3 * col_width + 2 * gap
    height = top + len(rows) * (row_height + gap) - gap + pad
    image = Image.new('RGB', (width, height), '#161b23')
    draw = ImageDraw.Draw(image)
    title_font, label_font, small_font = (ImageFont.load_default(size=s) for s in (24, 17, 14))
    draw.text((pad, 12), title, font=title_font, fill='#f5f6f7')
    draw.text((pad, 42), subtitle, font=small_font, fill='#bfcbd7')
    lefts = [pad + gutter + i * (col_width + gap) + (col_width - w) // 2 for i in range(3)]
    for left, role in zip(lefts, ROLES):
        draw.text((left + w // 2, 77), role.title(), font=label_font, fill='#f5f6f7', anchor='mm')
    for i, (label, detail, frames) in enumerate(rows):
        y = top + i * (row_height + gap)
        draw.rectangle((pad, y, width - pad - 1, y + row_height - 1), fill='#232c38')
        center = y + row_height // 2
        draw.text((pad + 10, center - 10), label, font=label_font, fill='#f5f6f7', anchor='lm')
        draw.text((pad + 10, center + 11), detail, font=small_font, fill='#bfcbd7', anchor='lm')
        for left, frame in zip(lefts, frames):
            image.paste(Image.fromarray(frame), (left, y + (row_height - h) // 2))
    image.save(path, quality=93, subsampling=0)


def analyze(args, output, inputs):
    page_rows, presets = [], []
    pages, dynamic = [], {}
    dynamic_ids = args.animated_ids or (ANIMATED_IDS if args.dynamic else ())
    with ExitStack() as stack:
        readers = {path: stack.enter_context(decoder(path)) for path in {entry['path'] for entry in inputs.values()}}
        for number in range(1, PRESET_COUNT + 1):
            decoded = {path: read() for path, read in readers.items()}
            chunks = {role: decoded[inputs[role]['path']] for role in ROLES}
            result, crops = compare_chunk(chunks, number, args.sample_frame, args.roi, args.threshold)
            presets.append(result)
            frame = result['sample']['reel_frame']
            page_rows.append((preset_id(number), f'f{frame:04d} / {frame / FPS:.2f}s',
                              [crops[role][args.sample_frame].copy() for role in ROLES]))
            if len(page_rows) == 15:
                first = number - len(page_rows) + 1
                name = f'compare-{first:02d}-{number:02d}.jpg'
                sheet(output / name, f'Flower text | Presets {first:02d}-{number:02d}',
                      f'Same elapsed frame k={args.sample_frame} ({args.sample_frame / FPS:.3f}s)'
                      ' | Zero-based reel frames', page_rows, args.roi[2:])
                pages.append(name)
                page_rows.clear()
            if number in dynamic_ids:
                start = result['start_frame_inclusive']
                name = f'compare-dynamic-{number:02d}.jpg'
                rows = [(f'k={k:02d} / {k / FPS:.2f}s', f'Reel f{start + k:04d}',
                         [crops[role][k] for role in ROLES]) for k in DYNAMIC_FRAMES]
                sheet(output / name, f'{preset_id(number)} | Animation',
                      'Same elapsed frames | Zero-based k and reel frames', rows, args.roi[2:])
                dynamic[preset_id(number)] = name
                del rows
            # Saved static tiles own only their cropped sample; release all 90-frame buffers.
            del chunks, crops, decoded

    report = {
        'schema_version': 1, 'fps': FPS, 'frames_per_preset': FRAMES_PER_PRESET,
        'reel_frames': TOTAL_FRAMES, 'comparison_canvas_wh': [WIDTH, HEIGHT],
        'roi_xywh': args.roi, 'foreground_threshold_255': args.threshold,
        'sample_elapsed_frame': args.sample_frame,
        'dynamic_elapsed_frames': DYNAMIC_FRAMES if dynamic else [],
        'inputs': {role: {**inputs[role], 'decoded_frames': TOTAL_FRAMES} for role in ROLES},
        'sheets': {'pages': pages, 'dynamic': dynamic},
        'method': {
            'alignment': 'Zero-based frame ordinals in presentation order. Preset n starts at (n-1)*90. '
                         'Both renders must already match the reference preset order; this is not inferred. '
                         'No fitted time offsets, dropped/duplicated frames, warps or recentering.',
            'pixels': 'FFmpeg area-scale to 480x270 RGB24 using source color metadata; '
                      'identical fixed ROI in all three reels.',
            'foreground': 'Any RGB channel >= threshold on a black background; dark details may be omitted.',
            'normalized_bounds_ltrb': 'Full-canvas foreground bounds, right/bottom exclusive; null if empty.',
            'silhouette_iou_01': 'ROI foreground intersection / union at the sample frame; null if both empty.',
            'overlap_foreground_rgb_mae_01': 'Sample-frame mean absolute RGB channel error on overlapping '
                                             'ROI foreground pixels, divided by 255; null if none overlap.',
            'same_elapsed_frame_error': 'All 90 same-k pairs, mean absolute RGB channel error over the '
                                        'entire fixed ROI (including background), divided by 255. '
                                        'Array index is k; the mean weights each frame equally.',
            'interpretation': 'Numerical diagnostics only, not perceptual scores or subjective judgments. '
                              'Scale, encoding, mask threshold and animation phase can affect results.',
        },
        'presets': presets,
    }
    (output / 'compare-metrics.json').write_text(json.dumps(report, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    return len(pages), len(dynamic)


def id_list(value):
    ids = []
    for part in value.split(','):
        match = re.fullmatch(r'(?:flower-v1-)?([0-9]{1,2})', part.strip())
        if not match or not 1 <= int(match[1]) <= PRESET_COUNT:
            raise argparse.ArgumentTypeError(f'invalid preset ID: {part!r}')
        ids.append(int(match[1]))
    return tuple(sorted(set(ids)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--original', required=True, type=Path, help='reference reel, 1920x1080 at 30 fps')
    parser.add_argument('--before', required=True, type=Path, help='old render, 480x270 at 30 fps')
    parser.add_argument('--after', required=True, type=Path, help='new render, 480x270 at 30 fps')
    parser.add_argument('--out-dir', required=True, type=Path, help='new or empty local output directory')
    parser.add_argument('--sample-frame', type=int, default=15, metavar='K', help='shared local frame 0-89 (default: 15)')
    parser.add_argument('--roi', type=int, nargs=4, metavar=('X', 'Y', 'W', 'H'), default=DEFAULT_ROI,
                        help='fixed crop on 480x270 canvas (default: 112 79 256 112)')
    parser.add_argument('--threshold', type=int, default=16, help='foreground max-channel threshold (default: 16)')
    parser.add_argument('--dynamic', action='store_true', help='write dynamic sheets for all 16 known animated IDs')
    parser.add_argument('--animated-ids', type=id_list, metavar='ID,ID,...',
                        help='write dynamic sheets for this list instead (e.g. 8,flower-v1-11)')
    args = parser.parse_args()
    if not 0 <= args.sample_frame < FRAMES_PER_PRESET or not 1 <= args.threshold <= 255:
        parser.error('--sample-frame must be 0-89 and --threshold 1-255')
    x, y, w, h = args.roi
    if not (0 <= x < x + w <= WIDTH and 0 <= y < y + h <= HEIGHT):
        parser.error('--roi must have positive width/height and fit inside 480x270')

    try:
        output = args.out_dir.expanduser().resolve()
        inputs, probed = {}, {}
        for role in ROLES:
            path = getattr(args, role).expanduser().resolve(strict=True)
            if not path.is_file():
                raise ValueError(f'{path}: expected a local file')
            if path not in probed:
                probed[path] = probe(path)
            inputs[role] = probed[path]
            expected = [1920, 1080] if role == 'original' else [WIDTH, HEIGHT]
            if inputs[role]['size'] != expected:
                raise ValueError(f'{role} {path}: expected {expected[0]}x{expected[1]}, got {inputs[role]["size"]}')
        output.mkdir(parents=True, exist_ok=True)
        if any(output.iterdir()):
            raise ValueError(f'{output}: output directory must be empty')
        # Keep incomplete sheets unpublished if a later chunk fails frame-count verification.
        with TemporaryDirectory(prefix='.compare-', dir=output) as staging:
            page_count, dynamic_count = analyze(args, Path(staging), inputs)
            for path in Path(staging).iterdir():
                path.replace(output / path.name)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f'{parser.prog}: {error}\n')
    print(f'Verified {TOTAL_FRAMES} decoded frames per reel. Wrote {page_count} page sheets, '
          f'{dynamic_count} dynamic sheets and compare-metrics.json to {output}')


if __name__ == '__main__':
    main()
