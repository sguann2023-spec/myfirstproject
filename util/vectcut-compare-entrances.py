#!/usr/bin/env python3
"""Compare local VectCut entrance reels and estimate observable 2D motion."""

import argparse
from collections import deque
from concurrent.futures import ProcessPoolExecutor
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
import json
import math
import os
from pathlib import Path
import shutil
import subprocess

# Each worker fits one effect. Never start a second pool inside numpy/scipy.
for variable in ('OPENBLAS_NUM_THREADS', 'OMP_NUM_THREADS', 'VECLIB_MAXIMUM_THREADS', 'MKL_NUM_THREADS'):
    os.environ[variable] = '1'

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps
from scipy import ndimage, optimize, signal

MEDIA = ('image', 'video')
VARIANTS = ('baseline', 'matched')
IDENTITY = np.zeros(5)
LUMA = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
BOUNDS = ((-1.35, 1.35), (-1.35, 1.35), (math.log(.12), math.log(4)),
          (math.log(.12), math.log(4)), (-2 * math.pi, 2 * math.pi))


@dataclass(frozen=True)
class Clip:
    name: str
    start: int
    end: int
    motion: int

    def offsets(self, fps):
        # Include the first frame after motion and two stable hold probes.
        last = self.end - self.start - 1
        return list(range(self.motion)) + sorted({self.motion, min(last, self.motion + round(fps / 3)),
                                                  min(last, self.motion + fps)})


def load_plan(path, batch_ids):
    with path.open(encoding='utf-8') as file:
        plan = json.load(file)
    fps = int(plan['render']['framerate'])
    canvas = tuple(int(plan['canvas'][axis]) for axis in ('width', 'height'))
    if not 1 <= fps <= 120 or min(canvas) <= 0:
        raise ValueError('Invalid plan framerate or canvas size')

    def frame(seconds):
        value = float(seconds) * fps
        if not math.isclose(value, round(value), abs_tol=1e-5):
            raise ValueError(f'Plan time {seconds} is not on the {fps} fps frame grid')
        return round(value)

    clips = {}
    for medium, batch_id in batch_ids.items():
        candidates = [b for b in plan['batches'] if b['id'] == batch_id and b['medium'] == medium
                      and b['category'] == 'intro']
        if len(candidates) != 1 or not candidates[0]['clips']:
            raise ValueError(f'Expected one nonempty intro batch {batch_id!r} for {medium}')
        clips[medium] = [Clip(c['name'], frame(c['start']), frame(c['end']), frame(c['animationSeconds']))
                         for c in candidates[0]['clips']]
        previous_end = 0
        for clip in clips[medium]:
            if not (previous_end <= clip.start and 0 < clip.motion < clip.end - clip.start):
                raise ValueError(f'Overlapping clip or missing motion/hold in {batch_id}: {clip.name}')
            previous_end = clip.end
    if len(clips) == 2 and [(c.name, c.end - c.start, c.motion) for c in clips['image']] != [
            (c.name, c.end - c.start, c.motion) for c in clips['video']]:
        raise ValueError('Image and video batches must have the same effect order and relative timings')
    return fps, canvas, clips


def inside(canvas, long_side):
    return tuple(max(1, round(side * long_side / max(canvas))) for side in canvas)


def select_filter(frames):
    ranges = []
    for frame in frames:
        if ranges and ranges[-1][1] + 1 == frame:
            ranges[-1][1] = frame
        else:
            ranges.append([frame, frame])
    return '+'.join(f'eq(n,{low})' if low == high else f'between(n,{low},{high})' for low, high in ranges)


