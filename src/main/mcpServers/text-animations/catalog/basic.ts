type Direction = 'left' | 'right' | 'up' | 'down'
export type Track = readonly [number, number, ...number[]]

// Samples are evenly spaced over one phase or loop. Translation uses fractions of the
// canvas for blocks and fractions of the font size for glyphs.
export type MotionTracks = {
  x?: Track
  y?: Track
  scale?: Track
  scaleX?: Track
  scaleY?: Track
  rotation?: Track
  pitch?: Track
  yaw?: Track
  skew?: Track
  opacity?: Track
  blur?: Track
  spacing?: Track
  origin?: 'top' | 'bottom' | 'center'
}

export type BasicMotion =
  | { kind: 'fade' }
  | { kind: 'slide'; direction: Direction; distance: number }
  | { kind: 'wipe-in'; direction: Direction }
  | { kind: 'wipe-fixed'; direction: Direction }
  | { kind: 'wipe-out'; direction: Direction }
  | { kind: 'diagonal-wipe' }
  | { kind: 'rotate' }
  | { kind: 'tracks'; tracks: MotionTracks; reverse?: boolean }
  | {
      kind: 'glyphs'
      tracks: MotionTracks
      stagger: number
      fitScale?: number
      order?: 'reverse' | 'edges'
      alternate?: MotionTracks
    }
  | { kind: 'layers'; tracks: MotionTracks; copies: readonly { tracks: MotionTracks; color?: string }[] }

export type MotionPreset<Motion> = {
  id: string
  category: 'in' | 'out' | 'loop'
  name_zh: string
  name_en: string
  effect_id: string
  unit: 'block' | 'char'
  duration_ms: number
  motion: Motion
}

