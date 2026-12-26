export const REFERENCE_PAGE_SIZE = 50
export const REFERENCE_RESOLVE_BATCH_SIZE = 64
export const REFERENCE_ANIMATIONS = ['in', 'out', 'loop', 'combo'] as const
export const REFERENCE_TRANSITION_GROUPS = ['basic', 'motion', 'mask', 'light', 'creative'] as const

export type ReferencePageRequest = {
  category: string
  query: string
  offset: number
  animation?: typeof REFERENCE_ANIMATIONS[number]
  transitionGroup?: typeof REFERENCE_TRANSITION_GROUPS[number]
}

export type ReferenceItem = {
  id: string
  name: string
  nameEn?: string
  tags?: string[]
  sheet?: string
  gif?: string
  image?: string
  font?: string
  smooth?: number
  brighten?: number
}

export type ReferencePage = { items: ReferenceItem[]; total: number }
export type ReferencePresetRef = { category: string; id: string }
export type ResolvedReferencePreset = { category: string } & ReferenceItem

// 非经典转场的 motion 默认是 dissolve。按配方的名称和标签判定，图形揭幕优先于伴随的旋转、平移。
function getTransitionGroup({ name, tags = [] }: ReferenceItem): typeof REFERENCE_TRANSITION_GROUPS[number] {
  const has = (...keys: string[]) => keys.some(key => tags.includes(key))
  if (/遮罩|分割|擦除|拉幕/.test(name) || has('遮罩', '分割', '擦除', '扇叶', 'mask', 'wipe', 'split', 'curtain', 'fan')) return 'mask'
  if (has('flash', 'glow', 'strobe', '光晕', '加亮')) return 'light'
  if (has('dissolve', '溶解', 'blur', '柔焦')) return 'basic'
  if (has('翻页', '纸张')) return 'creative'
  if (/拉伸|弹跳|压缩/.test(name) || has('push', 'zoom', 'spin', 'flip', 'whip', 'shake', '平移', '斜移', '缩放', '旋转', '透视')) return 'motion'
  return 'creative'
}

export function getReferenceCandidates<T extends ReferenceItem>(
  items: T[],
  { category, animation, transitionGroup }: Pick<ReferencePageRequest, 'category' | 'animation' | 'transitionGroup'>
): T[] {
  if ((category === 'textAnimation' || category === 'mediaAnimation') && animation) {
    return items.filter(item => item.tags?.includes(animation))
  }
  if (category === 'transition' && transitionGroup) {
    return items.filter(item => getTransitionGroup(item) === transitionGroup)
  }
  return items
}

export function filterReferenceItems<T extends ReferenceItem>(items: T[], query: string): T[] {
  const keyword = query.trim().toLowerCase()
  if (!keyword) return items
  return items.filter((item) => [item.name, item.nameEn, item.id, ...(item.tags || [])]
    .some((value) => value?.toLowerCase().includes(keyword)))
}

export function getReferencePage(items: ReferenceItem[], query: string, offset: number): ReferencePage {
  const matches = filterReferenceItems(items, query)
  return { items: matches.slice(offset, offset + REFERENCE_PAGE_SIZE), total: matches.length }
}
