#!/usr/bin/env python3
"""Audit two ordered title reel triplets offline. Needs ffmpeg/ffprobe, NumPy, Pillow >= 10.1."""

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


W, H = 480, 270
FPS, K = 15, 45
INK, CORE = 48, 180
STILL = 23
STRIP = (0, 2, 4, 7, 11, 16, STILL, 32, 40, 44)
ROLES = ('reference', 'baseline', 'candidate')
OFFICIAL = (*range(201, 233), *range(301, 321))


def probe(path, fps, size, slots):
    if not path.is_file():
        raise ValueError(f'{path}: expected a local file')
    data = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height,avg_frame_rate,time_base,sample_aspect_ratio,'
        'color_range,color_space:stream_side_data=rotation:packet=pts', '-of', 'json', str(path),
    ]))
    if not data.get('streams'):
        raise ValueError(f'{path}: video stream missing')
    stream = data['streams'][0]
    if ((stream['width'], stream['height']) != size or Fraction(stream['avg_frame_rate']) != fps
            or stream.get('sample_aspect_ratio') not in (None, 'N/A', '1:1')
            or any(side.get('rotation', 0) % 360 for side in stream.get('side_data_list', []))):
        raise ValueError(f'{path}: expected unrotated {size} square pixels at {fps} fps')
    # Sort presentation times, not decode times (B frames). All six MP4s have exact grids.
    pts = sorted(int(p['pts']) for p in data.get('packets', []) if 'pts' in p)
    step = 1 / (Fraction(stream['time_base']) * fps)
    count = slots * 3 * fps
    if (len(data.get('packets', [])) != count or step.denominator != 1
            or pts != list(range(0, count * int(step), int(step)))):
        raise ValueError(f'{path}: expected {count} consecutive timestamps starting at zero')
    return dict(path=str(path), fps=fps, size=size, frames=count, pts_step=int(step),
                time_base=stream['time_base'], color_space=stream.get('color_space'),
                color_range=stream.get('color_range'))


@contextmanager
def decode(info):
    """Read whole slots without seeking, interpolating or converting frame rates."""
    n = info['fps'] * 3
    command = [
        'ffmpeg', '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file,pipe',
        '-noautorotate', '-threads', '3', '-i', info['path'], '-map', '0:v:0', '-an', '-sn', '-dn',
        '-filter_threads', '2', '-vf', f'scale={W}:{H}:flags=area,format=rgb24', '-threads:v', '1',
        '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1',
    ]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
        def read():
            size = W * H * 3 * n
            raw = proc.stdout.read(size)
            if len(raw) != size:
                raise ValueError(f'{info["path"]}: truncated slot ({len(raw)} of {size} bytes)')
            return np.frombuffer(raw, np.uint8).reshape(n, H, W, 3)

        try:
            yield read
            if proc.stdout.read(1) or proc.wait() != 0:
                raise ValueError(f'{info["path"]}: extra frames or decode failure')
        finally:
            if proc.poll() is None:
                proc.kill()


def ratio(a, b):
    return round(float(a) / float(b), 5) if b else None


def bounds(mask):
    # Trim 0.5% of ink from each end of each projection to limit ringing and stray flecks.
    def limits(hist):
        cdf = hist.cumsum(axis=1)
        total = cdf[:, -1:]
        return (cdf <= total * .005).sum(1), (cdf < total * .995).sum(1) + 1

    left, right = limits(mask.sum(1))
    top, bottom = limits(mask.sum(2))
    box = np.stack((left, top, right, bottom), axis=1)
    box[right <= left] = 0
    return box


