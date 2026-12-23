import type { CSSProperties, ReactNode } from 'react'

export type PairSample = { p: number; uid: string; width: number; height: number }
export type PairPaint = { out?: CSSProperties; inc?: CSSProperties; overlay?: ReactNode; backdrop?: ReactNode }
export type PairRecipe = { english: string; tags: string[] } & ({ classic: true } | { paint: (sample: PairSample) => PairPaint })
