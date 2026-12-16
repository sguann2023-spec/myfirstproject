import { createRoot } from 'react-dom/client'

import { installPreviewApi } from './api'
import { installPreviewModules } from './moduleRegistry'
import PreviewApp from './PreviewApp'

installPreviewModules()
installPreviewApi()

createRoot(document.getElementById('root') as HTMLElement).render(<PreviewApp />)
