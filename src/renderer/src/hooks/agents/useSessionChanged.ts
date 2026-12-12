import store, { useAppDispatch } from '@renderer/store'
import { newMessagesActions } from '@renderer/store/newMessage'
import { loadTopicMessagesThunk } from '@renderer/store/thunk/messageThunk'
import { buildAgentSessionTopicId } from '@renderer/utils/agentSession'
import { useEffect } from 'react'
import { loggerService } from '@logger'

const logger = loggerService.withContext('useSessionChanged')

export function useSessionChanged(agentId: string | undefined, mutate: () => void) {
  const dispatch = useAppDispatch()

  useEffect(() => {
    if (!agentId) return
    const cleanup = window.api.agentSessionStream.onSessionChanged((data) => {
      if (data.reason === 'token-stats' || data.reason === 'turn-started') return
      if (data.agentId === agentId) {
        mutate()
        const topicId = buildAgentSessionTopicId(data.sessionId)
        // Show fulfilled indicator (green dot) on the session item
        dispatch(
          newMessagesActions.setTopicFulfilled({
            topicId,
            fulfilled: true
          })
        )
        // Only force-reload from DB when the exchange was persisted headlessly
        // (i.e. the renderer was NOT streaming in real-time). When the renderer
        // was watching, it already has the rich data in Redux via BlockManager,
        // and force-reloading here would race with its fire-and-forget DB writes.
        if (data.headless) {
          const currentTopicId = store.getState().messages.currentTopicId
          logger.info('Headless session change received, force reloading topic from DB', {
            topicId,
            currentTopicId
          })
          void dispatch(loadTopicMessagesThunk(topicId, true))
        }
      }
    })
    return cleanup
  }, [agentId, dispatch, mutate])
}
