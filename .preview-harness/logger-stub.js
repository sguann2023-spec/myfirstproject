export const loggerService = {
  withContext: (name) => ({
    info: (...args) => console.log('LOG', name, ...args),
    warn: (...args) => console.log('LOG-WARN', name, ...args),
    error: (...args) => console.log('LOG-ERROR', name, ...args),
    debug: () => undefined
  })
}
export default loggerService