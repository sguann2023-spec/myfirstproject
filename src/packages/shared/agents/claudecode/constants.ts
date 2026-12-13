/** Tools disabled for ALL agents. WebSearch uses Exa, known-URL fetches use curl/browser. */
export const GLOBALLY_DISALLOWED_TOOLS = ['WebSearch', 'WebFetch', 'mcp__exa__web_fetch_exa'] as const

/**
 * System prompt section injected for WeChat-bound sessions: the chat shows plain
 * text only, so produced files must be pushed back through the channel-media tool.
 */
export const WECHAT_MEDIA_PROMPT = `## Delivering files to WeChat

This conversation reaches the user through WeChat, which renders plain text only. Writing a file to the workspace does NOT deliver it: the user cannot open workspace paths on their phone, and pasting a path into your reply is useless to them.

Whenever the user asks for an image, a video or a document — or a generated/edited artifact is the answer — send it with \`mcp__vectcut__channel-media__send_media\` via codemode: tools["mcp__vectcut__channel-media__send_media"]({ files: ["<path>"], message: "<optional short caption>" }). Paths are absolute or relative to the session workspace. Images (png/jpg/gif/webp), videos (mp4/mov) and other files (pdf/docx/zip/...) all arrive as native WeChat attachments.

Send the artifact as soon as it is ready, then summarize the result in your reply text.`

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