export const BASIC_TEXT_ANIMATIONS = [
  { id: 'in-fade', category: 'in', name_zh: '渐显', name_en: 'Fade in', effect_id: '1644304', unit: 'block', duration_ms: 500, motion: { kind: 'fade' } },
  { id: 'out-fade', category: 'out', name_zh: '渐隐', name_en: 'Fade out', effect_id: '1644600', unit: 'block', duration_ms: 570, motion: { kind: 'fade' } },
  { id: 'in-slide-up', category: 'in', name_zh: '向上滑动', name_en: 'Slide up in', effect_id: '1644267', unit: 'block', duration_ms: 600, motion: { kind: 'slide', direction: 'up', distance: .32 } },
  { id: 'in-slide-down', category: 'in', name_zh: '向下滑动', name_en: 'Slide down in', effect_id: '1644268', unit: 'block', duration_ms: 600, motion: { kind: 'slide', direction: 'down', distance: .32 } },
  { id: 'in-slide-right', category: 'in', name_zh: '向右滑动', name_en: 'Slide right in', effect_id: '1644266', unit: 'block', duration_ms: 400, motion: { kind: 'slide', direction: 'right', distance: 1 } },
  { id: 'out-slide-left', category: 'out', name_zh: '向左滑动', name_en: 'Slide left out', effect_id: '1644613', unit: 'block', duration_ms: 380, motion: { kind: 'slide', direction: 'left', distance: 1.08 } },
  { id: 'in-wipe-right', category: 'in', name_zh: '向右露出', name_en: 'Reveal right', effect_id: '5925714', unit: 'block', duration_ms: 530, motion: { kind: 'wipe-in', direction: 'right' } },
  { id: 'in-ref13', category: 'in', name_zh: '向左露出', name_en: 'Reveal left', effect_id: '5925715', unit: 'block', duration_ms: 530, motion: { kind: 'wipe-in', direction: 'left' } },
  { id: 'out-ref129', category: 'out', name_zh: '向右擦除', name_en: 'Wipe right out', effect_id: '1644615', unit: 'block', duration_ms: 500, motion: { kind: 'wipe-out', direction: 'right' } },
  { id: 'loop-ref221', category: 'loop', name_zh: '旋转', name_en: 'Rotate', effect_id: '1644510', unit: 'block', duration_ms: 600, motion: { kind: 'rotate' } },

  // Opacity and flash
  {
    id: 'in-ref47', category: 'in', name_zh: '闪动', name_en: 'Flicker in',
    effect_id: '1644322', unit: 'block', duration_ms: 570,
    motion: { kind: 'tracks', tracks: { opacity: [0, .49, .18, .67, .52, .91, 1] } }
  },
  {
    id: 'out-ref163', category: 'out', name_zh: '闪动', name_en: 'Flicker out',
    effect_id: '1644658', unit: 'block', duration_ms: 570,
    motion: { kind: 'tracks', tracks: { opacity: [1, .55, .78, .33, .50, .12, 0] } }
  },
  {
    id: 'loop-ref224', category: 'loop', name_zh: '爆闪', name_en: 'Strobe',
    effect_id: '32284413', unit: 'block', duration_ms: 500,
    motion: { kind: 'tracks', tracks: { opacity: [.02, 1, 1, 1, .9, 0, 0, 0, .02] } }
  },
  {
    id: 'loop-ref234', category: 'loop', name_zh: '闪烁', name_en: 'Blink',
    effect_id: '1644514', unit: 'block', duration_ms: 620,
    motion: { kind: 'tracks', tracks: { opacity: [.10, .60, .95, 1, .95, .64, .36, .10] } }
  },

  // Motion and scale
  {
    id: 'in-ref8', category: 'in', name_zh: '向下飞入', name_en: 'Fly down in',
    effect_id: '1719670', unit: 'block', duration_ms: 480,
    motion: { kind: 'tracks', tracks: { y: [-.59, -.27, -.115, -.043, -.009, 0], opacity: [0, .82, 1, 1, 1, 1] } }
  },
  {
    id: 'in-ref10', category: 'in', name_zh: '向右缓入', name_en: 'Ease right in',
    effect_id: '1488722', unit: 'block', duration_ms: 560,
    motion: { kind: 'tracks', tracks: { x: [-.25, -.106, -.06, -.032, -.014, 0], opacity: [0, .90, 1, 1, 1, 1] } }
  },
  {
    id: 'in-zoom', category: 'in', name_zh: '放大', name_en: 'Zoom in',
    effect_id: '1644264', unit: 'block', duration_ms: 620,
    motion: { kind: 'tracks', tracks: { scale: [.39, .55, .71, .84, .94, 1], opacity: [0, .30, .65, .85, .98, 1] } }
  },
  {
    id: 'in-ref38', category: 'in', name_zh: '滑动上升', name_en: 'Rise in',
    effect_id: '22226771', unit: 'block', duration_ms: 520,
    motion: { kind: 'tracks', tracks: { y: [.105, .048, .015, -.009, -.006, 0], opacity: [.22, .94, 1, 1, 1, 1] } }
  },
  {
    id: 'in-ref42', category: 'in', name_zh: '缩小', name_en: 'Shrink in',
    effect_id: '1644263', unit: 'block', duration_ms: 615,
    motion: { kind: 'tracks', tracks: { scale: [1.66, 1.39, 1.20, 1.08, 1.025, 1], opacity: [0, .29, .57, .80, .96, 1] } }
  },
  {
    id: 'in-ref45', category: 'in', name_zh: '轻微放大', name_en: 'Gently enlarge in',
    effect_id: '1644262', unit: 'block', duration_ms: 590,
    motion: { kind: 'tracks', tracks: { scale: [.81, .88, .93, .96, .985, 1], opacity: [0, .75, 1, 1, 1, 1] } }
  },
  {
    id: 'in-ref69', category: 'in', name_zh: '慢速放大', name_en: 'Slowly enlarge in',
    effect_id: '10063675', unit: 'block', duration_ms: 660,
    motion: { kind: 'tracks', tracks: { scale: [.79, .85, .90, .94, .97, 1], spacing: [-.025, 0, .016, .030, .022, 0], rotation: [5, 3, 1.8, .7, 0, 0], opacity: [.22, 1, 1, 1, 1, 1] } }
  },
  {
    id: 'in-ref119', category: 'in', name_zh: '顶出', name_en: 'Layered push in',
    effect_id: '20880936', unit: 'block', duration_ms: 570,
    motion: {
      kind: 'layers',
      tracks: { y: [.13, .041, -.018, 0, 0], opacity: [.16, 1, 1, 1, 1] },
      copies: [
        { tracks: { y: [.10, .075, -.080, -.20, -.29], opacity: [0, .60, .35, .14, 0] } },
        { tracks: { y: [.22, .13, .043, -.10, -.18], opacity: [0, .33, .30, .11, 0] } }
      ]
    }
  },
  {
    id: 'out-ref126', category: 'out', name_zh: '向上滑动', name_en: 'Slide up out',
    effect_id: '1644605', unit: 'block', duration_ms: 610,
    motion: { kind: 'tracks', tracks: { y: [0, -.008, -.049, -.116, -.208, -.32], opacity: [1, 1, .96, .78, .49, 0] } }
  },
  {
    id: 'out-ref128', category: 'out', name_zh: '向下滑动', name_en: 'Slide down out',
    effect_id: '1644606', unit: 'block', duration_ms: 610,
    motion: { kind: 'tracks', tracks: { y: [0, .008, .049, .116, .208, .32], opacity: [1, 1, .96, .78, .49, 0] } }
  },
  {
    id: 'out-ref131', category: 'out', name_zh: '向右滑动', name_en: 'Slide right out',
    effect_id: '1644614', unit: 'block', duration_ms: 410,
    motion: { kind: 'slide', direction: 'right', distance: 1.08 }
  },
  {
    id: 'out-ref132', category: 'out', name_zh: '向右缓出', name_en: 'Ease right out',
    effect_id: '1451688', unit: 'block', duration_ms: 585,
    motion: { kind: 'tracks', tracks: { x: [0, .005, .020, .047, .102, .32], opacity: [1, 1, 1, 1, .76, 0] } }
  },
  {
    id: 'out-ref146', category: 'out', name_zh: '放大', name_en: 'Enlarge out',
    effect_id: '1644603', unit: 'block', duration_ms: 560,
    motion: { kind: 'tracks', tracks: { scale: [1, 1.025, 1.09, 1.22, 1.39, 1.60], opacity: [1, 1, .87, .60, .30, 0] } }
  },
  {
    id: 'out-ref157', category: 'out', name_zh: '滑动下落', name_en: 'Drop out',
    effect_id: '21330850', unit: 'block', duration_ms: 545,
    motion: { kind: 'tracks', tracks: { y: [0, .002, .016, .039, .070, .13], opacity: [1, 1, .98, .89, .55, 0] } }
  },
  {
    id: 'out-zoom', category: 'out', name_zh: '缩小', name_en: 'Shrink out',
    effect_id: '1644602', unit: 'block', duration_ms: 630,
    motion: { kind: 'tracks', tracks: { scale: [1, .98, .91, .78, .61, .40], opacity: [1, 1, .89, .65, .34, 0] } }
  },
  {
    id: 'out-ref162', category: 'out', name_zh: '轻微放大', name_en: 'Gently enlarge out',
    effect_id: '1644601', unit: 'block', duration_ms: 620,
    motion: { kind: 'tracks', tracks: { scale: [1, 1.015, 1.04, 1.09, 1.16, 1.24], opacity: [1, 1, 1, .91, .60, 0] } }
  },
  {
    id: 'out-ref202', category: 'out', name_zh: '顶出', name_en: 'Layered push out',
    effect_id: '20882164', unit: 'block', duration_ms: 570,
    motion: {
      kind: 'layers',
      tracks: { y: [0, 0, .008, .055, .20], opacity: [1, 1, .83, .45, 0] },
      copies: [
        { tracks: { y: [0, -.09, -.18, -.23, -.26], opacity: [0, .57, .34, .16, 0] } },
        { tracks: { y: [0, -.025, -.106, -.17, -.22], opacity: [0, .33, .32, .11, 0] } }
      ]
    }
  },
  {
    id: 'loop-ref250', category: 'loop', name_zh: '放大缩小', name_en: 'Alternating scale',
    effect_id: '12453543', unit: 'char', duration_ms: 700,
    motion: { kind: 'glyphs', stagger: .5, fitScale: 1.13, tracks: { scale: [1.30, 1, .64, 1, 1.30] } }
  },
  {
    id: 'loop-ref257', category: 'loop', name_zh: '漂浮', name_en: 'Float',
    effect_id: '11017729', unit: 'char', duration_ms: 880,
    motion: { kind: 'glyphs', stagger: .22, tracks: { y: [0, -.13, 0, .14, 0], rotation: [-1.5, 0, 1.5, 0, -1.5] } }
  },
  {
    id: 'in-ref0', category: 'in', name_zh: '冲屏位移', name_en: 'Chromatic rush in',
    effect_id: '1643884', unit: 'block', duration_ms: 590,
    motion: {
      kind: 'layers',
      tracks: { x: [-.14, -.027, 0, .008, 0], y: [.065, .030, .015, .012, 0], opacity: [.86, 1, .08, .97, 1] },
      copies: [
        { tracks: { x: [0, -.04, -.022, 0, 0], opacity: [0, .90, .27, 0, 0] }, color: '#ff48d1' },
        { tracks: { x: [0, .045, .020, 0, 0], opacity: [0, .83, .25, 0, 0] }, color: '#38f266' }
      ]
    }
  },
  {
    id: 'in-slide-left', category: 'in', name_zh: '向左滑动', name_en: 'Slide left in',
    effect_id: '1644277', unit: 'block', duration_ms: 400,
    motion: { kind: 'slide', direction: 'left', distance: 1 }
  },
  {
    id: 'in-zoom-ii', category: 'in', name_zh: '缩小 II', name_en: 'Shrink in II',
    effect_id: '1644341', unit: 'block', duration_ms: 560,
    motion: { kind: 'tracks', tracks: { scale: [5.4, 4.3, 3.0, 1.75, 1], opacity: [0, .55, 1, 1, 1] } }
  },
  {
    id: 'in-fly', category: 'in', name_zh: '飞入', name_en: 'Fly in',
    effect_id: '1644319', unit: 'char', duration_ms: 475,
    motion: {
      kind: 'glyphs', stagger: .43,
      tracks: {
        x: [-.50, -.21, .11, .055, 0], y: [-2.75, -1.85, -1.08, -.40, 0],
        pitch: [89, 69, -51, 32, 0], rotation: [42, 26, -14, 9, 0],
        scale: [.80, .89, .95, .99, 1], opacity: [0, .85, 1, 1, 1]
      }
    }
  },
  {
    id: 'out-zoom-ii', category: 'out', name_zh: '放大 II', name_en: 'Enlarge out II',
    effect_id: '1644666', unit: 'block', duration_ms: 550,
    motion: { kind: 'tracks', tracks: { scale: [1, 1.46, 2.45, 3.85, 5.6], opacity: [1, 1, .77, .33, 0] } }
  },
  {
    id: 'out-fly-up', category: 'out', name_zh: '向上飞出', name_en: 'Fly up out',
    effect_id: '1730928', unit: 'char', duration_ms: 430,
    motion: {
      kind: 'glyphs', stagger: .17, order: 'edges',
      tracks: { y: [0, -.055, -.37, -1.05, -3.3], opacity: [1, 1, .98, .78, 0], blur: [0, 0, .012, .030, .065] }
    }
  },
  {
    id: 'out-fly', category: 'out', name_zh: '飞出', name_en: 'Fly out',
    effect_id: '1644654', unit: 'char', duration_ms: 510,
    motion: {
      kind: 'glyphs', stagger: .49, order: 'reverse',
      tracks: {
        x: [0, .14, .31, .49, .66], y: [0, -.07, -.42, -1.25, -2.75],
        pitch: [0, 29, 68, 112, 150], rotation: [0, -20, -35, -41, -60], opacity: [1, 1, .97, .79, 0]
      },
      alternate: { x: [0, .24, .44, .65, 1.15], y: [0, .04, .31, 1.21, 2.48], rotation: [0, -29, -42, -19, 30] }
    }
  },
  {
    id: 'loop-rise', category: 'loop', name_zh: '飘起', name_en: 'Floating copies',
    effect_id: '10749797', unit: 'block', duration_ms: 1380,
    motion: {
      kind: 'layers',
      tracks: { y: [0, -.13, -.28, .24, 0], opacity: [1, 1, .63, .63, 1] },
      copies: [
        { tracks: { y: [.26, .01, -.12, -.29, .26], x: [-.20, -.23, -.25, -.26, -.20], scale: [.54, .61, .69, .54, .54], opacity: [.42, .48, .58, 0, .42] } },
        { tracks: { y: [.09, -.10, -.20, .35, .09], x: [.20, .21, .23, .20, .20], scale: [.45, .48, .55, .42, .45], opacity: [.53, .56, .46, 0, .53] } },
        { tracks: { y: [-.24, -.31, .37, -.02, -.24], x: [-.08, -.081, -.06, -.072, -.08], scale: [.38, .43, .38, .35, .38], opacity: [.70, 0, 0, .56, .70] } }
      ]
    }
  },

  // Masks and reveals
  {
    id: 'in-ref4', category: 'in', name_zh: '右下擦开', name_en: 'Diagonal wipe in',
    effect_id: '1715294', unit: 'block', duration_ms: 475,
    motion: { kind: 'diagonal-wipe' }
  },
  {
    id: 'out-ref123', category: 'out', name_zh: '右下擦除', name_en: 'Diagonal wipe out',
    effect_id: '1729286', unit: 'block', duration_ms: 440,
    motion: { kind: 'diagonal-wipe' }
  },
  {
    id: 'out-ref124', category: 'out', name_zh: '向上擦除', name_en: 'Wipe up out',
    effect_id: '1644609', unit: 'block', duration_ms: 500,
    motion: { kind: 'wipe-out', direction: 'up' }
  },
  {
    id: 'out-ref127', category: 'out', name_zh: '向下擦除', name_en: 'Wipe down out',
    effect_id: '1644610', unit: 'block', duration_ms: 500,
    motion: { kind: 'wipe-out', direction: 'down' }
  },
  {
    id: 'in-wipe-up-fixed', category: 'in', name_zh: '向上擦除', name_en: 'Wipe up in',
    effect_id: '1644272', unit: 'block', duration_ms: 490,
    motion: { kind: 'wipe-fixed', direction: 'up' }
  },
  {
    id: 'in-wipe-up', category: 'in', name_zh: '向上露出', name_en: 'Reveal up',
    effect_id: '5925717', unit: 'block', duration_ms: 525,
    motion: { kind: 'wipe-in', direction: 'up' }
  },
  {
    id: 'in-wipe-down-fixed', category: 'in', name_zh: '向下擦除', name_en: 'Wipe down in',
    effect_id: '1644273', unit: 'block', duration_ms: 490,
    motion: { kind: 'wipe-fixed', direction: 'down' }
  },
  {
    id: 'in-wipe-down', category: 'in', name_zh: '向下露出', name_en: 'Reveal down',
    effect_id: '5925716', unit: 'block', duration_ms: 525,
    motion: { kind: 'wipe-in', direction: 'down' }
  },
  {
    id: 'in-wipe-right-fixed', category: 'in', name_zh: '向右擦除', name_en: 'Wipe right in',
    effect_id: '1644271', unit: 'block', duration_ms: 530,
    motion: { kind: 'wipe-fixed', direction: 'right' }
  },
  {
    id: 'in-wipe-left-fixed', category: 'in', name_zh: '向左擦除', name_en: 'Wipe left in',
    effect_id: '1644270', unit: 'block', duration_ms: 530,
    motion: { kind: 'wipe-fixed', direction: 'left' }
  },
  {
    id: 'out-wipe-left', category: 'out', name_zh: '向左擦除', name_en: 'Wipe left out',
    effect_id: '1644608', unit: 'block', duration_ms: 515,
    motion: { kind: 'wipe-out', direction: 'left' }
  },

  // Periodic motion
  {
    id: 'loop-ref219', category: 'loop', name_zh: '摇摆', name_en: 'Sway',
    effect_id: '1644515', unit: 'block', duration_ms: 580,
    motion: { kind: 'tracks', tracks: { rotation: [0, 12, 0, -12, 0] } }
  },
  {
    id: 'loop-ref222', category: 'loop', name_zh: '晃动', name_en: 'Wobble',
    effect_id: '1644520', unit: 'block', duration_ms: 550,
    motion: { kind: 'tracks', tracks: { x: [0, -.019, .006, .016, 0], rotation: [0, -6, 3.2, -1.8, 0] } }
  },
  {
    id: 'loop-ref229', category: 'loop', name_zh: '超强晃动', name_en: 'Heavy wobble',
    effect_id: '1568854', unit: 'char', duration_ms: 650,
    motion: { kind: 'glyphs', stagger: .21, fitScale: 1.18, tracks: { y: [0, -.11, .12, -.14, 0], x: [0, -.14, .15, -.19, 0], scale: [1, 1.2, .76, 1.24, 1], skew: [0, 11, -10, 14, 0], blur: [.10, 0, 0, 0, .10] } }
  },
  {
    id: 'loop-ref232', category: 'loop', name_zh: '轻微跳动', name_en: 'Gentle bounce',
    effect_id: '1644525', unit: 'block', duration_ms: 615,
    motion: { kind: 'tracks', tracks: { y: [0, -.016, -.033, -.037, -.031, -.015, 0] } }
  },
  {
    id: 'loop-ref233', category: 'loop', name_zh: '钟摆', name_en: 'Pendulum',
    effect_id: '1644516', unit: 'block', duration_ms: 585,
    motion: { kind: 'tracks', tracks: { rotation: [0, 15, 0, -15, 0], origin: 'top' } }
  },
  {
    id: 'loop-ref236', category: 'loop', name_zh: '颤抖 III', name_en: 'Tremble III',
    effect_id: '1598082', unit: 'char', duration_ms: 405,
    motion: { kind: 'glyphs', stagger: .36, tracks: { x: [0, -.038, .045, -.039, .053, 0], y: [0, .022, -.043, .046, -.028, 0], skew: [0, -3.5, 4.1, -5.5, 4, 0], rotation: [0, 1.2, -2.2, 2.6, -1.5, 0] } }
  },
  {
    id: 'loop-ref243', category: 'loop', name_zh: '心跳', name_en: 'Heartbeat',
    effect_id: '10650869', unit: 'block', duration_ms: 645,
    motion: { kind: 'tracks', tracks: { scale: [1, 1.15, 1, 1.08, 1.012, 1, 1] } }
  },
  {
    id: 'loop-ref244', category: 'loop', name_zh: '悸动', name_en: 'Flutter',
    effect_id: '13139395', unit: 'char', duration_ms: 630,
    motion: { kind: 'glyphs', stagger: .43, tracks: { y: [0, -.14, -.038, .12, 0], rotation: [0, 6, 0, -6, 0] } }
  },
  {
    id: 'loop-ref266', category: 'loop', name_zh: '颤抖 II', name_en: 'Tremble II',
    effect_id: '1446098', unit: 'block', duration_ms: 350,
    motion: { kind: 'tracks', tracks: { x: [0, .008, -.010, .003, -.007, 0], y: [0, -.006, .010, -.004, .008, 0], rotation: [0, -.9, .8, -.8, .7, 0] } }
  },
  {
    id: 'loop-swing', category: 'loop', name_zh: '摇荡', name_en: 'Swing',
    effect_id: '1644523', unit: 'block', duration_ms: 590,
    motion: { kind: 'tracks', tracks: { x: [0, -.085, .023, .087, 0], y: [0, .046, .067, .024, 0], rotation: [0, -10, 3.1, -8, 0] } }
  },
  {
    id: 'loop-heavy-wobble-ii', category: 'loop', name_zh: '超强晃动 II', name_en: 'Heavy wobble II',
    effect_id: '1597286', unit: 'char', duration_ms: 520,
    motion: { kind: 'glyphs', stagger: .27, fitScale: 1.10, tracks: { x: [0, -.10, .09, -.08, 0], y: [0, .13, -.09, .16, 0], rotation: [0, 7.4, -5.1, 8.2, 0], scale: [1, 1.06, .94, 1.09, 1] } }
  },
  {
    id: 'loop-bounce', category: 'loop', name_zh: '跳动', name_en: 'Bounce',
    effect_id: '1644512', unit: 'block', duration_ms: 640,
    motion: { kind: 'tracks', tracks: { y: [0, -.048, -.103, -.125, -.103, -.048, 0] } }
  },
  {
    id: 'loop-tremble', category: 'loop', name_zh: '颤抖', name_en: 'Tremble',
    effect_id: '1644509', unit: 'block', duration_ms: 330,
    motion: { kind: 'tracks', tracks: { x: [0, -.007, .006, -.006, .004, 0], rotation: [0, 1.7, -.6, 1.1, -1.4, 0] } }
  },
  {
    id: 'loop-sway-i', category: 'loop', name_zh: '摇摆 I', name_en: 'Sway I',
    effect_id: '1520478', unit: 'block', duration_ms: 540,
    motion: { kind: 'tracks', tracks: { rotation: [-12, -22, 5, 18, -12], x: [0, -.034, .021, .037, 0], scale: [1, 1.03, .98, 1.02, 1] } }
  },
] as const satisfies readonly MotionPreset<BasicMotion>[]

const basicMotionById = new Map<string, MotionPreset<BasicMotion>>(
  BASIC_TEXT_ANIMATIONS.map(preset => [preset.id, preset])
)

export function getBasicMotion(id: string | undefined) {
  return id === undefined ? undefined : basicMotionById.get(id)
}
