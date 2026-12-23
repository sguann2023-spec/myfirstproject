import type { MemoryItem, NormalToolResponse } from '@renderer/types'
import { Typography } from 'antd'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { toolRunningShimmerCss } from './shared/toolShimmer'

const { Text } = Typography

// Legacy chat history only: render the saved payload without a live tool.
export const MessageMemorySearchToolTitle = ({ toolResponse }: { toolResponse: NormalToolResponse }) => {
  const { t } = useTranslation()
  const toolInput = toolResponse.arguments as { query?: string } | undefined
  const toolOutput = toolResponse.response as MemoryItem[] | undefined

  return toolResponse.status !== 'done' ? (
    <MemorySearchRunningWrapper $running>
      <span>{t('memory.search_placeholder')}</span>
      <span>{toolInput?.query ?? ''}</span>
    </MemorySearchRunningWrapper>
  ) : toolOutput?.length ? (
    <MessageWebSearchToolTitleTextWrapper type="secondary">
      <ChevronRight size={16} style={{ color: 'unset' }} />
      {/* <Search size={16} style={{ color: 'unset' }} /> */}
      <span>{toolOutput?.length ?? 0}</span>
      {t('memory.memory')}
    </MessageWebSearchToolTitleTextWrapper>
  ) : null
}

const MemorySearchRunningWrapper = styled.span<{ $running?: boolean }>`
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 14px;
  padding: 5px;
  padding-left: 0;
  ${(props) => (props.$running ? toolRunningShimmerCss : '')}
`

const MessageWebSearchToolTitleTextWrapper = styled(Text)`
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 5px;
  padding-left: 0;
`
