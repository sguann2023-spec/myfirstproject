import type { CollapseProps } from 'antd'
import { useTranslation } from 'react-i18next'

import { ToolArgsTable } from '../shared/ArgsTable'
import { ToolHeader } from './GenericTools'
import { AgentToolsType } from './types'

export function ToolDescribeTool({
  input,
  output
}: {
  input?: { name: string }
  output?: any
}): NonNullable<CollapseProps['items']>[number] {
  const { t } = useTranslation()

  const normalizedInput = input ? { name: input.name } : null
  const normalizedOutput = output ? {
    description: output.description,
    schema: typeof output.inputSchema === 'object' ? JSON.stringify(output.inputSchema, null, 2) : String(output.inputSchema)
  } : null

  return {
    key: AgentToolsType.ToolDescribe,
    label: (
      <ToolHeader
        toolName={AgentToolsType.ToolDescribe}
        variant="collapse-label"
        showStatus={false}
      />
    ),
    children: (
      <div className="space-y-1">
        {normalizedInput && <ToolArgsTable args={normalizedInput} title={t('message.tools.sections.input')} />}
        {normalizedOutput && <ToolArgsTable args={normalizedOutput} title={t('message.tools.sections.output')} />}
      </div>
    )
  }
}