def features(frames):
    peak = np.maximum(np.maximum(frames[..., 0], frames[..., 1]), frames[..., 2])
    mask = peak >= INK
    core = peak >= CORE
    pixels = mask.sum((1, 2))
    rgb = frames[mask]
    # Foreground color distributions, irrespective of glyph position.
    cdf = None
    if len(rgb):
        cdf = np.array([np.bincount(ch, minlength=256).cumsum() for ch in rgb.T]) / len(rgb)
    # A coarse spatial grid still sees opposing movements even if total ink stays constant.
    grid = np.stack([np.asarray(Image.fromarray(f).resize((W // 10, H // 10), Image.Resampling.BOX))
                     for f in frames]).astype(np.int16)
    grid[grid.max(-1) < 6] = 0
    change = np.diff(grid, axis=0)
    change[np.abs(change) <= 3] = 0
    boxes = bounds(mask)
    summary = {
        'ink_pixels': pixels.tolist(), 'core_pixels': core.sum((1, 2)).tolist(),
        'bounds_ltrb': [box.tolist() if area else None for box, area in zip(boxes, pixels)],
        'ink_mean_rgb': rgb.mean(0).round(2).tolist() if len(rgb) else None,
        'motion_by_step': [ratio(x, grid.sum() / K) for x in np.abs(change).sum((1, 2, 3))],
    }
    return dict(mask=mask, core=core, boxes=boxes, cdf=cdf, grid=grid, change=change, summary=summary)


def compare(ref, other, rgb_ref, rgb_other):
    stats, curves = {}, {}
    for name, key in [('ink', 'mask'), ('core', 'core')]:
        a, b = ref[key], other[key]
        hit = (a & b).sum((1, 2))
        union = (a | b).sum((1, 2))
        stats[name + '_iou'] = ratio(hit.sum(), union.sum())
        stats[name + '_recall'] = ratio(hit.sum(), a.sum())
        stats[name + '_precision'] = ratio(hit.sum(), b.sum())
        stats[name + '_area_ratio'] = ratio(b.sum(), a.sum())
        curves[name + '_iou'] = [ratio(h, u) for h, u in zip(hit, union)]

    a, b = ref['boxes'], other['boxes']
    extent_a, extent_b = a[:, 2:] - a[:, :2], b[:, 2:] - b[:, :2]
    overlap = np.maximum(0, np.minimum(a[:, 2:], b[:, 2:]) - np.maximum(a[:, :2], b[:, :2]))
    both = overlap.prod(1)
    either = extent_a.prod(1) + extent_b.prod(1) - both
    stats['box_iou'] = ratio(both.sum(), either.sum())
    curves['box_iou'] = [ratio(h, u) for h, u in zip(both, either)]
    for i, dim in enumerate(('width', 'height')):
        stats[dim + '_ratio'] = ratio(extent_b[:, i].sum(), extent_a[:, i].sum())
    center_distance = np.linalg.norm((a[:, :2] + a[:, 2:] - b[:, :2] - b[:, 2:]) / 2, axis=1)
    weights = np.minimum(extent_a.prod(1), extent_b.prod(1))
    stats['center_error_px'] = ratio(center_distance @ weights, weights.sum())
    stats['palette_distance'] = (ratio(np.abs(ref['cdf'] - other['cdf']).sum(), 3 * 255)
                                 if ref['cdf'] is not None and other['cdf'] is not None else None)
    union = ref['mask'] | other['mask']
    diff = np.abs(np.subtract(rgb_ref[union], rgb_other[union], dtype=np.int16))
    stats['union_rgb_mae'] = ratio(diff.sum(), diff.size * 255)
    a, b = ref['grid'], other['grid']
    stats['grid_iou'] = ratio(np.minimum(a, b).sum(), np.maximum(a, b).sum())
    # Signed frame-to-frame changes: motion in opposite directions cannot cancel out.
    da, db = ref['change'], other['change']
    residual = np.abs(da - db).sum((1, 2, 3))
    mass = a.sum() / K
    stats['motion_error'] = ratio(residual.sum(), mass)
    stats['motion_reference'] = ratio(np.abs(da).sum(), mass)
    stats['motion_render'] = ratio(np.abs(db).sum(), mass)
    curves['motion_error'] = [ratio(value, mass) for value in residual]
    return {'metrics': stats, 'by_frame': curves}


def analyze(alias, preset_id, slot, frames):
    views = [features(f) for f in frames]
    if not views[0]['mask'].any():
        raise ValueError(f'No reference ink for #{alias}; check slot mapping')
    result = {
        'alias': alias, 'preset_id': preset_id, 'slot_zero_based': slot, 'start_seconds': 3 * slot,
        'reference_start_frame': slot * 2 * K, 'render_start_frame': slot * K,
        'inputs': {role: v['summary'] for role, v in zip(ROLES, views)},
    }
    for i in (1, 2):
        result[ROLES[i]] = compare(views[0], views[i], frames[0], frames[i])
    before, after = (result[role]['metrics'] for role in ROLES[1:])
    result['candidate_minus_baseline'] = {
        key: round(value - before[key], 5) if value is not None and before[key] is not None else None
        for key, value in after.items()
    }
    return result


def sheets(folder, family, rows):
    prefix = f'{family}-{rows[0][0]["alias"]:03d}-{rows[-1][0]["alias"]:03d}'
    label, small = (ImageFont.load_default(size=s) for s in (22, 16))
    for motion in (False, True):
        name = prefix + ('-motion.jpg' if motion else '-still.jpg')
        left, top, gap = 112, 72, 8
        cols, cell, row = (len(STRIP), 160, 182) if motion else (3, W, H)
        canvas = Image.new('RGB', (left + cols * (cell + gap), top + len(rows) * (row + gap)), '#16202c')
        draw = ImageDraw.Draw(canvas)
        if motion:
            title = 'Motion | Reference above candidate | k / 15 seconds; source frame = 2k'
            headings = [f'k={k:02d}  {k / FPS:.3f}s' for k in STRIP]
        else:
            title = f'Same frame | k={STILL}, source frame {STILL*2} | {STILL/FPS:.3f}s after cut | 480 x 270'
            headings = [role.title() for role in ROLES]
        draw.text((12, 8), f'{family.title()}   /   {title}', font=label, fill='white')
        for j, text in enumerate(headings):
            draw.text((left + j * (cell + gap) + cell // 2, 52), text, anchor='mm', font=small, fill='#d0dbe8')
        for i, (entry, stills, strips) in enumerate(rows):
            y = top + i * (row + gap)
            entry.setdefault('sheets', {})['motion' if motion else 'still'] = name
            draw.text((12, y + row // 2 - 12), f'#{entry["alias"]:03d}', font=label, fill='#88e1ff')
            if motion:
                for m, role in enumerate(('REF', 'NEW')):
                    draw.text((12, y + 36 + m * 92), role, font=small, fill='#ecf1fc')
                    for j, tile in enumerate(strips[m]):
                        canvas.paste(tile, (left + j * (cell + gap), y + 92 * m))
            else:
                draw.text((12, y + row // 2 + 21), f'{entry["start_seconds"]}s cut', font=small, fill='#ecf1fc')
                for j, tile in enumerate(stills):
                    canvas.paste(tile, (left + j * (cell + gap), y))
        canvas.save(folder / name, quality=96, subsampling=0)


def audit(folder, family, inputs, aliases, ids):
    entries, rows = [], []
    gap = None
    with ExitStack() as stack:
        readers = [stack.enter_context(decode(inputs[r])) for r in ROLES]
        for slot, (alias, preset_id) in enumerate(zip(aliases, ids, strict=True)):
            if alias == 100:
                gap = {role: int(read().max()) for role, read in zip(ROLES, readers)}
                if max(gap.values()) >= INK:
                    raise ValueError(f'Expected blank slot #100, got peak RGB {gap}')
                continue
            frames = [read()[::2 if i == 0 else 1] for i, read in enumerate(readers)]
            entry = analyze(alias, preset_id, slot, frames)
            entries.append(entry)
            stills = [Image.fromarray(f[STILL]) for f in frames]
            strips = [[Image.fromarray(frames[i][k]).resize((160, 90), Image.Resampling.LANCZOS)
                       for k in STRIP] for i in (0, 2)]
            rows.append((entry, stills, strips))
            del frames
            if len(rows) == 8 or slot == len(aliases) - 1:
                sheets(folder, family, rows)
                rows.clear()
                print(f'{family}: through #{alias}', flush=True)
    return entries, gap


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('original', 'before', 'after', 'vendor', 'vendor-before', 'vendor-after', 'out-dir'):
        parser.add_argument('--' + arg, type=Path, required=True)
    parser.add_argument('--vendor-manifest', type=Path,
                        help='Ordered JSON array of {id} (default: cloud-native-selection.json beside vendor)')
    args = parser.parse_args()
    paths = {'local': (args.original, args.before, args.after),
             'official': (args.vendor, args.vendor_before, args.vendor_after)}
    try:
        manifest = (args.vendor_manifest or args.vendor.with_name('cloud-native-selection.json')).expanduser().resolve()
        ids = [e['id'] for e in json.loads(manifest.read_text(encoding='utf-8'))]
        if (len(ids) != len(OFFICIAL) or len(set(ids)) != len(ids)
                or not all(isinstance(i, str) and re.fullmatch(r'[0-9]+', i) for i in ids)):
            raise ValueError('Expected 52 distinct official IDs in native reel order')
        aliases = {'local': range(1, 103), 'official': OFFICIAL}
        names = {'local': [f'title-v1-{n:03d}' for n in aliases['local']],
                 'official': [f'vectcut-title-{n}' for n in ids]}
        inputs = {}
        for family, files in paths.items():
            ref_size = (1920, 1080) if family == 'local' else (1280, 720)
            inputs[family] = {role: probe(path.expanduser().resolve(strict=True), 30 if i == 0 else FPS,
                                          ref_size if i == 0 else (W, H), len(aliases[family]))
                              for i, (role, path) in enumerate(zip(ROLES, files))}
        output = args.out_dir.expanduser().resolve()
        output.mkdir(parents=True, exist_ok=True)
        if any(output.iterdir()):
            raise ValueError(f'{output}: output directory must be empty')
        report = {
            'schema_version': 1, 'inputs': inputs, 'vendor_manifest': str(manifest),
            'canvas_wh': [W, H], 'shared_fps': FPS, 'frames_per_entry': K,
            'still_k': STILL, 'motion_k': STRIP, 'ink_threshold': INK, 'core_threshold': CORE,
            'method': {
                'time': 'Slot s, k=0..44: source 90*s+2*k, both renders 45*s+k at 3*s+k/15 s. '
                        'Full sequential decode, exact zero-origin PTS. No fitted shift, recentering or warping.',
                'order': 'Local slots 1..102 with #100 consumed but excluded. Official manifest in reel order: '
                         '201..232 then 301..320. Order is a supplied contract, not video ID recognition.',
                'foreground': 'FFmpeg area scale to 480x270 RGB24 using source color tags. Ink and bright core '
                              'are max RGB >= 48 and >= 180. Includes plates/art; dark strokes on black '
                              'cannot be isolated. Core is a coverage proxy, not segmented letterforms.',
                'geometry': 'Bounds are LTRB exclusive after trimming 0.5% ink per projection tail. '
                            'Box/ink/core IoU, recall and precision use pooled areas over all shared frames. '
                            'Center distance weighted by smaller box. Size/area ratios are render/reference.',
                'color': 'Union RGB MAE over pixels with ink in either frame, /255. Palette distance is mean '
                         'per-channel 1D Wasserstein distance of all ink RGB values /255, independent of position.',
                'grid': '10x10 px BOX-averaged RGB blocks; peaks <6 zeroed. Grid IoU = sum(min)/sum(max) '
                        'of same-position channels. Shared black adds no credit.',
                'motion': 'Signed successive grid changes, absolute channel steps <=3 suppressed. Motion error '
                          'is sum(abs(change_ref-change_render)) / mean reference grid mass per frame. '
                          'Reference/render activity uses the same denominator; input motion_by_step uses own mass. '
                          'Step index 0 means k=0 to 1. Near-static sources can have little motion error.',
                'interpretation': 'Candidate minus baseline: positive better for IoU, negative better for errors '
                                  'and distances. Ratios target 1. Null means no denominator. These diagnostics '
                                  'are not perceptual scores and do not certify text, fonts or animation.',
            },
            'presets': [],
        }
        with TemporaryDirectory(dir=output, prefix='.audit-') as staging:
            folder = Path(staging)
            for family, files in inputs.items():
                entries, gap = audit(folder, family, files, aliases[family], names[family])
                report['presets'].extend(dict(family=family, **entry) for entry in entries)
                if gap is not None:
                    report['excluded_slot_100_max_rgb'] = gap
            (folder / 'compare-metrics.json').write_text(json.dumps(report, ensure_ascii=False, allow_nan=False,
                                                                   separators=(',', ':')) + '\n', encoding='utf-8')
            for path in folder.iterdir():
                path.replace(output / path.name)
        print(f'Wrote {len(report["presets"])} presets to {output}')
    except (ValueError, KeyError, TypeError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f'{parser.prog}: {exc}\n')


if __name__ == '__main__':
    main()
