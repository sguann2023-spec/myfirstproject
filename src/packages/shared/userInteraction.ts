export const USER_INTERACTION_SERVER = 'user-interaction'
export const USER_INTERACTION_TOOL = 'AskUserQuestion'
export const isAskUserQuestionTool = (name: unknown): boolean => typeof name === 'string' && [
  'AskUserQuestion', 'builtin_AskUserQuestion',
  'mcp__user-interaction__AskUserQuestion',
  'mcp__vectcut__user-interaction__AskUserQuestion'
].includes(name)
export const USER_INTERACTION_GUIDANCE = 'When a user decision or local file input is needed, use codemode: searchTools("user-interaction AskUserQuestion"), describeTool("mcp__vectcut__user-interaction__AskUserQuestion"), then tools["mcp__vectcut__user-interaction__AskUserQuestion"]({...args}) and wait for the answer. Its on-demand schema supports choices, text, uploads, groups and conditional inputs. For video model choice pass only { videoModelPicker: { mode, duration, realPersonReference } }, always including mode (reference when a reference video is used, since that bills the reference seconds at its own unit price): the app builds the full picker card (every eligible model, per-tier prices, sample previews, then a resolution tier page) itself, so never compose model or resolution options yourself.'
export const WECHAT_INTERACTION_GUIDANCE = 'This session talks to the user through WeChat, which delivers plain text only: AskUserQuestion is disabled here and any call to it is denied. Never call it, and never wait for a card answer. Ask the user directly in your reply text instead: one question at a time, numbered options when there are choices, then stop and wait for their next WeChat message. When you need a file, image or video, ask them to send it in the chat; attachments arrive as workspace paths in their next message.'
const fields = {
  id: { type: 'string' }, required: { type: 'boolean' }, placeholder: { type: 'string' },
  multiline: { type: 'boolean' }, minLength: { type: 'integer', minimum: 0 }, maxLength: { type: 'integer', minimum: 0 },
  minFiles: { type: 'integer', minimum: 0 }, maxFiles: { type: 'integer', minimum: 0 },
  extensions: { type: 'array', items: { type: 'string' } }
}
const option = { type: 'object', properties: {
  id: fields.id, label: { type: 'string' }, description: { type: 'string' },
  video: { type: 'string', description: 'Absolute local path or https URL of a short sample video previewing this option (e.g. a per-model sample or a prior generated output). Rendered as an inline hover-to-play thumbnail; clicking opens a large preview so the user can judge visual quality.' },
  input: { type: 'object', properties: { ...fields, type: { enum: ['text', 'upload'] }, label: { type: 'string' } }, required: ['type'] }
}, required: ['label'] }
export const USER_INTERACTION_SCHEMA = {
  type: 'object' as const,
  properties: {
    question: { type: 'string', description: 'Compact single text question; alternatively supply questions.' },
    videoModelPicker: { type: 'object', description: 'Compact video-model picker: the app builds the full choice card itself (every eligible model, per-resolution prices, sample previews, then a resolution tier page) from live capabilities. Pass generation settings only; never compose model or resolution options yourself. mode is a generation_modes value (e.g. text_to_video, first_frame, reference) and is REQUIRED because prices and the billing note depend on it: pass reference whenever a reference video is used, since reference generation bills the reference clip\'s seconds too at its own unit price. duration in seconds; resolution a tier like 1080P (matched case-insensitively) and only when the user already named one, otherwise omit it so the card asks; realPersonReference=true excludes models that cannot preserve a real person\'s likeness. When the input or output involves real faces/portraits, set realPersonReference=true and recommend happywan / happywan-prime first via question. Optional question overrides the card title.', properties: {
      mode: { type: 'string' }, duration: { type: 'integer', minimum: 1 }, resolution: { type: 'string' },
      ratio: { type: 'string' }, realPersonReference: { type: 'boolean' }, question: { type: 'string' }
    } },
    questions: { type: 'array', minItems: 1, items: { type: 'object', properties: {
      ...fields,
      question: { type: 'string', description: 'Full question text shown to the user. Every question needs it; when omitted the app falls back to title, then to the top-level question for a single-question call.' },
      header: { type: 'string', description: 'Very short chip label (max 12 chars). Every question needs it; when omitted the app falls back to title, then to 问题.' },
      title: { type: 'string', description: 'Alias used as the question text and header when question/header are omitted.' },
      accept: { type: 'string', description: 'Alias of extensions for upload questions: comma-separated, e.g. ".mp4,.mov".' },
      type: { enum: ['single_select', 'multi_select', 'text', 'upload', 'group_single_check', 'group_multi_check'] },
      multiSelect: { type: 'boolean' }, options: { type: 'array', items: option, description: 'Every candidate choice; there is NO maximum count and the card scrolls. For video model choice pass videoModelPicker instead of composing model options here. The card appends an 其他 free-text escape automatically, so do not add it yourself.' },
      groups: { type: 'array', items: { type: 'object', properties: { id: fields.id, label: { type: 'string' }, required: fields.required, options: { type: 'array', items: option } }, required: ['label', 'options'] } }
    } } }
  },
  anyOf: [{ required: ['question'] }, { required: ['questions'] }, { required: ['videoModelPicker'] }]
}
