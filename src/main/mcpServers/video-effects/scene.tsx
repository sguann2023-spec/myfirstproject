import type { ReactNode } from 'react'

import type { SceneMotion } from './model'
import { FILL, fract, indices, noise, wave, type EffectSample } from './visual'

type SceneSample = EffectSample<SceneMotion>
type MediaFilter = { css: string; definition?: ReactNode }

// Inline SVG maps sample the wrapper's SourceGraphic; they contain no footage or external resource.
function mapImage(width: number, height: number, content: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function displacement({ uid, width, height }: SceneSample, map: string, scale: number, blur = 0): MediaFilter {
  return {
    css: `url(#${uid})`,
    definition: <filter id={uid} filterUnits="userSpaceOnUse" x={0} y={0} width={width} height={height} colorInterpolationFilters="sRGB">
      {blur > 0 && <feGaussianBlur in="SourceGraphic" stdDeviation={blur} edgeMode="duplicate" result="presampled" />}
      <feImage href={map} x={0} y={0} width={width} height={height} preserveAspectRatio="none" result="offsets" />
      <feDisplacementMap in={blur > 0 ? 'presampled' : 'SourceGraphic'} in2="offsets" scale={scale} xChannelSelector="R" yChannelSelector="G" />
    </filter>
  }
}

function mosaicFilter(sample: SceneSample) {
  const { width, height, strength } = sample
  const size = 1 + Math.min(width, height) * 0.054 * strength
  const cellX = width / Math.max(1, Math.round(width / size))
  const cellY = height / Math.max(1, Math.round(height / size))
  // The two ramps are averaged in the map. Each resulting channel steers samples to the cell center.
  const scale = 2 * Math.max(cellX, cellY)
  const color = (axis: 'x' | 'y', cell: number, sign: number) => {
    const channel = Math.round(127 + sign * 255 * cell / scale)
    return axis === 'x' ? `rgb(${channel},128,0)` : `rgb(128,${channel},0)`
  }
  const ramp = (axis: 'x' | 'y', cell: number) => `<linearGradient id="${axis}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${axis === 'x' ? cell : 0}" y2="${axis === 'y' ? cell : 0}" spreadMethod="repeat"><stop offset="0" stop-color="${color(axis, cell, 1)}"/><stop offset="1" stop-color="${color(axis, cell, -1)}"/></linearGradient>`
  const map = mapImage(width, height, `<defs>${ramp('x', cellX)}${ramp('y', cellY)}</defs><rect width="100%" height="100%" fill="url(#x)"/><rect width="100%" height="100%" fill="url(#y)" opacity="0.5"/>`)
  return displacement(sample, map, scale, Math.max(0, (size - 2) * 0.16))
}

function tapeSlip(time: number) {
  // Short, sparse tracking errors. No rapid full-screen brightness or color changes.
  const cycle = Math.floor(time / 1.45)
  const phase = fract(time / 1.45) * 1.45 - (0.19 + 0.52 * noise(cycle, 2))
  const pulse = phase >= 0 && phase < 0.34 ? Math.sin(Math.PI * phase / 0.34) ** 1.5 : 0
  return { cycle, pulse }
}

function tearBands(cycle: number) {
  return indices(5).map((i) => ({
    top: (i + 0.08 + noise(cycle, 10 + i) * 0.5) / 5,
    height: 0.004 + noise(cycle, 20 + i) * 0.036,
    shift: (noise(cycle, 30 + i) - 0.5) * 1.9
  }))
}

export function sceneMediaFilter(sample: SceneSample): MediaFilter | null {
  const { kind, strength: s, time: t, width, height } = sample
  switch (kind) {
    case 'mono':
      return { css: `grayscale(${s}) contrast(${1 + 0.13 * s})` }
    case 'film':
      return { css: `saturate(${1 - 0.5 * s}) sepia(${0.34 * s}) contrast(${1 + 0.12 * s}) brightness(${1 - s * (0.05 + 0.021 * wave(t, 1.6) + 0.013 * wave(t, 2.3, 0.2))})` }
    case 'mosaic':
      return mosaicFilter(sample)
    case 'glitch': {
      const { cycle, pulse } = tapeSlip(t)
      if (pulse < 0.02) return null
      const scale = width * 0.041 * s * pulse
      const strips = tearBands(cycle).map(({ top, height: bandHeight, shift }) =>
        `<rect x="0" y="${top * height}" width="${width}" height="${bandHeight * height}" fill="rgb(${Math.round(128 + 127 * shift)},128,0)"/>`
      ).join('')
      const map = mapImage(width, height, `<rect width="100%" height="100%" fill="rgb(128,128,0)"/>${strips}`)
      return displacement(sample, map, scale)
    }
    default:
      return null
  }
}

function Canvas({ width, height, children }: Pick<SceneSample, 'width' | 'height'> & { children: ReactNode }) {
  return <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} style={FILL}>{children}</svg>
}

