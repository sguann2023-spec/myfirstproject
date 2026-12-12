import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve('src')
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = resolve(dir, entry.name)
    if (entry.isDirectory()) return /^(?:__tests__|tests|i18n)$/.test(entry.name) ? [] : files(path)
    return /\.(ts|tsx|js|jsx)$/.test(entry.name) && !entry.name.includes('.test.') ? [path] : []
  })
}

describe('VectCut has no application tool-authorization subsystem', () => {
  it('removes decision callbacks, modes, approval IPC, allowlists, and automatic approvals from production source', () => {
    const forbidden = /\b(?:canUseTool|permissionMode|permission_mode|PermissionMode|toolPermissions|ToolPermission\w*|autoAllowTools|autoAllowedTools|CHERRY_AUTO_ALLOW_TOOLS|promptForToolApproval|respondToPermission|disabledAutoApproveTools|isToolAutoApproved|ensureServerTrusted)\b/
    const matches = files(root).filter(path => forbidden.test(readFileSync(path, 'utf8')))
    expect(matches).toEqual([])
  })

  it('physically removes the old approval modules instead of leaving allow-all adapters', () => {
    for (const path of [
      'main/services/agents/services/claudecode/tool-permissions.ts',
      'main/services/agents/services/claudecode/tools/permission-hooks.ts',
      'renderer/src/store/toolPermissions.ts',
      'renderer/src/utils/userConfirmation.ts',
      'renderer/src/hooks/useMCPServerTrust.tsx',
      'renderer/src/pages/home/Messages/Tools/hooks/useAgentToolApproval.ts',
      'renderer/src/pages/settings/AgentSettings/components/PermissionModeSettings.tsx'
    ]) expect(existsSync(resolve(root, path))).toBe(false)
  })

  it('keeps user questions independent of allow/deny behavior and retains cancellation', () => {
    const source = readFileSync(resolve(root, 'main/services/agents/services/claudecode/user-questions.ts'), 'utf8')
    expect(source).not.toMatch(/behavior:\s*['"](?:allow|deny)['"]|PermissionResult|PermissionUpdate/)
    expect(source).toContain('UserQuestion_Request')
    expect(source).toContain('UserQuestion_Response')
    expect(source).toContain("addEventListener('abort'")
    const codemode = readFileSync(resolve(root, 'main/services/agents/services/claudecode/harness/official-codemode.ts'), 'utf8')
    expect(codemode).not.toContain('AsyncLocalStorage')
    expect(codemode).not.toContain('agent.state.tools =')
  })
})
