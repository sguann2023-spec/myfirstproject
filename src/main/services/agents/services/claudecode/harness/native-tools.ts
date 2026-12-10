import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
import type { BashToolInput } from '@earendil-works/pi-coding-agent'
export type { BashToolInput }
export type ReadImageProcessor = (bytes: Uint8Array, mimeType: string) => Promise<
  { ok: true; data: string; mimeType: string; hints?: string[] } | { ok: false; message: string }
>
export interface ExecutionEnv { cwd: string; shellPath?: string; shellEnv?: NodeJS.ProcessEnv; cleanup(): Promise<void> }
// Only carries execution configuration; upstream coding-agent owns filesystem/process IO.
export class NodeExecutionEnv implements ExecutionEnv {
  cwd: string
  shellPath?: string
  shellEnv?: NodeJS.ProcessEnv
  constructor(options: { cwd: string; shellPath?: string; shellEnv?: NodeJS.ProcessEnv }) { Object.assign(this, options); this.cwd = options.cwd }
  async cleanup() {}
}
export type HostTool = Omit<AgentTool<any>, 'execute'> & {
  execute(id: string, params: any, signal?: AbortSignal, onUpdate?: (result: AgentToolResult<any>) => void, context?: { env: ExecutionEnv }): Promise<AgentToolResult<any>>
}
const nativeImport = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<typeof import('@earendil-works/pi-coding-agent')>
let codingTools: typeof import('@earendil-works/pi-coding-agent') | undefined
export function configureCodingTools(coding: typeof codingTools) { codingTools = coding }
function fileTool(kind: 'Read' | 'Write' | 'Edit', imageProcessor?: ReadImageProcessor): HostTool {
  const properties = kind === 'Write' ? { path: { type: 'string' }, content: { type: 'string' } }
    : kind === 'Edit' ? { path: { type: 'string' }, oldText: { type: 'string' }, newText: { type: 'string' } }
      : { path: { type: 'string' }, offset: { type: 'number' }, limit: { type: 'number' } }
  return {
    name: kind.toLowerCase(), label: kind, description: `${kind} a file in the workspace.`,
    parameters: { type: 'object', properties, required: kind === 'Read' ? ['path'] : Object.keys(properties) },
    async execute(id, params, signal, onUpdate, context) {
      signal?.throwIfAborted()
      const coding = codingTools ?? await nativeImport('@earendil-works/pi-coding-agent')
      const cwd = context?.env.cwd ?? process.cwd()
      const tool = kind === 'Read' ? coding.createReadTool(cwd, { autoResizeImages: false }) : kind === 'Write' ? coding.createWriteTool(cwd) : coding.createEditTool(cwd)
      const result = await tool.execute(id, params, signal, onUpdate)
      if (imageProcessor) {
        for (const part of result.content) {
          if (part.type !== 'image') continue
          const resized = await imageProcessor(Buffer.from(part.data, 'base64'), part.mimeType)
          signal?.throwIfAborted()
          if (resized.ok === false) throw new Error(resized.message)
          part.data = resized.data; part.mimeType = resized.mimeType
          result.content.push(...(resized.hints ?? []).map(text => ({ type: 'text' as const, text })))
        }
      }
      return result
    }
  }
}
export function createReadTool(options?: { imageProcessor?: ReadImageProcessor }) { return fileTool('Read', options?.imageProcessor) }
export function createWriteTool() { return fileTool('Write') }
export function createEditTool() { return fileTool('Edit') }
export function createBashTool(): HostTool {
  return {
    name: 'bash', label: 'Bash', description: 'Execute a shell command in the workspace.',
    parameters: { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number' } }, required: ['command'] },
    async execute(id, params, signal, onUpdate, context) {
      signal?.throwIfAborted()
      const coding = codingTools ?? await nativeImport('@earendil-works/pi-coding-agent')
      const env = context?.env
      const tool = coding.createBashTool(env?.cwd ?? process.cwd(), {
        shellPath: env?.shellPath, exposeSessionEnvironment: false,
        spawnHook: input => ({ ...input, env: { ...input.env, ...env?.shellEnv } })
      })
      const result = await tool.execute(id, params, signal, onUpdate)
      if (result.isError) {
        throw new Error(result.content.filter(part => part.type === 'text').map(part => part.text).join('\n'))
      }
      return result
    }
  }
}