const timecode = (seconds: number) => {
  const total = Math.floor(seconds)
  return [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60].map((unit) => String(unit).padStart(2, '0')).join(':')
}

function RecordOverlay({ width, height, strength, time }: SceneSample) {
  const unit = Math.min(width, height) / 100
  const x = width * 0.06
  const y = height * 0.076
  const leg = 5 * unit
  const corners = `M${x + leg} ${y}H${x}v${leg} M${width - x - leg} ${y}h${leg}v${leg} M${x} ${height - y - leg}v${leg}h${leg} M${width - x} ${height - y - leg}v${leg}h${-leg}`
  return <Canvas width={width} height={height}>
    <g opacity={strength} style={{ filter: `drop-shadow(0 ${0.19 * unit}px ${0.32 * unit}px #1119)` }}>
      <path d={corners} stroke="#f4f7fa" strokeWidth={0.32 * unit} fill="none" />
      <g transform={`translate(${x + 3 * unit} ${y + 4.8 * unit})`}>
        <circle r={0.69 * unit} fill="#ff393f" opacity={0.67 + 0.33 * wave(time, 1)} />
        <text x={1.7 * unit} y={0.79 * unit} fill="#fcfcff" fontFamily="monospace" fontSize={2.36 * unit} fontWeight="bold" letterSpacing={0.14 * unit}>REC</text>
      </g>
      <path d={`M${width / 2 - 1.8 * unit} ${height / 2}h${3.6 * unit} m${-1.8 * unit} ${-1.8 * unit}v${3.6 * unit}`} stroke="#f5f8fc" strokeWidth={0.16 * unit} opacity={0.66} />
      <g transform={`translate(${width - x - 8 * unit} ${y + 3.55 * unit})`} stroke="#f4f7fa" strokeWidth={0.2 * unit}>
        <rect width={4.5 * unit} height={2.35 * unit} rx={0.28 * unit} fill="none" />
        <path d={`M${4.72 * unit} ${0.68 * unit}v${0.99 * unit}`} />
        <rect x={0.42 * unit} y={0.43 * unit} width={2.8 * unit} height={1.49 * unit} fill="#f4f7fa" stroke="none" />
      </g>
      <text x={width - x - 3 * unit} y={height - y - 3.4 * unit} textAnchor="end" fill="#fcfcff" fontFamily="monospace" fontSize={2.15 * unit}>{timecode(time)}</text>
    </g>
  </Canvas>
}