@contextmanager
def decoder(ffmpeg, path, fps, size, frames, contain=False):
    w, h = size
    resize = f'scale={w}:{h}:flags=area'
    if contain:
        resize += f':force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black'
    vf = f"fps={fps}:start_time=0,select='{select_filter(frames)}',{resize},setsar=1"
    command = [ffmpeg, '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-threads', '2',
               '-i', str(path), '-map', '0:v:0', '-an', '-sn', '-dn', '-filter_threads', '1',
               '-vf', vf, '-fps_mode', 'passthrough', '-frames:v', str(len(frames)), '-threads:v', '1',
               '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']
    with subprocess.Popen(command, stdout=subprocess.PIPE) as proc:
        def read(count, allow_short=False):
            frame_bytes = h * w * 3
            data = proc.stdout.read(count * frame_bytes)
            actual, partial = divmod(len(data), frame_bytes)
            if partial or (actual != count and not allow_short):
                raise ValueError(f'{path}: short decode (expected {count}, got {actual}); '
                                 'check that it covers the selected plan frames')
            return np.frombuffer(data, dtype=np.uint8).reshape(actual, h, w, 3)
        try:
            yield read
        except BaseException:
            proc.terminate()
            raise
        finally:
            proc.stdout.close()
        if proc.wait() != 0:
            raise ValueError(f'FFmpeg exited with an error decoding {path}')


def fit_rgb(frame, size):
    return np.asarray(Image.fromarray(frame).resize(size, Image.Resampling.LANCZOS), dtype=np.float32) / 255


