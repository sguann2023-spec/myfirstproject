import React, { useId } from 'react'
import type { CSSProperties } from 'react'
import { overlay, turn } from './advanced-layout'
import type { GraphicProps } from './advanced-layout'

export function FlameText({ lines, motion, size, progress, amount }: GraphicProps<'energy'>) {
  const filterId = `flame-${useId().replace(/[^\w-]/g, '')}`
  const extent = size * motion.size
  const gradientPeriod = 135
  const drift = gradientPeriod * progress
  const colors = [...motion.colors, motion.colors[0]]
  const stops = colors.map((color, index) => `${color} ${drift + gradientPeriod * index / motion.colors.length}%`)
  const coloredGlyphs: CSSProperties = {
    ...overlay, color: 'transparent', WebkitTextStroke: '0', textShadow: 'none',
    backgroundImage: `repeating-linear-gradient(59deg, ${stops.join(', ')})`, backgroundClip: 'text'
  }

  // Crossfade two rising noise fields so each can wrap while its weight is zero.
  const secondProgress = (progress + .5) % 1
  const firstWeight = (1 - Math.cos(progress * turn)) * .5

  return <>
    <svg width={0} height={0} aria-hidden style={{ position: 'absolute' }}>
      <defs>
        <filter id={`${filterId}-rim`} x="-25%" y="-30%" width="150%" height="160%" colorInterpolationFilters="sRGB">
          <feMorphology operator="dilate" radius={extent * .079} />
          <feGaussianBlur stdDeviation={extent * .009} />
        </filter>
        <filter id={filterId} x="-25%" y="-75%" width="150%" height="280%" colorInterpolationFilters="sRGB">
          <feMorphology in="SourceGraphic" operator="dilate" radius={`${extent * .12} ${extent * .045}`} result="base" />
          <feTurbulence type="fractalNoise" baseFrequency={`${1.72 / size} ${1.25 / size}`} numOctaves={2} seed={motion.seed} result="noise" />
          <feOffset in="noise" dx={extent * .28 * progress} dy={-extent * 1.3 * progress} result="flow" />
          <feOffset in="noise" dx={extent * .28 * secondProgress} dy={-extent * 1.3 * secondProgress} result="nextFlow" />
          <feComposite in="flow" in2="nextFlow" operator="arithmetic" k2={firstWeight} k3={1 - firstWeight} />
          <feColorMatrix type="matrix" values=".65 0 0 0 .175 0 3.4 0 0 -1.2 0 0 1 0 0 0 0 0 1 0" result="warp" />
          <feDisplacementMap in="base" in2="warp" scale={extent * .73} xChannelSelector="R" yChannelSelector="G" />
          <feOffset dy={-extent * .16} />
          <feGaussianBlur stdDeviation={extent * .030} />
        </filter>
      </defs>
    </svg>
    {lines.map((line, index) => {
      const text = line.join('')
      return <div key={index} style={{ minHeight: '1.15em' }}>
        <span style={{ position: 'relative', display: 'inline-block' }}>
          {!!text.trim() && <>
            <span aria-hidden style={{ ...overlay, opacity: .83 * amount, clipPath: 'inset(-.85em -.4em 49% -.4em)' }}>
              <span style={{ ...coloredGlyphs, filter: `url(#${filterId})` }}>{text}</span>
            </span>
            <span aria-hidden style={{ ...coloredGlyphs, opacity: amount, filter: `url(#${filterId}-rim)` }}>{text}</span>
          </>}
          <span style={{ position: 'relative' }}>{text}</span>
        </span>
      </div>
    })}
  </>
}
