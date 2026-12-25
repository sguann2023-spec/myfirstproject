import type { ElectronAPI } from '@electron-toolkit/preload'

import type { WindowApiType } from './index'

/** you don't need to declare this in your code, it's automatically generated */
declare global {
  interface Window {
    electron: ElectronAPI
    api: WindowApiType
    ipc: {
      send: (channel: string, data?: any) => void
      invoke: (channel: string, data?: any) => Promise<any>
      on: (channel: string, func: (...args: any[]) => void) => () => void
    }
    shellAPI: {
      openFolder: (folderPath: string) => void
    }
    electronAPI: {
      customChatModels: WindowApiType['customChatModels']
      officialChatModels: WindowApiType['officialChatModels']
      openExternal: WindowApiType['openExternal']
      openDownloadDirectory: (directoryPath: string) => void
      startFileMonitor: (monitorData: any) => void
      onFileFound: (callback: (value: any) => void) => () => void
      removeFileFoundListener: (listener: (...args: any[]) => void) => void
      checkFileExistence: (fileInfo: any) => Promise<any>
      networkCheck: (payload?: { modelId?: string; accessToken?: string }) => Promise<import('../main/services/NetworkCheckService').NetworkCheckReport>
      path: {
        join: (...args: string[]) => string
      }
      cherryChatStream: {
        renameWorkspace: (payload: { source: string; name: string }) => Promise<any>
        createSession: (payload: any) => Promise<any>
        getSession: (sessionId: string) => Promise<any>
        getTokenStats: (sessionId: string) => Promise<import('../main/services/agents/services/SessionService').SessionTokenStatsResponse>
        getEditingMemory: (agentId: string, sessionId: string) => Promise<import('../main/services/agents/services/channels/sessionStreamIpc').EditingMemoryResponse>
        onEditingMemoryChanged: (callback: () => void) => () => void
        saveEditingMemory: (
          agentId: string,
          sessionId: string,
          text: string
        ) => Promise<import('../main/services/agents/services/channels/sessionStreamIpc').EditingMemorySaveResponse>
        updateSession: (payload: any) => Promise<any>
        deleteSession: (payload: { sessionId: string; agent_id?: string }) => Promise<any>
        listSessions: (payload?: any) => Promise<any>
        listMessages: (sessionId: string) => Promise<any>
        createMessage: (payload: any) => Promise<any>
        createDraftRequest: (payload: any) => Promise<any>
        createDraftModifyRequest: (payload: any) => Promise<any>
        createTextAddRequest: (payload: any) => Promise<any>
        createPresetAddRequest: (payload: any) => Promise<any>
        createAudioAddRequest: (payload: any) => Promise<any>
        createSpeechRequest: (payload: any) => Promise<any>
        createSeedAudioRequest: (payload: any) => Promise<any>
        createAiVideoRequest: (payload: any) => Promise<any>
        createDigitalHumanRequest: (payload: any) => Promise<any>
        createReversePromptRequest: (payload: any) => Promise<any>
        createSubtitleRecognitionRequest: (payload: any) => Promise<any>
        createDraftExportRequest: (payload: any) => Promise<any>
        createDraftDownloadRequest: (payload: any) => Promise<any>
        subscribe: (sessionId: string) => Promise<any>
        unsubscribe: (sessionId: string) => Promise<any>
        abort: (sessionId: string) => Promise<any>
        onChunk: (callback: (payload: any) => void) => () => void
        onQuestionRequest: (callback: (payload: any) => void) => () => void
        onQuestionResult: (callback: (payload: any) => void) => () => void
      }
      agentTools: {
        answerQuestion: (payload: {
          requestId: string
          updatedInput?: Record<string, unknown>
          message?: string
        }) => Promise<any>
      }
      agentSessionStream: WindowApiType['agentSessionStream']
      agentSessionStreamV1: WindowApiType['agentSessionStream']
      agentSessionStreamV2: WindowApiType['agentSessionStream']
      agentSkills: {
        list: (payload?: { agentId?: string }) => Promise<{ ok: boolean; skills: any[] }>
        listActive: (payload?: { agentId?: string }) => Promise<{ ok: boolean; skills: any[] }>
        listLocal: (payload: { workdir: string }) => Promise<{ ok: boolean; skills: any[] }>
        seedWorkspace: (payload: { workspace: string }) => Promise<{ ok: boolean; error?: any }>
        runExample: (payload: { skillPath: string }) => Promise<{ ok: boolean; error?: any; stdout?: string; stderr?: string }>
        subscribeChanges: (payload?: { agentId?: string }) => Promise<any>
        unsubscribeChanges: (payload?: { agentId?: string }) => Promise<any>
        onChanged: (callback: (payload: any) => void) => () => void
        toggle: (payload: { agentId?: string; skillId: string; isEnabled: boolean }) => Promise<any>
        installFromDirectory: (payload: {
          agentId?: string
          directoryPath: string
          isEnabled?: boolean
          remoteId?: string | null
          remoteName?: string | null
          folderName?: string | null
          source?: string
          sourceUrl?: string | null
          iconUrl?: string | null
          previewVideoUrl?: string | null
        }) => Promise<any>
        installFromRemotePackage: (payload: {
          packageUrl: string
          remoteId: string
          remoteName?: string | null
          folderName?: string | null
          iconUrl?: string | null
          previewVideoUrl?: string | null
          sourceUrl?: string | null
        }) => Promise<any>
        copyDirectoryToWorkspace: (payload: {
          agentId?: string
          directoryPath: string
          workspace: string
          sourceSubdir?: string
          targetRelativePath?: string
          excludeSubdirs?: string[]
        }) => Promise<any>
        uninstall: (payload: { skillId: string }) => Promise<any>
        rescan: (payload?: { agentId?: string }) => Promise<{ ok: boolean; skills: any[] }>
        run: (payload: { skillName: string; args?: string[]; envVars?: Record<string, string> }) => Promise<any>
      }
      imageGeneration: {
        getModelList: () => Promise<any>
        getCapabilities: (filters?: {
          model?: string
          tier?: string
          ratio?: string
          includePrices?: boolean
        }) => Promise<any>
      }
      videoGeneration: {
        getModelList: () => Promise<any>
        getCapabilities: (filters?: {
          model?: string
          tier?: string
          ratio?: string
          includePrices?: boolean
        }) => Promise<any>
      }
    }
  }
}