class Registration:
    """Forward center-relative translation @ rotation @ axis scales over black."""

    def __init__(self, reference, target):
        self.ref = reference
        self.target = target
        self.a = (reference @ LUMA).astype(np.float64)
        self.b = (target @ LUMA).astype(np.float64)
        self.h, self.w = self.a.shape
        self.center = (np.array(self.a.shape) - 1) / 2
        self.energy = np.sum(self.b ** 2)
        self.shifts = (np.arange(1 - self.h, self.h), np.arange(1 - self.w, self.w))
        self.overlap_indices = tuple((np.maximum(0, -d), np.minimum(n, n - d))
                                     for n, d in zip((self.h, self.w), self.shifts))

    def warp_args(self, p):
        x, y, log_sx, log_sy, angle = p
        sx, sy = math.exp(log_sx), math.exp(log_sy)
        c, s = math.cos(angle), math.sin(angle)
        matrix = np.array([[c / sy, -s / sy], [s / sx, c / sx]])
        return matrix, self.center - matrix @ (self.center + [y * self.h, x * self.w])

    def warp(self, p, plane=None):
        return ndimage.affine_transform(self.a if plane is None else plane, *self.warp_args(p),
                                        order=1, mode='grid-constant', prefilter=False)

    @staticmethod
    def gain(predicted, actual):
        return float(np.clip(np.sum(predicted * actual) / max(np.sum(predicted ** 2), 1e-10), 0, 1.25))

    def loss(self, p, sigma=0):
        pred = self.warp(p)
        target = self.b
        if sigma:
            pred = ndimage.gaussian_filter(pred, sigma)
            target = self.smooth_target[sigma]
        return np.sum((target - self.gain(pred, target) * pred) ** 2) / self.energy

    def refine(self, seed, sigma=0):
        result = optimize.minimize(lambda p: self.loss(p, sigma), seed,
                                   method='L-BFGS-B', jac='2-point', bounds=BOUNDS,
                                   options={'maxiter': 18, 'ftol': 2e-6, 'finite_diff_rel_step': 1e-5})
        p = result.x
        p[4] = (p[4] + math.pi) % (2 * math.pi) - math.pi
        return p

    def translation_seed(self, p):
        # Zero-padded cross-correlation, divided by the predicted overlap energy.
        # It supplies a large-motion initializer, not a confidence measurement.
        a = self.warp(p)
        h, w = self.h, self.w
        correlation = signal.fftconvolve(self.b, a[::-1, ::-1], mode='full')
        iy, ix = self.shifts
        (y0, y1), (x0, x1) = self.overlap_indices
        integral = np.pad(np.cumsum(np.cumsum(a ** 2, axis=0), axis=1), ((1, 0), (1, 0)))
        norm = (integral[y1[:, None], x1] + integral[y0[:, None], x0]
                - integral[y0[:, None], x1] - integral[y1[:, None], x0])
        correlation /= np.sqrt(np.maximum(norm, max(.015 * np.sum(a ** 2), 1e-9)))
        row, col = np.unravel_index(np.argmax(correlation), correlation.shape)
        out = p.copy()
        out[:2] = ix[col] / w, iy[row] / h
        return out

    def geometry(self, previous):
        simple = min((IDENTITY, previous), key=self.loss)
        if self.loss(simple) < .001:
            return simple
        best = min((simple, self.refine(simple)), key=self.loss)
        if self.loss(best) > .018:
            sigma = 1.5
            self.smooth_target = {sigma: ndimage.gaussian_filter(self.b, sigma)}
            # Recover from lost tracking with coarse location/scale/angle proposals.
            # Rank distinct angle buckets so several nearly identical starts cannot
            # crowd out an alternative orientation. Smooth only the reacquisition.
            def seed_for(degrees, scales):
                bucket = []
                for scale in scales:
                    p = np.array([0, 0, math.log(scale), math.log(scale), math.radians(degrees)])
                    bucket.extend((p, self.translation_seed(p)))
                return min(bucket, key=lambda p: self.loss(p, sigma))

            def recover(seed):
                candidate = self.refine(seed, sigma=sigma)
                return min((self.refine(candidate), candidate), key=self.loss)

            flat = seed_for(0, (.22, .38, .60, .80, 1, 1.28, 1.55, 1.95, 2.6, 3.5))
            best = min((best, recover(flat)), key=self.loss)
            if self.loss(best) > .018:
                candidates = [seed_for(angle, (.68, 1, 1.5)) for angle in range(-180, 180, 15) if angle]
                ranked = sorted(candidates, key=lambda p: self.loss(p, sigma))
                for seed in ranked[:4]:
                    best = min((best, recover(seed)), key=self.loss)
                    if self.loss(best) < .008:
                        break
        # Drop subpixel drift and omit anisotropy when the same frame is explained equally well.
        simplified = best.copy()
        for keys, value in [([0], 0), ([1], 0), ([4], 0), ([2, 3], 0), ([2, 3], np.mean(best[2:4]))]:
            if np.max(np.abs(simplified[keys] - value)) > (.008 if keys != [2, 3] else .014):
                continue
            trial = simplified.copy()
            trial[keys] = value
            if self.loss(trial) <= self.loss(best) + .0008:
                simplified = trial
        return simplified

    @staticmethod
    def interval(cost):
        # Lowest cost contiguous run, relative to predicting black outside it.
        cumulative = np.r_[0., np.cumsum(cost)]
        totals = cumulative[None, :] - cumulative[:, None]
        length = np.arange(len(cumulative))[None, :] - np.arange(len(cumulative))[:, None]
        totals[length < 4] = np.inf
        start, end = np.unravel_index(np.argmin(totals), totals.shape)
        return start, end

    def clip(self, p):
        pred = self.warp(p)
        h, w = pred.shape
        gain = self.gain(pred, self.b)
        # Estimate gain from pixels where both frames are clearly visible. A fade and a
        # large black reveal would otherwise produce the same low initial global gain.
        visible = (self.b > .055) & (pred > .055)
        if np.count_nonzero(visible) < 24:
            return None
        gain = max(gain, float(np.clip(np.median(self.b[visible] / pred[visible]), 0, 1.25)))
        bounds = (0, 0, w, h)
        for _ in range(2):
            cost = gain ** 2 * pred ** 2 - 2 * gain * pred * self.b
            x0, y0, x1, y1 = bounds
            x0, x1 = self.interval(np.sum(cost[y0:y1], axis=0))
            y0, y1 = self.interval(np.sum(cost[:, x0:x1], axis=1))
            bounds = (x0, y0, x1, y1)
            masked = np.zeros_like(pred)
            masked[y0:y1, x0:x1] = pred[y0:y1, x0:x1]
            gain = self.gain(masked, self.b)
        cropped_energy = np.sum(pred ** 2) - np.sum(masked ** 2)
        if cropped_energy < .035 * np.sum(pred ** 2) or np.sum(masked ** 2) < .10 * np.sum(pred ** 2):
            return None
        return bounds, np.sum((self.b - gain * masked) ** 2) / self.energy

    def measure(self, previous, gain_at_hold):
        observed = foreground_bounds(self.target)
        signal_rms = math.sqrt(self.energy / self.b.size)
        if signal_rms < .009 or observed is None:
            return {'confidence': 'unobservable', 'model': None, 'transform': None,
                    'reason': 'Near black: opacity, clipping, and off-screen geometry are not distinguishable.',
                    'non_background_bbox': observed}, previous
        if np.std(self.a) < .012:
            return {'confidence': 'unobservable', 'model': None, 'transform': None,
                    'reason': 'Reference has too little contrast for registration.',
                    'non_background_bbox': observed}, previous
        p = self.geometry(previous)
        unmasked_loss = self.loss(p)
        rect = None
        if unmasked_loss > .008:
            for candidate in (p, IDENTITY, previous):
                clipped = self.clip(candidate)
                if clipped and clipped[1] < .70 * unmasked_loss and unmasked_loss - clipped[1] > .008:
                    p, (rect, unmasked_loss) = candidate, clipped
        pred = np.stack([self.warp(p, self.ref[:, :, i]) for i in range(3)], axis=2)
        if rect is not None:
            x0, y0, x1, y1 = rect
            mask = np.zeros(pred.shape[:2], dtype=bool)
            mask[y0:y1, x0:x1] = True
            pred[~mask] = 0
        gain = self.gain(pred, self.target)
        rmse = rms(self.target - gain * pred)
        nrmse = rmse / max(rms(self.target), .009)
        # Broad empirical tiers, not probabilities. Near-black fades and tiny
        # visible slivers are inherently less well constrained than a full frame.
        reliable_area = np.mean(np.max(gain * pred, axis=2) > .025)
        confidence = ('high' if nrmse < .13 and reliable_area > .025 and signal_rms > .025 else
                      'medium' if nrmse < .24 and reliable_area > .012 else 'low')
        x, y, sx, sy, angle = p
        axes = []
        if abs(x) > .002 or abs(y) > .002:
            axes.append('translation')
        if abs(sx - sy) > .012:
            axes.append('axis_scale')
        elif max(abs(sx), abs(sy)) > .006:
            axes.append('uniform_scale')
        if abs(angle) > .007:
            axes.append('rotation')
        if rect is not None:
            axes.append('rectangular_clip')
        if gain / gain_at_hold < .975:
            axes.append('opacity')
        return {
            'model': '+'.join(axes) or 'identity', 'confidence': confidence,
            'transform': {'tx_canvas_fraction': rounded(x), 'ty_canvas_fraction': rounded(y),
                          'scale_x': rounded(math.exp(sx)), 'scale_y': rounded(math.exp(sy)),
                          'rotation_cw_deg': rounded(math.degrees(angle)),
                          'effective_alpha': rounded(np.clip(gain / gain_at_hold, 0, 1)),
                          'rgb_gain': rounded(gain)},
            'rgb_rmse_255': rounded(rmse * 255), 'relative_rgb_rmse': rounded(nrmse),
            'non_background_bbox': observed,
            'rectangular_clip_bbox': bbox(rect, self.w, self.h) if rect is not None else None,
        }, p if confidence != 'low' else previous


