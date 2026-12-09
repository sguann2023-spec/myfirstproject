import Store from 'electron-store'

let sharedStore: Store | undefined

// Share configuration access only; MCP transports and session state stay isolated.
export function getVectcutStore(): Store {
  if (!sharedStore) {
    sharedStore = new Store({ name: 'vectcut' })
  }
  return sharedStore
}
