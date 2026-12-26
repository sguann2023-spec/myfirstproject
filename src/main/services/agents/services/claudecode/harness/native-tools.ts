import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core'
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