def rounded(value):
    return round(float(value), 5)


def rms(data):
    return float(np.sqrt(np.mean(np.square(data))))


def bbox(rect, width, height):
    return [rounded(v / limit) for v, limit in zip(rect, (width, height, width, height))]


def foreground_bounds(frame):
    # Not an alpha matte: black source pixels and letterboxing are indistinguishable.
    active = np.max(frame, axis=2) > 9 / 255
    rows = np.flatnonzero(np.sum(active, axis=1) >= max(2, round(.02 * frame.shape[1])))
    cols = np.flatnonzero(np.sum(active, axis=0) >= max(2, round(.02 * frame.shape[0])))
    if rows.size and cols.size:
        return bbox((cols[0], rows[0], cols[-1] + 1, rows[-1] + 1), frame.shape[1], frame.shape[0])
    return None


def identity_error(reference, target):
    gain = Registration.gain(reference, target)
    return rms(target - gain * reference) / max(rms(target), .009), gain


def fit_medium(medium, frames, offsets, motion, size, sources):
    targets = [fit_rgb(frame, size) for frame in frames]
    probes = list(range(min(motion + 1, len(offsets) - 1), len(offsets)))
    hold = targets[probes[-1]]
    source = sources.get(medium)
    if medium == 'image':
        gain = 1.
        references = [hold] * len(targets)
        reference_kind = 'same_effect_hold'
        hold_error = max(identity_error(hold, targets[i])[0] for i in probes)
        calibration = {'hold_frame': offsets[probes[-1]], 'hold_relative_rgb_rmse': rounded(hold_error)}
        if source is not None:
            error, source_gain = identity_error(source, hold)
            calibration.update(source_to_hold_relative_rgb_rmse=rounded(error), source_to_hold_rgb_gain=rounded(source_gain))
    elif source is not None:
        # Native offsets reset with each input clip. Check for a small constant
        # source lag using the hold, never by matching to an animation frame.
        valid_lags = [lag for lag in (0, -1, 1, -2, 2) if all(0 <= offsets[i] + lag < len(source) for i in probes)]
        if not valid_lags:
            return {'reference': None, 'reason': 'Staged video ends before the hold probes.', 'samples': []}
        def check(lag):
            return np.median([identity_error(source[offsets[i] + lag], targets[i]) for i in probes], axis=0)
        lag = min(valid_lags, key=lambda d: check(d)[0] + .008 * abs(d))
        error, raw_gain = check(lag)
        calibration = {'source_offset_frames': lag, 'hold_relative_rgb_rmse': rounded(error),
                       'hold_rgb_gain': rounded(raw_gain), 'hold_frames': [offsets[i] for i in probes]}
        # Do not normalize a mismatch as if it were a reliable end state.
        hold_error = error
        gain = max(.1, raw_gain) if hold_error < .22 else 1.
        references = [source[frame + lag] if 0 <= frame + lag < len(source) else None for frame in offsets]
        reference_kind = 'time_matched_staged_video'
    else:
        return {'reference': None, 'reason': 'Provide the staged video to fit moving content; a still hold is not time-matched.',
                'samples': []}
    previous = IDENTITY
    measurements = []
    for index in range(len(targets) - 1, -1, -1):
        if references[index] is None:
            fit = {'model': None, 'transform': None, 'confidence': 'unobservable',
                   'reason': 'No staged source frame at the calibrated offset.'}
        else:
            fit, previous = Registration(references[index], targets[index]).measure(previous, gain)
        if hold_error >= .22 and fit['confidence'] in ('high', 'medium'):
            fit['confidence'] = 'low'
            fit['reason'] = ('The staged video does not match the hold closely; verify timing and framing.'
                             if medium == 'video' else 'The image hold changes; verify the planned motion duration.')
        measurements.append({'frame': offsets[index], **fit})
    measurements.reverse()
    motion_fits = [row for row in measurements if row['frame'] < motion]
    trusted = [row for row in motion_fits if row['confidence'] in ('high', 'medium')]
    return {'reference': reference_kind, 'calibration': calibration,
            'motion_confidence_counts': {key: sum(row['confidence'] == key for row in motion_fits)
                                         for key in ('high', 'medium', 'low', 'unobservable')},
            'supported_motion_components': sorted({part for row in trusted for part in row['model'].split('+')
                                                  if part != 'identity'}),
            'samples': measurements}


