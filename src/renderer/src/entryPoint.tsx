import '@ant-design/v5-patch-for-react-19'
import '@renderer/assets/styles/index.css'
import '@renderer/assets/styles/tailwind.css'

import { ConfigProvider } from 'antd'
import { createRoot } from 'react-dom/client'
import { installRendererHttpClient } from '../../http/installFetchInterceptor'
import { createRendererRootErrorHandlers } from '../../shared/rendererRootErrors'
import { IpcChannel } from '@shared/IpcChannel'
import { sendQueue } from '../../components/Chat/sendQueue'
import { loggerService } from './services/LoggerService'

installRendererHttpClient()

// document.documentElement.classList.add('tw-scope')
// document.body.classList.add('tw-scope')
// document.documentElement.classList.add('tw-root-scope')
// document.body.classList.add('tw-root-scope')

const logger = loggerService.withContext('RendererRoot')
const root = createRoot(
  document.getElementById('root') as HTMLElement,
  createRendererRootErrorHandlers(logger)
)
logger.info('Renderer root error handlers installed')
const view = new URLSearchParams(window.location.search).get('view')

if (!view && window.api?.getDataPathFromArgs) {
  // Handle old migration launch arguments once, even when legacy Chat is mounted.
  void window.api.getDataPathFromArgs().then(async target => {
    if (!target) return
    const { appDataPath } = await window.api.getAppInfo()
    const result = await window.api.copy(appDataPath, target)
    if (result.success === false) throw new Error(result.error)
  }).catch(error => {
    logger.error('App data migration failed', error)
    window.toast?.error?.(`复制数据失败：${error.message}`)
  })
}

window.ipc?.on(IpcChannel.App_DataRelocationStatus, state => sendQueue.setStorageWaiting(state !== 'idle'))
window.ipc?.on(IpcChannel.App_DataRelocationCheck, ({ id, phase }) => {
  if (phase !== 'probe') sendQueue.setStorageWaiting(true)
  window.ipc?.send(IpcChannel.App_DataRelocationAck, { id, ready: sendQueue.canRelocate(phase) })
})

async function bootstrap() {
  if (view === 'template-edit') {
    const { default: TemplateEditPage } = await import('../../page/TemplateEditPage/TemplateEditPage.jsx')
    document.title = '新模版'
    document.getElementById('spinner')?.remove()
    root.render(<TemplateEditPage />)
    return
  }

  if (view === 'vectcut-project-preview') {
    const { default: ProjectPreviewPage } = await import('../../page/ProjectPreviewPage/ProjectPreviewPage.jsx')
    document.title = '剪辑工程预览'
    document.getElementById('spinner')?.remove()
    root.render(<ProjectPreviewPage />)
    return
  }

  if (view === 'settings') {
    const { default: SettingPage } = await import('../../page/SettingPage/SettingPage.jsx');
    root.render(
      <ConfigProvider>
        <SettingPage />
      </ConfigProvider>
    );
    return
  }

  const { default: App } = await import('../../App.jsx')
  root.render(<App />)
}

void bootstrap().catch((error) => {
  logger.error('Renderer bootstrap failed', error)
  window.dispatchEvent(new CustomEvent('vectcut:startup-error', { detail: error }))
})
