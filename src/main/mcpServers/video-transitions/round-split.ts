// Measured per frame in a 24-frame cut. The disc and the reflected background
// change pictures at the cut, with different easing on either side.
const outgoing = [
  [0, 0], [1, 1], [5, 5], [11, 12], [23, 23], [40, 40], [67, 67], [112, 114], [180, 180]
]
const incoming = [
  [-123, -153], [-77, -111], [-50, -78], [-32, -53], [-20, -34], [-11, -20], [-5, -10], [-2, -3], [0, 0]
]

export function roundSplitMotion(progress: number): [number, number] {
  const frame = 24 * progress - 12.5
  const keys = frame < 0 ? outgoing : incoming
  const t = Math.max(0, Math.min(8, frame < 0 ? frame + 8 : frame))
  const i = Math.min(7, Math.floor(t))
  const interpolate = (col: number) => keys[i][col] + (keys[i + 1][col] - keys[i][col]) * (t - i)
  return [interpolate(0), interpolate(1) / 360]
}