function FilmOverlay({ uid, width, height, strength: s, time }: SceneSample) {
  const unit = Math.min(width, height) / 100
  const tick = Math.floor(time * 12)
  const gate = 1.5 * unit
  const radius = 2.8 * unit
  const right = width - gate
  const bottom = height - gate
  const top = gate + 0.18 * unit * wave(time, 1.7)
  const aperture = `M${gate + radius} ${top}H${right - radius}Q${right} ${top} ${right} ${top + radius}V${bottom - radius}Q${right} ${bottom} ${right - radius} ${bottom}H${gate + radius}Q${gate} ${bottom} ${gate} ${bottom - radius}V${top + radius}Q${gate} ${top} ${gate + radius} ${top}Z`
  return <Canvas width={width} height={height}>
    <defs>
      <filter id={`${uid}-grain`} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.74" numOctaves={2} seed={1 + tick % 997} />
      </filter>
      <radialGradient id={`${uid}-shade`}>
        <stop offset="58%" stopColor="#210e09" stopOpacity={0} />
        <stop offset="100%" stopColor="#210e09" stopOpacity={0.36} />
      </radialGradient>
    </defs>
    <rect width={width} height={height} fill={`url(#${uid}-shade)`} opacity={s} />
    <rect width={width} height={height} filter={`url(#${uid}-grain)`} opacity={s * 0.24} style={{ mixBlendMode: 'soft-light' }} />
    <g opacity={s}>
      {indices(14).map((i) => {
        const seed = i + tick * 17
        return <ellipse key={i} cx={width * noise(seed, 40)} cy={height * noise(seed, 41)} rx={unit * (0.025 + 0.11 * noise(seed, 42))} ry={unit * (0.025 + 0.065 * noise(seed, 43))} fill={noise(seed, 44) > 0.55 ? '#ffebbd' : '#352722'} opacity={0.13 + 0.33 * noise(seed, 45)} />
      })}
      {indices(3).map((i) => {
        const reel = Math.floor(time * 2) * 3 + i
        const x = width * noise(reel, 51) + 0.23 * unit * wave(time, 2.4, i * 0.31)
        const y = height * noise(reel, 52)
        return <path key={i} d={`M${x} ${y}l${0.09 * unit} ${height * (0.36 + noise(reel, 53) * 0.58)}`} stroke={i === 0 ? '#382c25' : '#f6dcb3'} strokeWidth={0.066 * unit} opacity={0.14 + 0.13 * noise(reel, 50)} />
      })}
      <path d={`M0 0H${width}V${height}H0Z ${aperture}`} fill="#140f0f" fillRule="evenodd" />
      <path d={aperture} fill="none" stroke="#c58d54" strokeWidth={0.09 * unit} opacity={0.34} />
    </g>
  </Canvas>
}

function WeatherOverlay({ kind, uid, width, height, strength: s, time }: SceneSample) {
  const rain = kind === 'rain'
  const unit = Math.min(width, height) / 100
  const count = Math.round((rain ? 140 : 108) * (0.45 + 0.55 * s))
  return <Canvas width={width} height={height}>
    <defs>
      <linearGradient id={`${uid}-streak`} x1="0" y1="0" x2="0.2" y2="1">
        <stop stopColor="#c7def7" stopOpacity={0.07} />
        <stop offset="78%" stopColor="#deefff" stopOpacity={0.9} />
        <stop offset="100%" stopColor="#d5e6fa" stopOpacity={0.24} />
      </linearGradient>
    </defs>
    <rect width={width} height={height} fill={rain ? '#456780' : '#bdcee0'} opacity={(rain ? 0.12 : 0.075) * s} />
    {indices(count).map((i) => {
      const depth = noise(i, 63)
      const speed = rain ? 0.83 + 1.25 * depth : 0.035 + 0.12 * depth
      const drift = rain ? 0.20 * speed * height / width : 0.023 * Math.cos(i) + depth * 0.022
      const sway = rain ? 0 : (0.014 + depth * 0.02) * wave(time, 0.2 + depth * 0.22, noise(i, 64))
      const x = width * (fract(noise(i, 60) + time * drift + sway) * 1.16 - 0.08)
      const y = height * (fract(noise(i, 61) + time * speed) * 1.19 - 0.095)
      if (rain) {
        const length = (1.2 + depth * 5.4) * unit
        return <path key={i} d={`M${x} ${y}l${length * 0.2} ${length}`} stroke={`url(#${uid}-streak)`} strokeWidth={(0.043 + depth * 0.18) * unit} opacity={(0.21 + depth * 0.53) * s} />
      }
      const radius = (0.076 + 0.49 * depth ** 2.1) * unit
      const alpha = (0.32 + 0.48 * depth) * s
      return depth > 0.8
        ? <g key={i} opacity={alpha}><circle cx={x} cy={y} r={radius * 1.7} fill="#dbe9f7" opacity={0.24} /><circle cx={x} cy={y} r={radius} fill="#fcfdff" /></g>
        : <circle key={i} cx={x} cy={y} r={radius} opacity={alpha} fill="#f2f7ff" />
    })}
  </Canvas>
}

