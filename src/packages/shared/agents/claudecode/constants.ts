/** Tools disabled for ALL agents. WebSearch uses Exa, known-URL fetches use curl/browser. */
export const GLOBALLY_DISALLOWED_TOOLS = ['WebSearch', 'WebFetch', 'mcp__exa__web_fetch_exa'] as const

/** System prompt section for delivering local files in WeChat-bound sessions. */
export const WECHAT_MEDIA_PROMPT = `## Delivering files to WeChat

Regular replies are text. WeChat also supports native attachments through \`mcp__vectcut__channel-media__send_media\`: images (PNG/JPG/GIF/WebP), videos (MP4/MOV), and file attachments including audio (MP3/WAV), documents and archives. Writing or registering a file, or pasting its local path, does NOT deliver it to the user's phone.

When the user asks for a file or a generated/edited artifact is the answer, send it as soon as it is ready. In codemode, return and await the tool result: \`return await tools["mcp__vectcut__channel-media__send_media"]({ files: ["<path>"] })\`. Use an absolute path or a path relative to the session workspace.

Say the attachment was sent only after the tool succeeds. If it fails, report the actual error instead of assuming WeChat does not support that file type.`

/** Tools disabled when Soul Mode is active (not suited for autonomous operation) */
export const SOUL_MODE_DISALLOWED_TOOLS = [
  'CronCreate',
  'CronDelete',
  'CronList',
  // 'TodoWrite',
  // 'AskUserQuestion',
  // 'EnterPlanMode',
  // 'ExitPlanMode',
  // 'EnterWorktree',
  // 'NotebookEdit'
] as const
