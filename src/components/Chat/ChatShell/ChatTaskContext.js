import React from 'react';

// Tasks launched by tools use the same visible conversation as the chat composer.
/** @type {React.Context<{
 * send: ((prompt: string, options: Record<string, unknown>) => boolean) | null,
 * running: boolean,
 * openSubtitleStoryboard: ((filePath: string) => void) | null,
 * openAttachmentPreview: ((preview: Record<string, unknown>) => void) | null,
 * openFilePath: ((path: string) => void) | null,
 * openArtifactById: ((id: string) => void) | null,
 * openWebUrl: ((url: string, title?: string) => void) | null,
 * workspacePath: string | null
 * }>} */
export const ChatTaskContext = React.createContext({
  send: null,
  running: false,
  openSubtitleStoryboard: null,
  openWebUrl: null,
  openFilePath: null,
  openArtifactById: null,
  openAttachmentPreview: null,
  workspacePath: null
});
