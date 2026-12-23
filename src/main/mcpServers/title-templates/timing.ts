export const clamp = (p: number) => Math.max(0, Math.min(1, p))
/** Piecewise linear tracks in frames of the 30 fps reference, not project frames. */
export function track(f: number, ...keys: number[]) {
  if (f <= keys[0]) return keys[1]
  for (let i = 2; i < keys.length; i += 2) {
    if (f <= keys[i]) return keys[i - 1] + (keys[i + 1] - keys[i - 1]) * (f - keys[i - 2]) / (keys[i] - keys[i - 2])
  }
  return keys[keys.length - 1]
}
