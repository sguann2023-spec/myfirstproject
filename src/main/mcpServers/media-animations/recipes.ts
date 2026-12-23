import reviewJson from './entrance-reference-review.json'
import tracksJson from './entrance-reference-tracks.json'
import type { MediaAnimation, MediaCategory, Motion, ReferenceKeyframe } from './model'
import type { SpecialEntranceName } from './special-entrance'

type Recipe = Pick<MediaAnimation, 'category' | 'name' | 'name_en' | 'motion' | 'duration_ms' | 'behavior' | 'reference_calibration'>
const recipe = (
  category: MediaCategory,
  name: string,
  name_en: string,
  motion: Motion,
  duration_ms = 650,
  behavior: Recipe['behavior'] = 'once'
): Recipe => ({ category, name, name_en, motion, duration_ms, behavior })

// Name-based estimates until matching reference clips have been reviewed.
const slides = [
  { zh: '向上滑动', en: 'Slide up', x: 0, y: -1 },
  { zh: '向下滑动', en: 'Slide down', x: 0, y: 1 },
  { zh: '向左滑动', en: 'Slide left', x: -1, y: 0 },
  { zh: '向右滑动', en: 'Slide right', x: 1, y: 0 }
]

const baseRecipes: Recipe[] = [
  ...slides.flatMap(({ zh, en, x, y }) => [
    recipe('in', zh, en, { kind: 'slide', x: -x, y: -y }),
    recipe('out', zh, en, { kind: 'slide', x, y })
  ]),
  // VectCut cloud reference at 30 fps: both media types shrink linearly for 30 frames;
  // the opacity ramp reaches full strength after the first 6 frames of the 1 second test.
  {
    ...recipe('in', '缩小', 'Zoom down', { kind: 'scale', from: 1.5, to: 1, easing: 'linear', fade: true, fadeFraction: 0.2 }, 1_000),
    reference_calibration: { source: 'vectcut_cloud', media: ['image', 'video'], duration_ms: 1_000, fps: 30 }
  },
  recipe('in', '渐显', 'Fade in', { kind: 'fade' }, 500),
  recipe('in', '放大', 'Zoom in', { kind: 'scale', from: 0.1, to: 1, fade: true }),
  recipe('in', '旋转', 'Spin in', { kind: 'spin', angle: -180, from: 0.25, to: 1, fade: true }),
  recipe('in', '轻微放大', 'Gentle zoom in', { kind: 'scale', from: 0.88, to: 1, fade: true }),
  recipe('in', '动感放大', 'Dynamic zoom in', { kind: 'bounce', from: 0.15, to: 1, fade: true, cycles: 2 }, 820),
  recipe('in', '动感缩小', 'Dynamic zoom down', { kind: 'bounce', from: 1.7, to: 1, fade: true, cycles: 2 }, 820),
  recipe('in', '镜像翻转', 'Mirror flip in', { kind: 'flip', axis: 'y', angle: 180, fade: true }),
  recipe('in', '折叠开幕', 'Folding reveal', { kind: 'flip', axis: 'x', angle: -90, fade: true }),
  recipe('in', '斜切', 'Diagonal reveal', { kind: 'wipe', angle: 45 }),
  recipe('in', '圆形开幕', 'Iris open', { kind: 'wipe', angle: 0 }),
  recipe('in', '轻微抖动', 'Gentle shake in', { kind: 'shake', x: 0.055, y: 0.025, fade: true, cycles: 3 }),
  recipe('in', '上下抖动', 'Vertical shake in', { kind: 'shake', y: 0.16, fade: true, cycles: 3 }),
  recipe('in', '左右抖动', 'Horizontal shake in', { kind: 'shake', x: 0.17, fade: true, cycles: 3 }),
  recipe('in', '模糊聚焦', 'Pull into focus', { kind: 'blur', from: 32, to: 0, fade: true }),
  recipe('in', '横向模糊', 'Horizontal blur in', { kind: 'blur', from: 24, to: 0, x: -0.23, fade: true }),
  recipe('out', '渐隐', 'Fade out', { kind: 'fade' }, 500),
  recipe('out', '缩小', 'Zoom away', { kind: 'scale', from: 1, to: 0.06, fade: true }),
  recipe('out', '放大', 'Zoom through', { kind: 'scale', from: 1, to: 1.8, fade: true }),
  recipe('out', '轻微放大', 'Gentle zoom out', { kind: 'scale', from: 1, to: 1.18, fade: true }),
  recipe('out', '旋转', 'Spin out', { kind: 'spin', angle: 180, from: 1, to: 0.25, fade: true }),
  recipe('out', '向上转出', 'Roll up and out', { kind: 'spin', angle: -75, y: -1, from: 1, to: 0.7, fade: true }, 780),
  recipe('out', '向上转出_II', 'Roll up and out II', { kind: 'spin', angle: 136, y: -1, from: 1, to: 0.45, fade: true }, 830),
  recipe('out', '镜像翻转', 'Mirror flip out', { kind: 'flip', axis: 'y', angle: -180, fade: true }),
  recipe('out', '折叠闭幕', 'Folding close', { kind: 'flip', axis: 'x', angle: 90, fade: true }),
  recipe('out', '斜切', 'Diagonal close', { kind: 'wipe', angle: 45 }),
  recipe('out', '圆形闭幕', 'Iris close', { kind: 'wipe', angle: 0 }),
  recipe('out', '模糊聚焦', 'Drift out of focus', { kind: 'blur', from: 0, to: 32, fade: true }),
  recipe('out', '横向模糊', 'Horizontal blur out', { kind: 'blur', from: 0, to: 24, x: 0.23, fade: true }),
  recipe('combo', '三分割', 'Three-way split', { kind: 'split', axis: 'x', parts: 3, y: 0.26, cycles: 1 }, 1250),
  recipe('combo', '三分割_II', 'Three-way split II', { kind: 'split', axis: 'y', parts: 3, x: 0.35, cycles: 2 }, 1400),
  recipe('combo', '上下分割', 'Vertical split', { kind: 'split', axis: 'y', parts: 2, x: 0.32, cycles: 1 }, 1200),
  recipe('combo', '左右分割', 'Horizontal split', { kind: 'split', axis: 'x', parts: 2, y: 0.32, cycles: 1 }, 1200),
  recipe('combo', '叠叠乐', 'Stacking copies', { kind: 'echo', parts: 3, x: 0.19, y: 0.11, angle: 9, cycles: 1 }, 1550),
  recipe('combo', '分身', 'Double exposure', { kind: 'echo', parts: 2, x: 0.22, angle: -6, cycles: 1 }, 1250, 'repeat'),
  recipe('combo', '分身_II', 'Triple exposure', { kind: 'echo', parts: 3, x: 0.28, y: 0.08, angle: 12, cycles: 1 }, 1500, 'repeat'),
  recipe('combo', '向左下降', 'Descend to the left', { kind: 'pan', x: -0.3, y: 0.24, from: 1.35, to: 1 }, 1300),
  recipe('combo', '向右下降', 'Descend to the right', { kind: 'pan', x: 0.3, y: 0.24, from: 1.35, to: 1 }, 1300),
  recipe('combo', '左拉镜', 'Pull camera left', { kind: 'pan', x: -0.25, from: 1.48, to: 1 }, 1450),
  recipe('combo', '右拉镜', 'Pull camera right', { kind: 'pan', x: 0.25, from: 1.48, to: 1 }, 1450),
  recipe('combo', '回弹伸缩', 'Elastic zoom', { kind: 'pulse', from: 0.8, to: 1.2, cycles: 2 }, 1350, 'repeat'),
  recipe('combo', '缩放', 'Zoom pulse', { kind: 'pulse', from: 0.86, to: 1.16, cycles: 1 }, 1400, 'repeat'),
  recipe('combo', '缩放_II', 'Zoom pulse II', { kind: 'pulse', from: 0.76, to: 1.28, cycles: 2 }, 1660, 'repeat'),
  recipe('combo', '翻转', 'Horizontal turnover', { kind: 'flip', axis: 'y', angle: 360 }, 1250),
  recipe('combo', '翻转_II', 'Vertical turnover', { kind: 'flip', axis: 'x', angle: -360 }, 1300),
  recipe('combo', '转圈圈', 'Full turn', { kind: 'spin', angle: 360, from: 1, to: 1, cycles: 1 }, 1800, 'repeat'),
  recipe('combo', '荡秋千', 'Swing', { kind: 'swing', angle: 17, cycles: 1 }, 1600, 'repeat'),
  recipe('combo', '荡秋千_II', 'Swing II', { kind: 'swing', x: 0.09, angle: 28, cycles: 1 }, 1800, 'repeat')
]