def contact_sheet(path, number, name, lanes, offsets, fps, motion, canvas):
    width, height = inside(canvas, 214)
    gap, header, strip = 9, 62, 19
    total_width = gap + len(lanes) * (width + gap)
    sheet = Image.new('RGB', (total_width, header + len(offsets) * (height + gap + strip)), '#171b24')
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=13)
    # Use a local CJK font when present, without adding a font dependency.
    title_font = font
    for file in ('/System/Library/Fonts/PingFang.ttc', '/System/Library/Fonts/STHeiti Light.ttc',
                 '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'):
        try:
            title_font = ImageFont.truetype(file, 17)
            break
        except OSError:
            pass
    title = f'{number:03d}  {name}'
    try:
        if draw.textlength(title, font=title_font) > total_width - gap * 2:
            title = f'{number:03d}'
        draw.text((gap, gap), title, font=title_font, fill='white')
    except UnicodeError:
        draw.text((gap, gap), f'{number:03d}', font=font, fill='white')
    for col, (label, frames) in enumerate(lanes):
        x = gap + col * (width + gap)
        draw.text((x, 39), label, font=font, fill='#e0e8f5')
        for row, (offset, frame) in enumerate(zip(offsets, frames)):
            y = header + row * (height + gap + strip)
            if frame is not None:
                image = Image.fromarray(frame).resize((width, height), Image.Resampling.LANCZOS)
                sheet.paste(image, (x, y))
            else:
                draw.rectangle((x, y, x + width - 1, y + height - 1), fill='#29313d')
                draw.text((x + 6, y + 8), 'not supplied', font=font, fill='#b5c0d1')
            text = f'{offset:02d}  {offset / fps:.3f}s' + ('  hold' if offset >= motion else '')
            draw.text((x, y + height + 2), text, font=font, fill='#e0e8f5')
    sheet.save(path, quality=91, subsampling=0)


