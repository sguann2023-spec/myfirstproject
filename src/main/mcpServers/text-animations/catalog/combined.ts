import type { BasicMotion, MotionPreset, MotionTracks, Track } from './basic'

export type TypingMotion = {
  kind: 'typing'
  order?: 'reverse'
  center?: boolean
  cursor?: 'thin' | 'block'
  rhythm?: Track
  exposure?: 'soft' | 'preview' | 'scramble'
}

export type PaletteMotion = {
  kind: 'palette'
  mode: 'karaoke' | 'typing' | 'mapping' | 'bands' | 'switch'
  colors?: readonly [string, string, ...string[]]
  drift?: number
}

export type FocusMotion = {
  kind: 'focus'
  tracks: MotionTracks
  horizontal: Track
  vertical: Track
  displacement?: Track
}

export type ShapeMotion = {
  kind: 'shape'
  shape: 'curtain' | 'circle' | 'left' | 'right' | 'horizon'
  softness?: number
}

export type BendMotion = {
  kind: 'bend'
  amplitude: number
  frequency: number
  skew?: number
}

export type CombinedMotion = BasicMotion | TypingMotion | PaletteMotion | FocusMotion | ShapeMotion | BendMotion

// The isolated 30 fps entrance and exit have the same trajectory in opposite temporal order.
const upperLeftBounce = {
  x: [-.36, -.314, -.266, -.181, -.088, -.022, -.058, -.132, -.072, -.011, -.009, -.013, -.011, -.003, 0, 0, 0, .003, 0, .002, .002, 0],
  y: [-.61, -.578, -.573, -.534, -.379, -.118, .155, .188, .157, .061, -.043, -.103, -.117, -.031, .032, .048, .032, .007, -.010, -.009, -.003, 0],
  rotation: [-82, -74.7, -67.1, -53.8, -34.6, -10.2, 13.2, 5.5, 13.7, 5.5, -3.4, -8.6, -9.7, -2.7, 2.5, 3.8, 2.6, .4, -.9, -.9, -.5, 0],
  blur: [.12, .055, .04, .025, .013, 0, 0, 0],
  opacity: [0, .463, .937, .992, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
} as const satisfies MotionTracks

export const COMBINED_TEXT_ANIMATIONS = [
  // Rebounds and scale sequences
  {
    id: 'in-ref16', category: 'in', name_zh: '左上弹入', name_en: 'Upper-left bounce in',
    effect_id: '1646760', unit: 'block', duration_ms: 700,
    motion: { kind: 'tracks', tracks: upperLeftBounce }
  },
  {
    id: 'out-ref138', category: 'out', name_zh: '左上弹出', name_en: 'Upper-left bounce out',
    effect_id: '1646758', unit: 'block', duration_ms: 700,
    motion: { kind: 'tracks', tracks: upperLeftBounce, reverse: true }
  },
  {
    id: 'in-ref17', category: 'in', name_zh: '左移弹动', name_en: 'Bounce left in',
    effect_id: '35176342', unit: 'char', duration_ms: 520,
    motion: {
      kind: 'glyphs',
      stagger: .16,
      order: 'reverse',
      tracks: { x: [1.4, .56, -.17, .095, 0], scale: [.12, .7, 1.15, .95, 1], opacity: [0, .68, 1, 1, 1] }
    }
  },
  {
    id: 'in-pop', category: 'in', name_zh: '弹入', name_en: 'Pop in',
    effect_id: '1644313', unit: 'block', duration_ms: 580,
    motion: { kind: 'tracks', tracks: { scale: [.04, .30, .79, 1.20, .96, 1.035, 1], opacity: [0, .8, 1, 1, 1, 1, 1] } }
  },
  {
    id: 'in-elastic', category: 'in', name_zh: '弹性伸缩', name_en: 'Elastic stretch in',
    effect_id: '1644311', unit: 'char', duration_ms: 660,
    motion: {
      kind: 'glyphs',
      stagger: .18,
      tracks: { x: [.65, .34, -.14, .035, 0], scaleX: [1.20, 1.12, .86, 1.05, 1], scaleY: [.20, .57, 1.22, .95, 1], opacity: [0, .63, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref21', category: 'in', name_zh: '弹簧', name_en: 'Spring in',
    effect_id: '1644312', unit: 'block', duration_ms: 570,
    motion: {
      kind: 'tracks',
      tracks: { scale: [.40, .92, 1.30, .88, 1.10, .97, 1], scaleY: [.8, 1.1, 1, .94, 1.04, 1, 1], opacity: [0, .88, 1, 1, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref51', category: 'in', name_zh: '二段缩放', name_en: 'Two-step zoom in',
    effect_id: '14394713', unit: 'block', duration_ms: 600,
    motion: {
      kind: 'tracks',
      tracks: { scale: [.24, .49, .54, .69, .76, 1.03, 1], spacing: [.38, .28, .18, .10, .03, 0, 0], opacity: [0, 1, 1, 1, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref57', category: 'in', name_zh: '向上弹入', name_en: 'Bounce up in',
    effect_id: '3704299', unit: 'block', duration_ms: 640,
    motion: {
      kind: 'tracks',
      tracks: { y: [.62, .34, .02, -.105, .033, -.026, 0], blur: [.21, .12, .02, 0, 0, 0, 0], opacity: [0, .56, 1, 1, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref67', category: 'in', name_zh: '弹入跳动', name_en: 'Pop and hop in',
    effect_id: '8058189', unit: 'char', duration_ms: 680,
    motion: {
      kind: 'glyphs',
      stagger: .14,
      tracks: { y: [.36, -.58, .12, -.14, 0], scale: [.14, 1.30, .87, 1.08, 1], rotation: [-12, 10, -4, 2, 0], opacity: [0, .9, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref74', category: 'in', name_zh: '放大震动', name_en: 'Zoom shake in',
    effect_id: '20801300', unit: 'block', duration_ms: 690,
    motion: {
      kind: 'focus',
      tracks: {
        scale: [.30, 1.27, .68, 1.17, .91, 1.05, 1],
        x: [0, -.13, .102, -.065, .041, -.021, 0],
        y: [.09, 0, .022, 0, .008, 0, 0],
        rotation: [11, -8, 3, -7, 6, -2, 0],
        opacity: [0, .85, .75, 1, .94, 1, 1]
      },
      horizontal: [.82, .14, .69, .12, .21, .025, 0],
      vertical: [.21, .04, .05, .035, .015, 0, 0]
    }
  },
  {
    id: 'in-ref95', category: 'in', name_zh: '缩放 III', name_en: 'Scale III',
    effect_id: '10743073', unit: 'block', duration_ms: 610,
    motion: {
      kind: 'tracks',
      tracks: {
        scale: [.80, 1.13, .96, 1.05, .99, 1],
        scaleX: [.84, 1.04, .96, 1.015, 1, 1],
        rotation: [-12, 5, -2, 1, 0, 0],
        opacity: [0, 1, 1, 1, 1, 1]
      }
    }
  },
  {
    id: 'in-ref100', category: 'in', name_zh: '跃进', name_en: 'Leap in',
    effect_id: '11996999', unit: 'char', duration_ms: 620,
    motion: {
      kind: 'glyphs',
      stagger: .23,
      tracks: { y: [.81, .39, -.18, .068, 0], x: [.28, .17, -.05, .022, 0], rotation: [14, 5, -5, 2, 0], opacity: [0, .51, 1, 1, 1] }
    }
  },
  {
    id: 'out-ref139', category: 'out', name_zh: '左移弹动', name_en: 'Bounce left out',
    effect_id: '35176386', unit: 'char', duration_ms: 550,
    motion: {
      kind: 'glyphs',
      stagger: .17,
      order: 'reverse',
      tracks: { x: [0, .075, -.30, -.93, -1.9], scale: [1, 1.1, .72, .34, .02], opacity: [1, 1, .9, .65, 0] }
    }
  },
  {
    id: 'out-ref140', category: 'out', name_zh: '弹弓', name_en: 'Slingshot out',
    effect_id: '1644618', unit: 'char', duration_ms: 610,
    motion: {
      kind: 'glyphs',
      stagger: .22,
      tracks: { x: [0, -.42, .36, 1.14, 1.8], rotation: [0, 18, -34, -49, -80], scale: [1, 1.19, .72, .32, .04], opacity: [1, 1, .9, .61, 0] }
    }
  },
  {
    id: 'out-ref141', category: 'out', name_zh: '弹性伸缩', name_en: 'Elastic stretch out',
    effect_id: '1644646', unit: 'char', duration_ms: 630,
    motion: {
      kind: 'glyphs',
      stagger: .18,
      order: 'reverse',
      tracks: { x: [0, .11, -.05, -.28, -.55], scaleX: [1, .90, 1.13, .85, .30], scaleY: [1, 1.19, .58, .21, .02], opacity: [1, 1, 1, .68, 0] }
    }
  },
  {
    id: 'out-ref142', category: 'out', name_zh: '弹簧', name_en: 'Spring out',
    effect_id: '1644647', unit: 'block', duration_ms: 625,
    motion: {
      kind: 'tracks',
      tracks: { scale: [1, 1.04, .87, 1.21, .78, .24, .04], scaleY: [1, 1.008, 1.07, .86, 1.15, .9, .7], opacity: [1, 1, 1, 1, .83, .63, 0] }
    }
  },
  {
    id: 'out-ref166', category: 'out', name_zh: '二段缩放', name_en: 'Two-step zoom out',
    effect_id: '14394793', unit: 'block', duration_ms: 550,
    motion: {
      kind: 'tracks',
      tracks: { scale: [1, .86, .76, .72, .46, .16, .07], spacing: [0, .035, .10, .15, .24, .31, .33], opacity: [1, 1, 1, .98, .84, .47, 0] }
    }
  },
  {
    id: 'out-ref171', category: 'out', name_zh: '向下弹出', name_en: 'Bounce down out',
    effect_id: '3859743', unit: 'block', duration_ms: 600,
    motion: {
      kind: 'focus',
      tracks: { y: [0, .035, -.065, .035, .205, .52, .84], opacity: [1, 1, 1, .98, .74, .34, 0] },
      horizontal: [0, 0, 0, 0, .05, .07, .09],
      vertical: [0, .02, 0, .08, .44, .83, .9]
    }
  },
  {
    id: 'out-ref178', category: 'out', name_zh: '弹出跳动', name_en: 'Hop and pop out',
    effect_id: '8058215', unit: 'char', duration_ms: 590,
    motion: {
      kind: 'glyphs',
      stagger: .14,
      order: 'reverse',
      tracks: { y: [0, -.25, .12, -.61, -.85], scale: [1, .90, 1.26, .65, .05], rotation: [0, 3, -8, 12, 26], opacity: [1, 1, 1, .67, 0] }
    }
  },
  {
    id: 'out-ref185', category: 'out', name_zh: '收缩震动', name_en: 'Shrink shake out',
    effect_id: '20877442', unit: 'block', duration_ms: 690,
    motion: {
      kind: 'focus',
      tracks: {
        scale: [1, 1.09, .84, 1.12, .68, .39, .06],
        x: [0, -.07, .10, -.085, .097, -.045, 0],
        y: [0, 0, -.02, .01, .04, .08, .16],
        rotation: [0, -7, 6, -7, 5, -8, -12],
        opacity: [1, 1, .95, .83, .65, .4, 0]
      },
      horizontal: [0, .18, .07, .16, .38, .25, .73],
      vertical: [0, .035, .025, .09, .08, .17, .22]
    }
  },
  {
    id: 'in-slingshot', category: 'in', name_zh: '弹弓', name_en: 'Slingshot in',
    effect_id: '1644305', unit: 'char', duration_ms: 610,
    motion: {
      kind: 'glyphs',
      stagger: .26,
      tracks: { x: [-1.5, -.68, .43, -.122, 0], rotation: [-74, -20, 20, -6, 0], scale: [.03, .67, 1.18, .96, 1], opacity: [0, 1, 1, 1, 1] }
    }
  },
  {
    id: 'in-elastic-ii', category: 'in', name_zh: '弹性伸缩 II', name_en: 'Elastic stretch II in',
    effect_id: '32279178', unit: 'char', duration_ms: 735,
    motion: {
      kind: 'glyphs',
      stagger: .18,
      tracks: {
        x: [.82, .42, .08, -.10, 0],
        scaleX: [.32, .54, 1.28, .83, 1],
        scaleY: [.18, .81, 1.25, .90, 1],
        yaw: [-73, -36, 14, -6, 0],
        opacity: [0, .7, 1, 1, 1]
      },
      alternate: { x: [1.05, .51, -.13, .10, 0], yaw: [69, 43, -20, 9, 0] }
    }
  },
  {
    id: 'out-pop', category: 'out', name_zh: '弹出', name_en: 'Pop out',
    effect_id: '1644648', unit: 'block', duration_ms: 575,
    motion: { kind: 'tracks', tracks: { scale: [1, .98, 1.03, .96, 1.14, .28, .05], opacity: [1, 1, 1, 1, 1, .83, 0] } }
  },
  {
    id: 'out-elastic-ii', category: 'out', name_zh: '弹性伸缩 II', name_en: 'Elastic stretch II out',
    effect_id: '32281815', unit: 'char', duration_ms: 700,
    motion: {
      kind: 'glyphs',
      stagger: .18,
      order: 'reverse',
      tracks: {
        x: [0, .12, -.21, .45, .68],
        scaleX: [1, .83, 1.22, .49, .17],
        scaleY: [1, .76, 1.30, .83, .28],
        yaw: [0, -5, 23, -65, -80],
        opacity: [1, 1, .96, .8, 0]
      },
      alternate: { x: [0, .28, .13, .42, 1.03], yaw: [0, 13, -31, 64, 83] }
    }
  },

  // Flips and compound trajectories
  {
    id: 'in-flip-up', category: 'in', name_zh: '向上翻转', name_en: 'Flip up in',
    effect_id: '8945307', unit: 'block', duration_ms: 590,
    motion: { kind: 'tracks', tracks: { pitch: [-94, -61, -34, 14, -5, 0], y: [.115, .027, -.03, .022, -.006, 0], opacity: [0, .65, 1, 1, 1, 1] } }
  },
  {
    id: 'in-ref29', category: 'in', name_zh: '旋入', name_en: 'Spin in',
    effect_id: '1644265', unit: 'block', duration_ms: 610,
    motion: {
      kind: 'tracks',
      tracks: { rotation: [-363, -265, -174, -85, -13, 0], scale: [.045, .29, .52, .77, .98, 1], opacity: [0, .94, 1, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref33', category: 'in', name_zh: '水平翻转', name_en: 'Horizontal flip in',
    effect_id: '1644340', unit: 'char', duration_ms: 620,
    motion: { kind: 'glyphs', stagger: .012, tracks: {yaw: [-98, -59, 63, -24, 0], scaleX: [.61, .88, .91, 1.03, 1], opacity: [0, .94, 1, 1, 1]} }
  },
  {
    id: 'in-ref40', category: 'in', name_zh: '甩出', name_en: 'Whip down in',
    effect_id: '15261071', unit: 'block', duration_ms: 555,
    motion: {
      kind: 'focus',
      tracks: { y: [-.72, -.29, .07, -.022, 0], x: [-.24, -.13, .025, -.009, 0], rotation: [-44, -27, 11, -4, 0], opacity: [0, .84, 1, 1, 1] },
      horizontal: [.50, .31, .02, 0, 0],
      vertical: [.65, .30, .02, 0, 0]
    }
  },
  {
    id: 'in-ref41', category: 'in', name_zh: '站起', name_en: 'Stand up',
    effect_id: '20324364', unit: 'char', duration_ms: 590,
    motion: {
      kind: 'glyphs',
      stagger: .09,
      tracks: { pitch: [-93, -63, -26, 6, 0], rotation: [-32, -17, 10, -3, 0], y: [.70, .35, .04, -.04, 0], opacity: [0, .61, 1, 1, 1] },
      alternate: { rotation: [33, 20, -11, 3, 0] }
    }
  },
  {
    id: 'in-ref71', category: 'in', name_zh: '抖动甩入', name_en: 'Jitter whip in',
    effect_id: '29825712', unit: 'block', duration_ms: 610,
    motion: {
      kind: 'focus',
      tracks: { y: [-.53, -.30, -.07, .025, 0], x: [.18, -.10, .061, -.024, 0], rotation: [6, 13, -5, 2, 0], opacity: [0, .71, 1, 1, 1] },
      horizontal: [.27, .17, .04, 0, 0],
      vertical: [.23, .15, .025, 0, 0],
      displacement: [.57, .47, .14, .02, 0]
    }
  },
  {
    id: 'in-ref76', category: 'in', name_zh: '旋转缩放', name_en: 'Spin and scale in',
    effect_id: '15140845', unit: 'char', duration_ms: 610,
    motion: {
      kind: 'glyphs',
      stagger: .035,
      tracks: { rotation: [-110, -52, -18, -9, 0], scale: [.04, .34, .74, 1.13, 1], x: [0, .11, .20, -.055, 0], opacity: [0, .93, 1, 1, 1] },
      alternate: { rotation: [-146, -60, -22, 9, 0] }
    }
  },
  {
    id: 'in-ref77', category: 'in', name_zh: '旋转飞入', name_en: 'Tumble in',
    effect_id: '1644274', unit: 'char', duration_ms: 640,
    motion: {
      kind: 'glyphs',
      stagger: .17,
      tracks: {
        rotation: [-142, -81, -33, 12, 0],
        pitch: [-82, -51, 14, -3, 0],
        x: [-.64, -.33, .08, -.03, 0],
        y: [-2.4, -1.4, -.30, .11, 0],
        opacity: [0, .76, 1, 1, 1]
      }
    }
  },
  {
    id: 'in-ref86', category: 'in', name_zh: '滚入', name_en: 'Roll in',
    effect_id: '1644320', unit: 'block', duration_ms: 690,
    motion: {
      kind: 'layers',
      tracks: {
        pitch: [-142, -88, -44, 15, -5, 0],
        y: [.14, .09, .042, -.027, .006, 0],
        blur: [.15, .15, .09, .035, 0, 0],
        opacity: [0, .65, .89, 1, 1, 1]
      },
      copies: [{tracks: {y: [-.13, -.12, -.06, 0, 0], pitch: [44, 56, -38, 7, 0], opacity: [0, .30, .17, 0, 0], blur: [.21, .17, .12, 0, 0]}}]
    }
  },
  {
    id: 'out-ref149', category: 'out', name_zh: '日落', name_en: 'Sunset',
    effect_id: '1644607', unit: 'block', duration_ms: 540,
    motion: { kind: 'shape', shape: 'horizon' }
  },
  {
    id: 'out-ref152', category: 'out', name_zh: '水平翻转', name_en: 'Horizontal flip out',
    effect_id: '1644667', unit: 'char', duration_ms: 595,
    motion: { kind: 'glyphs', stagger: .012, tracks: {yaw: [0, 15, -34, 68, 93], scaleX: [1, 1.05, .92, .63, .2], opacity: [1, 1, 1, .95, 0]} }
  },
  {
    id: 'out-ref161', category: 'out', name_zh: '躺下', name_en: 'Lie down',
    effect_id: '20324365', unit: 'char', duration_ms: 630,
    motion: {
      kind: 'glyphs',
      stagger: .11,
      tracks: { pitch: [0, -12, -37, -70, -94], rotation: [0, -10, -26, -27, -37], y: [0, .055, .22, .42, .58], opacity: [1, 1, .92, .65, 0] },
      alternate: { rotation: [0, 9, 18, 28, 32] }
    }
  },
  {
    id: 'out-flip-down', category: 'out', name_zh: '向下翻转', name_en: 'Flip down out',
    effect_id: '9282213', unit: 'block', duration_ms: 560,
    motion: { kind: 'tracks', tracks: { pitch: [0, -5, 9, 36, 74, 98], y: [0, -.012, .02, -.016, -.19, -.31], opacity: [1, 1, 1, .96, .65, 0] } }
  },
  {
    id: 'out-ref187', category: 'out', name_zh: '旋转缩放', name_en: 'Spin and scale out',
    effect_id: '15140857', unit: 'char', duration_ms: 615,
    motion: {
      kind: 'glyphs',
      stagger: .035,
      tracks: { rotation: [0, 10, 23, 69, 121], scale: [1, 1.13, .73, .32, .04], x: [0, -.055, .20, .11, 0], opacity: [1, 1, 1, .85, 0] },
      alternate: { rotation: [0, -9, 22, 62, 150] }
    }
  },
  {
    id: 'out-ref191', category: 'out', name_zh: '滚出', name_en: 'Roll out',
    effect_id: '1644656', unit: 'block', duration_ms: 640,
    motion: {
      kind: 'layers',
      tracks: { pitch: [0, -8, 29, 90, 147], y: [0, .013, .055, .142, .18], blur: [0, 0, .035, .14, .19], opacity: [1, 1, .82, .54, 0] },
      copies: [{tracks: {y: [0, -.06, -.22, -.28, -.30], pitch: [0, -85, -41, 54, 70], opacity: [0, .08, .43, .38, 0], blur: [0, .17, .07, .15, .25]}}]
    }
  },
  {
    id: 'loop-ref225', category: 'loop', name_zh: '翻转', name_en: 'Horizontal flip loop',
    effect_id: '1644511', unit: 'block', duration_ms: 630,
    motion: { kind: 'tracks', tracks: { yaw: [0, 46, 90, 132, 180, 226, 270, 318, 360] } }
  },
  {
    id: 'out-spin-fly', category: 'out', name_zh: '旋转飞出', name_en: 'Tumble out',
    effect_id: '1644639', unit: 'char', duration_ms: 610,
    motion: {
      kind: 'glyphs',
      stagger: .155,
      tracks: {
        rotation: [0, -12, 39, 87, 154],
        pitch: [0, 16, 44, 59, 108],
        x: [0, .01, .13, .43, .72],
        y: [0, -.26, -.94, -1.93, -3.2],
        opacity: [1, 1, .96, .72, 0]
      }
    }
  },
  {
    id: 'out-whip', category: 'out', name_zh: '甩回', name_en: 'Whip back',
    effect_id: '15261069', unit: 'block', duration_ms: 620,
    motion: {
      kind: 'focus',
      tracks: { y: [0, -.046, -.15, -.31, -.71], x: [0, .035, .10, .19, .42], rotation: [0, -9, -20, -37, -52], opacity: [1, 1, .71, .55, 0] },
      horizontal: [0, .04, .11, .24, .52],
      vertical: [0, .05, .19, .60, .87]
    }
  },

  // Soft-edged masks and shape reveals
  {
    id: 'in-ref18', category: 'in', name_zh: '开幕', name_en: 'Curtain open',
    effect_id: '1644279', unit: 'block', duration_ms: 540,
    motion: { kind: 'shape', shape: 'curtain', softness: 13 }
  },
  {
    id: 'in-ref26', category: 'in', name_zh: '收拢', name_en: 'Gather spacing',
    effect_id: '1644261', unit: 'block', duration_ms: 610,
    motion: {
      kind: 'tracks',
      tracks: { spacing: [.48, .28, .15, .09, .035, 0], scale: [.89, 1.035, 1.018, 1.008, 1, 1], opacity: [0, 1, 1, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref39', category: 'in', name_zh: '生长', name_en: 'Grow in',
    effect_id: '1644307', unit: 'block', duration_ms: 620,
    motion: {
      kind: 'tracks',
      tracks: { scale: [.16, .46, .68, .84, .94, 1], spacing: [.52, .36, .23, .12, .06, 0], opacity: [0, .96, 1, 1, 1, 1] }
    }
  },
  {
    id: 'out-ref137', category: 'out', name_zh: '展开', name_en: 'Spread spacing out',
    effect_id: '1644599', unit: 'block', duration_ms: 620,
    motion: {
      kind: 'tracks',
      tracks: { spacing: [0, .04, .095, .16, .31, .66], scale: [1, 1.005, 1.02, 1.025, 1.045, .97], opacity: [1, 1, 1, .97, .9, 0] }
    }
  },
  {
    id: 'out-ref148', category: 'out', name_zh: '旋出', name_en: 'Spin away',
    effect_id: '1644604', unit: 'block', duration_ms: 615,
    motion: {
      kind: 'tracks',
      tracks: { rotation: [0, 32, 83, 163, 255, 355], scale: [1, .88, .65, .37, .19, .025], opacity: [1, 1, 1, .93, .7, 0] }
    }
  },
  {
    id: 'out-ref158', category: 'out', name_zh: '生长', name_en: 'Grow out',
    effect_id: '1644642', unit: 'block', duration_ms: 570,
    motion: {
      kind: 'tracks',
      tracks: { scale: [1, .94, .83, .67, .42, .16], spacing: [0, .045, .12, .23, .41, .54], opacity: [1, 1, 1, .96, .7, 0] }
    }
  },
  {
    id: 'out-ref164', category: 'out', name_zh: '闭幕', name_en: 'Curtain close',
    effect_id: '1644616', unit: 'block', duration_ms: 555,
    motion: { kind: 'shape', shape: 'curtain', softness: 14 }
  },
  {
    id: 'loop-ref235', category: 'loop', name_zh: '雨刷', name_en: 'Wiper swing',
    effect_id: '1644521', unit: 'block', duration_ms: 690,
    motion: {
      kind: 'tracks',
      tracks: { rotation: [0, 15, 21, 11, -9, -21, -12, 0], x: [0, .038, .049, .018, -.02, -.05, -.037, 0], origin: 'top' }
    }
  },
  {
    id: 'in-circle-scan', category: 'in', name_zh: '圆形扫描', name_en: 'Circle scan in',
    effect_id: '1644280', unit: 'block', duration_ms: 570,
    motion: { kind: 'shape', shape: 'circle', softness: 3 }
  },
  {
    id: 'in-sunrise', category: 'in', name_zh: '日出', name_en: 'Sunrise',
    effect_id: '1644269', unit: 'block', duration_ms: 620,
    motion: { kind: 'shape', shape: 'horizon' }
  },
  {
    id: 'in-feather-right', category: 'in', name_zh: '羽化向右擦开', name_en: 'Feathered wipe right in',
    effect_id: '1644314', unit: 'block', duration_ms: 560,
    motion: { kind: 'shape', shape: 'right', softness: 28 }
  },
  {
    id: 'in-feather-left', category: 'in', name_zh: '羽化向左擦开', name_en: 'Feathered wipe left in',
    effect_id: '1644315', unit: 'block', duration_ms: 575,
    motion: { kind: 'shape', shape: 'left', softness: 28 }
  },
  {
    id: 'in-grow-ii', category: 'in', name_zh: '生长 II', name_en: 'Grow II in',
    effect_id: '10659499', unit: 'char', duration_ms: 680,
    motion: {
      kind: 'glyphs',
      stagger: .045,
      tracks: { scale: [.20, .54, 1.17, .93, 1], y: [.48, .22, -.15, .09, 0], rotation: [-8, 0, 9, -4, 0], opacity: [0, 1, 1, 1, 1] },
      alternate: { rotation: [8, 0, -9, 4, 0] }
    }
  },
  {
    id: 'out-circle-scan', category: 'out', name_zh: '圆形扫描', name_en: 'Circle scan out',
    effect_id: '1644617', unit: 'block', duration_ms: 600,
    motion: { kind: 'shape', shape: 'circle', softness: 3 }
  },
  {
    id: 'out-feather-right', category: 'out', name_zh: '羽化向右擦除', name_en: 'Feathered wipe right out',
    effect_id: '1644649', unit: 'block', duration_ms: 550,
    motion: { kind: 'shape', shape: 'right', softness: 28 }
  },
  {
    id: 'out-feather-left', category: 'out', name_zh: '羽化向左擦除', name_en: 'Feathered wipe left out',
    effect_id: '1644650', unit: 'block', duration_ms: 560,
    motion: { kind: 'shape', shape: 'left', softness: 28 }
  },

  // Directional blur and focus
  {
    id: 'in-ref30', category: 'in', name_zh: '晕开', name_en: 'Ripple into focus',
    effect_id: '1714696', unit: 'block', duration_ms: 630,
    motion: {
      kind: 'focus',
      tracks: { scale: [1.20, 1.05, .99, 1.015, 1], opacity: [0, .54, .9, 1, 1] },
      horizontal: [.13, .077, .02, 0, 0],
      vertical: [.07, .04, .02, 0, 0],
      displacement: [1.09, .66, .28, .065, 0]
    }
  },
  {
    id: 'in-ref31', category: 'in', name_zh: '模糊', name_en: 'Focus in',
    effect_id: '1644338', unit: 'block', duration_ms: 610,
    motion: { kind: 'focus', tracks: {opacity: [0, .31, .67, .93, 1]}, horizontal: [.52, .31, .18, .06, 0], vertical: [.12, .10, .072, .03, 0] }
  },
  {
    id: 'in-ref60', category: 'in', name_zh: '向左模糊', name_en: 'Motion blur left in',
    effect_id: '3147126', unit: 'block', duration_ms: 480,
    motion: {
      kind: 'focus',
      tracks: { x: [.61, .29, .091, .02, 0], skew: [19, 12, 3, 0, 0], opacity: [0, .72, .94, 1, 1] },
      horizontal: [.96, .62, .34, .08, 0],
      vertical: [.08, .05, .03, 0, 0]
    }
  },
  {
    id: 'in-ref81', category: 'in', name_zh: '模糊滚动', name_en: 'Blur roll in',
    effect_id: '20154968', unit: 'char', duration_ms: 605,
    motion: {
      kind: 'glyphs',
      stagger: .085,
      tracks: { scale: [.65, 1.36, .91, 1.10, 1], yaw: [-69, 33, -16, 7, 0], blur: [.18, .075, .025, 0, 0], opacity: [0, .91, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref82', category: 'in', name_zh: '模糊缩小', name_en: 'Shrink into focus',
    effect_id: '27144470', unit: 'block', duration_ms: 610,
    motion: {
      kind: 'focus',
      tracks: { scale: [1.52, 1.23, 1.11, 1.036, 1], opacity: [0, .62, .89, 1, 1] },
      horizontal: [.63, .42, .16, .055, 0],
      vertical: [.32, .27, .13, .037, 0]
    }
  },
  {
    id: 'out-ref150', category: 'out', name_zh: '模糊', name_en: 'Defocus out',
    effect_id: '1644652', unit: 'block', duration_ms: 595,
    motion: {
      kind: 'focus',
      tracks: { opacity: [1, .99, .90, .54, .24, 0] },
      horizontal: [0, .021, .086, .19, .32, .55],
      vertical: [0, 0, .023, .045, .073, .121]
    }
  },
  {
    id: 'out-ref173', category: 'out', name_zh: '向左模糊', name_en: 'Motion blur left out',
    effect_id: '3176752', unit: 'block', duration_ms: 500,
    motion: {
      kind: 'focus',
      tracks: { x: [0, -.038, -.13, -.29, -.64], skew: [0, 0, -4, -11, -20], opacity: [1, 1, .93, .56, 0] },
      horizontal: [0, .07, .32, .64, .96],
      vertical: [0, 0, .03, .06, .09]
    }
  },
  {
    id: 'out-ref189', category: 'out', name_zh: '模糊滚动', name_en: 'Blur roll out',
    effect_id: '20154980', unit: 'char', duration_ms: 625,
    motion: {
      kind: 'glyphs',
      stagger: .081,
      order: 'reverse',
      tracks: { scale: [1, 1.16, .79, 1.37, .57], yaw: [0, -16, 43, -46, 99], blur: [0, .022, .06, .12, .20], opacity: [1, 1, .94, .66, 0] }
    }
  },
  {
    id: 'in-blur-right-ii', category: 'in', name_zh: '向右模糊 II', name_en: 'Motion blur right II in',
    effect_id: '17830700', unit: 'block', duration_ms: 565,
    motion: {
      kind: 'focus',
      tracks: { x: [-.24, -.125, -.064, -.014, 0], scaleX: [1.16, 1.09, 1.06, 1.025, 1], opacity: [0, .64, .96, 1, 1] },
      horizontal: [1.12, .79, .42, .11, 0],
      vertical: [.24, .20, .12, .055, 0]
    }
  },
  {
    id: 'out-ripple-focus', category: 'out', name_zh: '晕开', name_en: 'Ripple out of focus',
    effect_id: '1727994', unit: 'block', duration_ms: 610,
    motion: {
      kind: 'focus',
      tracks: { scale: [1, 1.015, .99, 1.075, 1.21], opacity: [1, 1, .91, .55, 0] },
      horizontal: [0, 0, .026, .08, .16],
      vertical: [0, 0, .02, .045, .073],
      displacement: [0, .02, .30, .67, 1.13]
    }
  },
  {
    id: 'out-blur-left-ii', category: 'out', name_zh: '向左模糊 II', name_en: 'Motion blur left II out',
    effect_id: '17830676', unit: 'block', duration_ms: 565,
    motion: {
      kind: 'focus',
      tracks: { x: [0, -.021, -.068, -.16, -.37], scaleX: [1, 1.035, 1.08, 1.14, 1.25], opacity: [1, 1, .94, .62, 0] },
      horizontal: [0, .17, .52, .83, 1.20],
      vertical: [0, .06, .14, .22, .29]
    }
  },

  // Typing order and cursor
  {
    id: 'in-ref15', category: 'in', name_zh: '居中打字', name_en: 'Centered typing in',
    effect_id: '20303987', unit: 'char', duration_ms: 630,
    motion: { kind: 'typing', center: true }
  },
  {
    id: 'in-ref23', category: 'in', name_zh: '打字机 I', name_en: 'Typewriter I in',
    effect_id: '1644275', unit: 'char', duration_ms: 670,
    motion: { kind: 'typing', order: 'reverse', rhythm: [0, .11, .29, .55, .76, 1] }
  },
  {
    id: 'in-ref24', category: 'in', name_zh: '打字机 II', name_en: 'Typewriter II in',
    effect_id: '1644276', unit: 'char', duration_ms: 640,
    motion: { kind: 'typing', rhythm: [0, .15, .30, .58, .73, 1] }
  },
  {
    id: 'in-ref120', category: 'in', name_zh: '预览打字', name_en: 'Preview typing in',
    effect_id: '20853726', unit: 'char', duration_ms: 690,
    motion: { kind: 'typing', cursor: 'thin', exposure: 'preview' }
  },
  {
    id: 'out-ref136', category: 'out', name_zh: '居中打字', name_en: 'Centered typing out',
    effect_id: '20304017', unit: 'char', duration_ms: 610,
    motion: { kind: 'typing', center: true }
  },
  {
    id: 'out-ref143', category: 'out', name_zh: '打字机 I', name_en: 'Typewriter I out',
    effect_id: '1644611', unit: 'char', duration_ms: 680,
    motion: { kind: 'typing', order: 'reverse', exposure: 'soft', rhythm: [0, .12, .31, .59, .79, 1] }
  },
  {
    id: 'out-ref181', category: 'out', name_zh: '打字机 II', name_en: 'Typewriter II out',
    effect_id: '1644612', unit: 'char', duration_ms: 620,
    motion: { kind: 'typing', rhythm: [0, .07, .33, .62, .86, 1] }
  },
  {
    id: 'out-ref180', category: 'out', name_zh: '打字光标', name_en: 'Cursor typing out',
    effect_id: '14235852', unit: 'char', duration_ms: 660,
    motion: { kind: 'typing', cursor: 'block', rhythm: [0, .10, .37, .64, .83, 1] }
  },
  {
    id: 'out-ref203', category: 'out', name_zh: '预览打字', name_en: 'Preview typing out',
    effect_id: '20878188', unit: 'char', duration_ms: 675,
    motion: { kind: 'typing', cursor: 'thin', exposure: 'preview' }
  },
  {
    id: 'in-typewriter-iii', category: 'in', name_zh: '打字机 III', name_en: 'Typewriter III in',
    effect_id: '1644335', unit: 'char', duration_ms: 685,
    motion: { kind: 'typing', exposure: 'soft', rhythm: [0, .11, .21, .56, .81, 1] }
  },
  {
    id: 'in-typewriter-iv', category: 'in', name_zh: '打字机IV', name_en: 'Typewriter IV in',
    effect_id: '14235879', unit: 'char', duration_ms: 670,
    motion: { kind: 'typing', cursor: 'thin', rhythm: [0, .17, .36, .58, .84, 1] }
  },
  {
    id: 'in-cursor', category: 'in', name_zh: '打字光标', name_en: 'Cursor typing in',
    effect_id: '14235878', unit: 'char', duration_ms: 660,
    motion: { kind: 'typing', cursor: 'block', rhythm: [0, .12, .34, .59, .84, 1] }
  },
  {
    id: 'in-random-typing', category: 'in', name_zh: '随机打字机', name_en: 'Random typing in',
    effect_id: '1644317', unit: 'char', duration_ms: 675,
    motion: { kind: 'typing', exposure: 'scramble' }
  },
  {
    id: 'out-typewriter-iii', category: 'out', name_zh: '打字机 III', name_en: 'Typewriter III out',
    effect_id: '1644664', unit: 'char', duration_ms: 680,
    motion: { kind: 'typing', exposure: 'soft', rhythm: [0, .09, .24, .48, .84, 1] }
  },
  {
    id: 'out-typewriter-iv', category: 'out', name_zh: '打字机IV', name_en: 'Typewriter IV out',
    effect_id: '14235853', unit: 'char', duration_ms: 655,
    motion: { kind: 'typing', cursor: 'thin', rhythm: [0, .13, .32, .61, .84, 1] }
  },
  {
    id: 'out-random-typing', category: 'out', name_zh: '随机打字机', name_en: 'Random typing out',
    effect_id: '1644653', unit: 'char', duration_ms: 675,
    motion: { kind: 'typing', exposure: 'scramble' }
  },

  // Per-glyph transforms
  {
    id: 'in-ref104', category: 'in', name_zh: '逐字弹跳', name_en: 'Bounce letters in',
    effect_id: '9195301', unit: 'char', duration_ms: 640,
    motion: {
      kind: 'glyphs',
      stagger: .18,
      tracks: { y: [-2.05, -1.05, .21, -.33, 0], rotation: [-9, 4, -5, 2, 0], scale: [.82, 1.13, .96, 1.04, 1], opacity: [0, .89, 1, 1, 1] }
    }
  },
  {
    id: 'in-char-spin', category: 'in', name_zh: '逐字旋入', name_en: 'Spin letters in',
    effect_id: '13137035', unit: 'char', duration_ms: 640,
    motion: {
      kind: 'glyphs',
      stagger: .16,
      tracks: { rotation: [-165, -88, -25, 18, 0], x: [.65, .32, .13, -.065, 0], scale: [.44, .69, 1.24, 1.06, 1], opacity: [0, 1, 1, 1, 1] }
    }
  },
  {
    id: 'out-ref196', category: 'out', name_zh: '逐字旋出', name_en: 'Spin letters out',
    effect_id: '13137113', unit: 'char', duration_ms: 655,
    motion: {
      kind: 'glyphs',
      stagger: .17,
      order: 'reverse',
      tracks: { rotation: [0, -18, 29, 90, 167], x: [0, -.065, .13, .32, .65], scale: [1, 1.06, 1.24, .71, .43], opacity: [1, 1, 1, .88, 0] }
    }
  },
  {
    id: 'out-ref197', category: 'out', name_zh: '逐字翻转', name_en: 'Flip letters out',
    effect_id: '3139394', unit: 'char', duration_ms: 665,
    motion: { kind: 'glyphs', stagger: .15, tracks: {pitch: [0, -7, 35, -71, -96], scaleY: [1, 1.06, 1.11, .7, .37], opacity: [1, 1, 1, .79, 0]} }
  },
  {
    id: 'loop-ref249', category: 'loop', name_zh: '排队入场', name_en: 'Queue letters',
    effect_id: '12628547', unit: 'char', duration_ms: 760,
    motion: { kind: 'glyphs', stagger: .19, tracks: {x: [0, -.38, .19, .04, 0], scale: [1, .92, 1.04, 1, 1], opacity: [1, .28, .86, 1, 1]} }
  },
  {
    id: 'loop-ref263', category: 'loop', name_zh: '逐字放大', name_en: 'Scale each letter',
    effect_id: '1644526', unit: 'char', duration_ms: 715,
    motion: { kind: 'glyphs', stagger: .23, fitScale: 1.11, tracks: {scale: [1, 1.34, 1.11, 1, 1]} }
  },
  {
    id: 'in-char-rotate', category: 'in', name_zh: '逐字旋转', name_en: 'Rotate each letter in',
    effect_id: '3114660', unit: 'char', duration_ms: 650,
    motion: {
      kind: 'glyphs',
      stagger: .17,
      tracks: { rotation: [-316, -196, -120, -37, 0], scale: [.72, .85, 1, 1.03, 1], opacity: [0, .51, .97, 1, 1] }
    }
  },
  {
    id: 'in-char-exposure', category: 'in', name_zh: '逐字显影', name_en: 'Expose letters',
    effect_id: '1644339', unit: 'char', duration_ms: 655,
    motion: {
      kind: 'glyphs',
      stagger: .12,
      tracks: { scale: [1.81, 1.43, 1.17, .99, 1], x: [-.29, -.19, -.07, 0, 0], blur: [.15, .093, .032, 0, 0], opacity: [0, .32, .69, .95, 1] }
    }
  },
  {
    id: 'in-char-flip', category: 'in', name_zh: '逐字翻转', name_en: 'Flip letters in',
    effect_id: '3138860', unit: 'char', duration_ms: 610,
    motion: { kind: 'glyphs', stagger: .16, tracks: {pitch: [-95, -61, 31, -8, 0], scaleY: [.39, .71, 1.11, 1.06, 1], opacity: [0, .86, 1, 1, 1]} }
  },
  {
    id: 'out-char-rotate', category: 'out', name_zh: '逐字旋转', name_en: 'Rotate each letter out',
    effect_id: '3129838', unit: 'char', duration_ms: 640,
    motion: {
      kind: 'glyphs',
      stagger: .17,
      tracks: { rotation: [0, 35, 114, 205, 319], scale: [1, 1.03, 1, .86, .72], opacity: [1, 1, .95, .64, 0] }
    }
  },

  // Traveling waves and arcs
  {
    id: 'in-ref34', category: 'in', name_zh: '波浪弹入', name_en: 'Wave pop in',
    effect_id: '1644316', unit: 'char', duration_ms: 645,
    motion: {
      kind: 'glyphs',
      stagger: .155,
      tracks: { y: [1.15, .40, -.44, -.14, 0], rotation: [16, 9, -8, -3, 0], scale: [.66, .83, 1.08, 1.04, 1], opacity: [0, .43, 1, 1, 1] }
    }
  },
  {
    id: 'in-ref84', category: 'in', name_zh: '波浪弹跳', name_en: 'Wave bounce in',
    effect_id: '37303562', unit: 'char', duration_ms: 680,
    motion: {
      kind: 'glyphs',
      stagger: .175,
      tracks: { y: [-.85, -.76, .14, -.26, 0], rotation: [-13, 6, -3, 2, 0], scale: [1.49, 1.23, .84, 1.12, 1], opacity: [0, .89, 1, 1, 1] }
    }
  },
  {
    id: 'out-ref153', category: 'out', name_zh: '波浪弹出', name_en: 'Wave pop out',
    effect_id: '1644651', unit: 'char', duration_ms: 640,
    motion: {
      kind: 'glyphs',
      stagger: .15,
      order: 'reverse',
      tracks: { y: [0, -.16, -.46, .41, 1.17], rotation: [0, -4, -9, 11, 17], scale: [1, 1.04, 1.10, .81, .65], opacity: [1, 1, 1, .45, 0] }
    }
  },
  {
    id: 'loop-ref206', category: 'loop', name_zh: '上弧', name_en: 'Upper arc',
    effect_id: '1626238', unit: 'char', duration_ms: 750,
    motion: {
      kind: 'glyphs',
      stagger: .27,
      tracks: { y: [0, -.22, -.43, -.14, 0], rotation: [0, -8, 5, 4, 0], scale: [1, .58, .90, 1.08, 1], opacity: [1, .38, .83, 1, 1] }
    }
  },
  {
    id: 'loop-ref230', category: 'loop', name_zh: '超强波浪', name_en: 'Strong wave',
    effect_id: '872098', unit: 'char', duration_ms: 620,
    motion: { kind: 'bend', amplitude: .29, frequency: 3.8, skew: .56 }
  },
  {
    id: 'loop-ref253', category: 'loop', name_zh: '波浪 II', name_en: 'Wave II',
    effect_id: '1576246', unit: 'char', duration_ms: 735,
    motion: { kind: 'glyphs', stagger: .24, tracks: {y: [0, -.28, -.09, .27, 0], rotation: [18, 10, -17, -8, 18]} }
  },
  {
    id: 'out-wave-bounce', category: 'out', name_zh: '波浪弹跳', name_en: 'Wave bounce out',
    effect_id: '37396324', unit: 'char', duration_ms: 665,
    motion: {
      kind: 'glyphs',
      stagger: .18,
      tracks: { y: [0, -.27, .21, -.68, -1.57], rotation: [0, -5, 6, -11, -19], scale: [1, 1.11, .94, 1.17, 1.36], opacity: [1, 1, 1, .74, 0] }
    }
  },
  {
    id: 'loop-strong-wave-ii', category: 'loop', name_zh: '超强波浪 II', name_en: 'Strong wave II',
    effect_id: '1568964', unit: 'char', duration_ms: 675,
    motion: { kind: 'bend', amplitude: .16, frequency: 2.9, skew: .60 }
  },
  {
    id: 'loop-wave-iii', category: 'loop', name_zh: '波浪 III', name_en: 'Wave III',
    effect_id: '1583302', unit: 'char', duration_ms: 870,
    motion: {
      kind: 'glyphs',
      stagger: .18,
      fitScale: 1.12,
      tracks: { y: [0, -.50, -.32, .43, 0], rotation: [-25, -14, 24, 33, -25], scale: [1, 1.10, .95, .91, 1] }
    }
  },

  // Color and beat accents
  {
    id: 'in-ref1', category: 'in', name_zh: '卡拉OK', name_en: 'Karaoke accent',
    effect_id: '1558840', unit: 'char', duration_ms: 750,
    motion: { kind: 'palette', mode: 'karaoke' }
  },
  {
    id: 'in-ref2', category: 'in', name_zh: '变色输入', name_en: 'Color typing',
    effect_id: '77035159', unit: 'char', duration_ms: 650,
    motion: { kind: 'palette', mode: 'typing' }
  },
  {
    id: 'loop-rainbow-new-year', category: 'loop', name_zh: '彩虹-新年', name_en: 'New Year rainbow',
    effect_id: '1012618', unit: 'char', duration_ms: 1160,
    motion: { kind: 'palette', mode: 'bands', colors: ['#ffc099', '#ff6a39', '#ef3b26', '#fec18e'], drift: .30 }
  },
  {
    id: 'loop-rainbow-macaron', category: 'loop', name_zh: '彩虹-马卡龙', name_en: 'Macaron rainbow',
    effect_id: '1022790', unit: 'char', duration_ms: 1220,
    motion: { kind: 'palette', mode: 'bands', colors: ['#def9b6', '#b6eee9', '#dbc5f7', '#ffd3af', '#f8bbc5'], drift: .34 }
  },
  {
    id: 'loop-ref241', category: 'loop', name_zh: '彩色切换', name_en: 'Color switch',
    effect_id: '30322872', unit: 'char', duration_ms: 710,
    motion: { kind: 'palette', mode: 'switch', colors: ['#f7df2c', '#f2412a', '#ffffff', '#22ca87'] }
  },
  {
    id: 'in-color-mapping', category: 'in', name_zh: '彩色映射', name_en: 'Color mapping',
    effect_id: '1476514', unit: 'char', duration_ms: 650,
    motion: { kind: 'palette', mode: 'mapping' }
  },
  {
    id: 'loop-rainbow', category: 'loop', name_zh: '彩虹', name_en: 'Rainbow',
    effect_id: '990096', unit: 'char', duration_ms: 1170,
    motion: { kind: 'palette', mode: 'bands', colors: ['#f6ddd2', '#e8d8f3', '#f9c7b8', '#dbd8f4'], drift: .43 }
  },
  {
    id: 'loop-rainbow-valentine', category: 'loop', name_zh: '彩虹-情人节', name_en: 'Valentine rainbow',
    effect_id: '1012617', unit: 'char', duration_ms: 1220,
    motion: { kind: 'palette', mode: 'bands', colors: ['#ffaad0', '#f66ca8', '#fea6b5', '#fb5898'], drift: .35 }
  },
] as const satisfies readonly MotionPreset<CombinedMotion>[]

const combinedMotionById = new Map<string, MotionPreset<CombinedMotion>>(
  COMBINED_TEXT_ANIMATIONS.map(preset => [preset.id, preset])
)

export function getCombinedMotion(id: string | undefined) {
  return id === undefined ? undefined : combinedMotionById.get(id)
}
