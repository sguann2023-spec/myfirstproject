// Center displacement and directional shutter span, measured on the 180×320
// reference from frame -10 to +10. Interpolate for arbitrary cut durations.
const samples = [
  [0, 0, 0, 0], [-.17, .57, .33, .87], [-.54, 1.38, .22, -.47], [-1.14, 3.27, .29, -1.81],
  [-2.08, 6.03, .58, .53], [-3.21, 11.26, 1.02, 1.4], [-3.69, 19.31, 2.25, 3.5], [-2.02, 30.17, 4.11, 6.24],
  [5.18, 40.88, 7.39, 9.4], [15.91, 32.22, 13.53, 13.37], [19.67, 11.33, 17.77, 15.18], [13.03, -9.06, 21.15, 10.94],
  [-3.49, -16.92, 20.4, -3.5], [-19.53, -15.25, 10.21, -12.81], [-15.92, -6.55, 2.9, -10.16], [-8.41, 1.27, .66, -5.91],
  [-1.76, 5.39, .37, -2.48], [2.28, 4.84, -.14, -.24], [0, 2.51, -.05, .96], [-1.12, .11, -.2, -.21], [0, 0, 0, 0]
]

export function vibrationMotion(progress: number): [number, number, number, number] {
  const t = Math.max(0, Math.min(samples.length - 1, 24 * progress - 2.5))
  const i = Math.min(samples.length - 2, Math.floor(t))
  const value = (k: number) => samples[i][k] + (samples[i + 1][k] - samples[i][k]) * (t - i)
  return [value(0) / 180, value(1) / 320, value(2) / 180, value(3) / 320]
}