def process_effect(number, clip, native, comparisons, paths, fps, canvas, size, sources, frame_files):
    offsets = clip.offsets(fps)
    name = f'{number:03d}'
    motion_indices = [round((clip.motion - 1) * fraction) for fraction in (0, .035, .10, .17, .28, .43, .62, .83, 1)]
    sheet_indices = sorted(set(motion_indices + list(range(clip.motion, len(offsets)))))
    sheet_offsets = [offsets[i] for i in sheet_indices]

    def samples(frames):
        return [frames[i] for i in sheet_indices]

    contact_paths = {'native': f'sheets/{name}.jpg'}
    sources_preview = paths['video_preview']
    if sources_preview is not None:
        reference = ('Source video', [sources_preview[i] if i < len(sources_preview) else None for i in sheet_offsets])
    else:
        reference = ('Image hold', [native['image'][-1]] * len(sheet_offsets)) if 'image' in native else (
            'Video hold (still)', [native['video'][-1]] * len(sheet_offsets))
    lanes = [('Native ' + medium, samples(frames)) for medium, frames in native.items()] + [reference]
    if len(native) == 1:
        still = paths['image_preview'] if 'image' in native else native['video'][-1]
        lanes.append(('Staged image' if 'image' in native else 'Video hold (still)', [still] * len(sheet_offsets)))
        if 'video' in native and sources_preview is None:
            lanes[1] = ('Source video', [None] * len(sheet_offsets))
    contact_sheet(paths['out'] / contact_paths['native'], number, clip.name, lanes,
                  sheet_offsets, fps, clip.motion, canvas)
    differences = {}
    frame_dirs = {}
    for medium in native:
        layers = {variant: comparisons[variant, medium] for variant in VARIANTS if (variant, medium) in comparisons}
        if layers:
            contact_paths[medium] = f'sheets/{name}-{medium}.jpg'
            contact_sheet(paths['out'] / contact_paths[medium], number, clip.name,
                          [('Native ' + medium, samples(native[medium]))] + [
                              (variant.title(), samples(layers[variant]) if variant in layers else [None] * len(sheet_offsets))
                              for variant in VARIANTS], sheet_offsets, fps, clip.motion, canvas)
            differences[medium] = {}
            for variant, frames in layers.items():
                errors = [rms(actual.astype(np.float32) - expected) for actual, expected in zip(frames, native[medium])]
                differences[medium][variant] = {'motion_mean_rgb_rmse_255': rounded(np.mean(errors[:clip.motion])),
                                                'hold_mean_rgb_rmse_255': rounded(np.mean(errors[clip.motion:])),
                                                'samples': [rounded(value) for value in errors]}
        if frame_files:
            frame_dirs[medium] = f'frames/{name}/{medium}'
            directory = paths['out'] / frame_dirs[medium]
            directory.mkdir(parents=True, exist_ok=True)
            for offset, frame in zip(offsets, native[medium]):
                Image.fromarray(frame).save(directory / f'{offset:04d}.jpg', quality=92, subsampling=0)
    return {'number': number, 'name': clip.name, 'motion_frames': clip.motion, 'sample_frames': offsets,
            'sample_seconds': [rounded(offset / fps) for offset in offsets], 'sheet_sample_frames': sheet_offsets,
            'sheets': contact_paths, 'native_frame_dirs': frame_dirs, 'comparison_to_native': differences,
            'fits': {medium: fit_medium(medium, frames, offsets, clip.motion, size, sources)
                     for medium, frames in native.items()}}