export function SceneOverlay(sample: SceneSample) {
  const { kind, strength: s, time: t, width, height } = sample
  const unit = Math.min(width, height) / 100
  switch (kind) {
    case 'rec':
      return <RecordOverlay {...sample} />
    case 'film':
      return <FilmOverlay {...sample} />
    case 'rain':
    case 'snow':
      return <WeatherOverlay {...sample} />
    case 'leak': {
      const x = 5 + 11 * wave(t, 0.24)
      const y = 60 + 22 * wave(t, 0.31, 0.19)
      return <div style={{ ...FILL, background: `radial-gradient(ellipse at ${x}% ${y}%, #ffda8cbd 0%, #ff782776 16%, #ee211752 34%, transparent 65%), radial-gradient(ellipse at 95% 3%, #f138571f, transparent 47%)`, mixBlendMode: 'screen', opacity: s * (0.69 + 0.23 * wave(t, 0.52, 0.12)) }} />
    }
    case 'scan': {
      const spacing = Math.max(2, 0.42 * unit)
      return <div style={{ ...FILL, background: `repeating-linear-gradient(to bottom, #0b1a2f80 0, #0b1a2f80 ${spacing * 0.32}px, transparent ${spacing * 0.55}px, transparent ${spacing}px), linear-gradient(to bottom, transparent 45%, #bbe2ff4d 50%, #283a5340 51%, transparent 60%)`, backgroundSize: '100% 100%, 100% 32%', backgroundRepeat: 'repeat, no-repeat', backgroundPosition: `0 0, 0 ${fract(t * 0.42) * 145 - 22.5}%`, opacity: s * 0.58 }} />
    }
    case 'glitch': {
      const { cycle, pulse } = tapeSlip(t)
      if (pulse < 0.02) return null
      return <Canvas width={width} height={height}>
        {tearBands(cycle).map((band, i) => {
          const x = noise(cycle, 90 + i) * width * 0.42
          const y = band.top * height
          const length = width * (0.26 + noise(cycle, 95 + i) * 0.6)
          return <g key={i} opacity={pulse * s * 0.32}>
            <rect x={x} y={y} width={length} height={0.25 * unit} fill="#72dedb" />
            <rect x={x + band.shift * 1.8 * unit} y={y + 0.28 * unit} width={length * 0.75} height={0.2 * unit} fill="#e981ae" />
          </g>
        })}
      </Canvas>
    }
    case 'letterbox': {
      const bar = Math.min(17, Math.max(6, (1 - width / height / 2.39) * 50)) * s
      return <>
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: `${bar}%`, background: '#050505' }} />
        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: `${bar}%`, background: '#050505' }} />
      </>
    }
    case 'light': {
      const x = 19 + 10 * wave(t, 0.19)
      const angle = 108 + 8 * wave(t, 0.23)
      return <div style={{
        ...FILL,
        background: `conic-gradient(from ${angle}deg at ${x}% -11%, transparent 0deg, #fff4d730 11deg, #fff3cf0c 17deg, #e2ebff50 21deg, transparent 30deg, #fff6dc33 42deg, transparent 60deg), radial-gradient(ellipse 48% 64% at ${x}% 7%, #fff0c77c, #e6eafb25 46%, transparent 83%)`,
        maskImage: 'linear-gradient(to bottom, #000 12%, #0009 52%, transparent 96%)',
        mixBlendMode: 'screen',
        opacity: s * (0.76 + 0.15 * wave(t, 0.43))
      }} />
    }
    case 'vignette':
      return <div style={{ ...FILL, background: 'radial-gradient(ellipse at center, transparent 40%, #0c0a127a 78%, #09070ee8 100%)', opacity: s }} />
    default:
      return null
  }
}
