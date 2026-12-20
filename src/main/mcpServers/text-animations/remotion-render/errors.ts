const encoderFailurePattern = /(Symbol not found|Library not loaded|image not found|dyld|SIGABRT)/i

/** True when a render error looks like the bundled native encoder refusing to load. */
export function isEncoderBinaryFailure(message: string): boolean {
  return encoderFailurePattern.test(message)
}