def local_file(path):
    path = path.resolve()
    if not path.is_file():
        raise ValueError(f'Local input file not found: {path}')
    return path


def run(args):
    if not 1 <= args.jobs <= 4 or not 96 <= args.frame_size <= 640 or not 64 <= args.fit_size <= min(192, args.frame_size):
        raise ValueError('Use 1–4 workers, frame size 96–640, and fit size 64–192 no larger than frame size')
    ffmpeg = shutil.which(args.ffmpeg)
    if ffmpeg is None:
        raise ValueError('FFmpeg executable not found; set --ffmpeg')
    root = args.root.resolve()
    media = MEDIA if args.medium == 'all' else (args.medium,)
    default_output = 'analysis' if args.medium == 'all' else f'analysis-{args.medium}'
    out = (args.output or root / default_output).resolve()
    plan_path = local_file(args.plan or root / 'plan.json')
    batch_ids = {medium: getattr(args, f'{medium}_batch') for medium in media}
    fps, canvas, clips = load_plan(plan_path, batch_ids)
    frame_size = inside(canvas, args.frame_size)
    fit_size = inside(canvas, args.fit_size)
    if min(fit_size) < 8:
        raise ValueError('Plan canvas is too narrow for registration at the requested fit size')
    reel_paths = {('native', medium): local_file(getattr(args, f'native_{medium}') or root / 'renders' / f'{batch}.mp4')
                  for medium, batch in batch_ids.items()}
    for variant in VARIANTS:
        for medium in media:
            path = getattr(args, f'{variant}_{medium}')
            if path is not None:
                reel_paths[variant, medium] = local_file(path)
    source_paths = {}
    for medium in media:
        filename = 'sample.png' if medium == 'image' else 'sample.mp4'
        path = getattr(args, f'source_{medium}') or (args.source_root / medium / filename if args.source_root else None)
        if path is not None:
            source_paths[medium] = local_file(path)
    sources = {}
    if 'image' in source_paths:
        with Image.open(source_paths['image']) as image:
            image = ImageOps.contain(ImageOps.exif_transpose(image).convert('RGBA'), frame_size, Image.Resampling.LANCZOS)
            matte = Image.new('RGB', frame_size, 'black')
            matte.paste(image, tuple((side - content) // 2 for side, content in zip(frame_size, image.size)), image)
            sources['image'] = fit_rgb(np.asarray(matte), fit_size)
    image_preview = np.asarray(matte) if 'image' in source_paths else None
    video_preview = None
    if 'video' in source_paths:
        max_frame = max(clip.offsets(fps)[-1] for clip in clips['video']) + 2
        with decoder(ffmpeg, source_paths['video'], fps, frame_size, list(range(max_frame + 1)), contain=True) as read:
            video_preview = read(max_frame + 1, allow_short=True)
        sources['video'] = [fit_rgb(frame, fit_size) for frame in video_preview]

    # One streaming decoder per supplied reel, bounded in-flight effects. Do not
    # buffer a 108-second reel in memory or seek 36 times from its opening GOP.
    (out / 'sheets').mkdir(parents=True, exist_ok=True)
    paths = {'out': out, 'image_preview': image_preview, 'video_preview': video_preview}
    effects = []
    with ExitStack() as stack:
        readers = {}
        for key, path in reel_paths.items():
            frames = [clip.start + offset for clip in clips[key[1]] for offset in clip.offsets(fps)]
            readers[key] = stack.enter_context(decoder(ffmpeg, path, fps, frame_size, frames))
        pool = stack.enter_context(ProcessPoolExecutor(args.jobs)) if args.jobs > 1 else None
        pending = deque()
        for i, clip in enumerate(clips[media[0]]):
            count = len(clip.offsets(fps))
            actual = {key: reader(count) for key, reader in readers.items()}
            native = {medium: actual.pop(('native', medium)) for medium in media}
            task = (i + 1, clip, native, actual, paths, fps, canvas, fit_size, sources, not args.no_frame_files)
            if pool is None:
                effects.append(process_effect(*task))
            else:
                pending.append(pool.submit(process_effect, *task))
                if len(pending) >= args.jobs:
                    effects.append(pending.popleft().result())
        effects.extend(item.result() for item in pending)
    for i, effect in enumerate(effects):
        effect['reel_start_frames'] = {medium: clips[medium][i].start for medium in media}
    summary = {
        'version': 1, 'plan': str(plan_path), 'media': media, 'fps': fps, 'canvas': canvas,
        'frame_size': frame_size, 'fit_size': fit_size,
        'reels': {f'{kind}_{medium}': str(path) for (kind, medium), path in reel_paths.items()},
        'sources': {key: str(value) for key, value in source_paths.items()},
        'fit_conventions': {
            'geometry': 'Centered forward transform: axis scales, clockwise rotation, then translation right/down as canvas fractions.',
            'effective_alpha': 'RGB gain over black divided by hold gain, bounded to [0,1]; not measured source alpha.',
            'reconstruction': 'RGB RMSE at fit resolution after estimated transform and gain; relative RMSE divides by target RGB RMS.',
            'bounds': 'L,T,R,B as canvas fractions. Non-background bounds include source content and are not masks. A rectangular clip is only an inferred screen-space approximation.',
            'confidence': 'Heuristic from reconstruction and visible signal, not a probability or exact native match. Low-confidence fits are diagnostic only; blur, perspective, warps and effects outside the model can have no meaningful fit.',
        },
        'effect_count': len(effects), 'effects': effects,
    }
    temporary = out / 'summary.json.tmp'
    with temporary.open('w', encoding='utf-8') as file:
        json.dump(summary, file, ensure_ascii=False, allow_nan=False, indent=2)
        file.write('\n')
    temporary.replace(out / 'summary.json')
    print(f'{len(effects)} effects: {out / "summary.json"} and {out / "sheets"}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path, help='directory with plan.json and renders/<batch-id>.mp4')
    parser.add_argument('--plan', type=Path, help='use a different local plan.json')
    parser.add_argument('--medium', choices=('all', *MEDIA), default='all', help='analyze both reels or one medium')
    parser.add_argument('--output', type=Path, help='output directory (default: ROOT/analysis[-MEDIUM])')
    parser.add_argument('--source-root', type=Path, help='directory with image/sample.png and video/sample.mp4')
    for medium in MEDIA:
        parser.add_argument(f'--{medium}-batch', default=f'{medium}-intro-001', help='plan batch ID')
        parser.add_argument(f'--source-{medium}', type=Path, help=f'local staged {medium} (overrides --source-root)')
        for kind in ('native', *VARIANTS):
            parser.add_argument(f'--{kind}-{medium}', type=Path,
                                help=f'local {kind} {medium} reel with the same timeline as its plan batch')
    parser.add_argument('--ffmpeg', default='ffmpeg', help='local FFmpeg executable')
    parser.add_argument('--jobs', type=int, default=2, help='concurrent effect workers: 1–4 (default: 2)')
    parser.add_argument('--frame-size', type=int, default=320, help='sample image long edge in pixels (default: 320)')
    parser.add_argument('--fit-size', type=int, default=112, help='registration long edge in pixels (default: 112)')
    parser.add_argument('--no-frame-files', action='store_true', help='write sheets and fits only, no individual native JPGs')
    try:
        run(parser.parse_args())
    except (ValueError, OSError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        parser.exit(1, f'{parser.prog}: {exc}\n')


if __name__ == '__main__':
    main()