const names: Record<string, string> = {
  抖动下降: 'Shake down', 轻微抖动_II: 'Gentle shake II', 轻微抖动_III: 'Gentle shake III',
  钟摆: 'Pendulum', 雨刷: 'Wiper', 雨刷_II: 'Wiper II', 向上转入: 'Rotate in upward', 向上转入_II: 'Rotate in upward II',
  向左转入: 'Rotate in left', 向右转入: 'Rotate in right', 向下甩入: 'Whip in downward', 向右甩入: 'Whip in right',
  向左上甩入: 'Whip in upper left', 向右上甩入: 'Whip in upper right', 向左下甩入: 'Whip in lower left', 向右下甩入: 'Whip in lower right'
}
const entranceTracks: Record<string, { image: ReferenceKeyframe[]; video: ReferenceKeyframe[] }> = tracksJson
const measuredRecipes = Object.entries(entranceTracks).map(([name, keyframesByMedia]) => {
  const previous = baseRecipes.find(item => item.category === 'in' && item.name === name)
  return recipe('in', name, previous?.name_en ?? names[name] ?? name, { kind: 'reference', keyframes: keyframesByMedia.image, keyframesByMedia }, 1_000)
})
const specialNames = {
  Kira游动: 'Kira particle drift', 旋转开幕: 'Spinning curtain', 折叠开幕: 'Folding curtain',
  漩涡旋转: 'Swirl', 跳转开幕: 'Jump cut reveal', 斜切: 'Diagonal reveal'
} satisfies Record<SpecialEntranceName, string>
const specialRecipes = (Object.keys(specialNames) as SpecialEntranceName[]).map(effect =>
  recipe('in', effect, specialNames[effect], { kind: 'special-entrance', effect }, 1_000)
)
const referenceReview: Record<string, NonNullable<NonNullable<MediaAnimation['reference_calibration']>['rgb_mae_255']>> = reviewJson
export const motionRecipes: Recipe[] = [
  ...baseRecipes.filter(item => item.category !== 'in' || (!(item.name in entranceTracks) && !(item.name in specialNames))),
  ...measuredRecipes,
  ...specialRecipes
].map(item => {
  const score = item.category === 'in' ? referenceReview[item.name] : undefined
  if (!score) return item
  return { ...item, reference_calibration: {
    source: 'vectcut_cloud', media: ['image', 'video'], duration_ms: 1_000, fps: 30, rgb_mae_255: score,
    sample_match: Math.max(score.image.after, score.video.after) <= 10 ? 'close' : 'partial'
  } }
})
