// Measure the CSS baseline, not the ink bounds of a particular word.
export function textBaseline(element: HTMLElement): number {
  const computed = getComputedStyle(element)
  const probe = document.createElement('span')
  Object.assign(probe.style, {
    position: 'absolute', left: '-10000px', top: '0', visibility: 'hidden',
    display: 'inline-block', whiteSpace: 'nowrap', padding: '0', border: '0',
    fontFamily: computed.fontFamily, fontSize: computed.fontSize,
    fontWeight: computed.fontWeight, fontStyle: computed.fontStyle,
    lineHeight: computed.lineHeight
  })
  const marker = document.createElement('span')
  Object.assign(marker.style, { display: 'inline-block', width: '0', height: '0', verticalAlign: 'baseline' })
  probe.append(document.createTextNode('Hg'), marker)
  document.body.append(probe)
  const baseline = marker.getBoundingClientRect().top - probe.getBoundingClientRect().top
  probe.remove()
  return baseline + parseFloat(computed.paddingTop || '0') + parseFloat(computed.borderTopWidth || '0')
}

export function alignCaptionBaselines(root: HTMLElement): void {
  const cache = new Map<string, number>()
  const tokens = Array.from(root.querySelectorAll<HTMLElement>('span, div')).filter((element) =>
    Array.from(element.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()))
  for (const token of tokens) {
    const style = getComputedStyle(token)
    const key = [style.fontFamily, style.fontSize, style.fontWeight, style.fontStyle, style.lineHeight, style.paddingTop, style.borderTopWidth].join('|')
    let baseline = cache.get(key)
    if (baseline === undefined) { baseline = textBaseline(token); cache.set(key, baseline) }
    token.style.transformOrigin = `50% ${baseline}px`
    token.style.verticalAlign = 'baseline'
    const parent = token.parentElement
    // Do not rewrite absolute kinetic layouts, columns or whole-card positioning.
    if (parent && ['flex', 'inline-flex'].includes(getComputedStyle(parent).display)
      && getComputedStyle(parent).flexDirection === 'row'
      && tokens.filter((item) => item.parentElement === parent && getComputedStyle(item).position !== 'absolute').length > 1) {
      parent.style.alignItems = 'baseline'
    }
  }
}
