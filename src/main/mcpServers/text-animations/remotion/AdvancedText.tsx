import React from 'react'
import type { GraphicMotion } from '../catalog/advanced'
import { CodeText, LayoutText, LightText, OrbitText, OutlineText, ScatterText, TrailText } from './advanced-layout'
import type { GraphicContext } from './advanced-layout'
import { EnergyText, ParticleText, PropText } from './advanced-ornaments'
import { FoldText, GlitchText, TextureText } from './advanced-texture'

export function AdvancedText({ motion, ...context }: GraphicContext & { motion: GraphicMotion }) {
  switch (motion.kind) {
    case 'scatter': return <ScatterText {...context} motion={motion} />
    case 'orbit': return <OrbitText {...context} motion={motion} />
    case 'trail': return <TrailText {...context} motion={motion} />
    case 'light': return <LightText {...context} motion={motion} />
    case 'layout': return <LayoutText {...context} motion={motion} />
    case 'outline': return <OutlineText {...context} motion={motion} />
    case 'code': return <CodeText {...context} motion={motion} />
    case 'texture': return <TextureText {...context} motion={motion} />
    case 'glitch': return <GlitchText {...context} motion={motion} />
    case 'fold': return <FoldText {...context} motion={motion} />
    case 'particles': return <ParticleText {...context} motion={motion} />
    case 'prop': return <PropText {...context} motion={motion} />
    case 'energy': return <EnergyText {...context} motion={motion} />
  }
}
