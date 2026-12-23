// Remotion sets the emulated viewport, but a full headless Chrome can still
// repeat its top rows below the native window (observed at row 413). Leave
// room for browser chrome; the composition still sets the exact output size.
exports.captureWindow = (width, height) => ({
  flags: { 'window-size': `${Math.max(960, width)},${Math.max(720, height + 170)}` }
})
