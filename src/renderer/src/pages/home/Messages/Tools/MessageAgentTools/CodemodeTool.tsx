import type { CollapseProps } from 'antd'
import { useTranslation } from 'react-i18next'

import { extractTextPreviewFromToolResult } from '../shared/callToolResult'
import { truncateOutput } from '../shared/truncateOutput'
import { ToolHeader, TruncatedIndicator } from './GenericTools'
import { TerminalOutput } from './TerminalOutput'
import { AgentToolsType, type CodemodeToolInput } from './types'

export function CodemodeTool({ input, output }: {
  input?: CodemodeToolInput
  output?: unknown
}): NonNullable<CollapseProps['items']>[number] {
  const { t } = useTranslation()
  const code = typeof input?.code === 'string' ? input.code : ''
  const { data, isTruncated, originalLength } = truncateOutput(extractTextPreviewFromToolResult(output))

  return {
    key: AgentToolsType.Codemode,
    label: <ToolHeader toolName={AgentToolsType.Codemode} variant="collapse-label" showStatus={false} />,
    children: (
      <div className="flex flex-col gap-3">
        {code && (
          <div>
            <div className="mb-1 font-medium text-muted-foreground text-xs">{t('message.tools.sections.input')} (JavaScript)</div>
            <TerminalOutput content={code} maxHeight="10rem" />
          </div>
        )}
        {data && (
          <div>
            <div className="mb-1 font-medium text-muted-foreground text-xs">{t('message.tools.sections.output')}</div>
            <TerminalOutput content={data} maxHeight="15rem" />
            {isTruncated && <TruncatedIndicator originalLength={originalLength} />}
          </div>
        )}
      </div>
    )
  }
}
