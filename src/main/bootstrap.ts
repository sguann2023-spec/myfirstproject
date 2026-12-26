import { app } from 'electron'

import { initAppDataDir } from './utils/init'

const relocatedUserData = process.argv.find(arg => arg.startsWith('--relocated-user-data='))?.slice('--relocated-user-data='.length)
if (relocatedUserData && !app.isPackaged) {
  app.setPath('userData', relocatedUserData)
} else if (app.isPackaged) {
  initAppDataDir()
}
