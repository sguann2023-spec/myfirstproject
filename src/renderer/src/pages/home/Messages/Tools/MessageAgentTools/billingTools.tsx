import { getMediaGenerationPointIconUrl } from './mediaGenerationBilling'
import { parseMcpToolName } from '../shared/mcpToolDisplay'

import { isKouboTemplateToolName } from './KouboTemplateTool'
import { isSubtitleRecognitionToolName } from './SubtitleRecognitionTool'
import { isMediaGenerationToolName } from './mediaGenerationShared'
import { isReversePromptToolName } from '../../../../../../../shared/reversePrompt'

const VIDEO_PORTRAIT_MATTE_TOOL_NAMES = [
  'submit_video_portrait_matte_task'
]

// Single source of truth for which MCP tools render a media-generation billing
// badge in their header (see McpServerToolRenderer headerStats), so aggregate
// group headers can mirror exactly what each child tool displays.
export function isMediaGenerationBillingToolName(toolName?: string, serverName?: string): boolean {
  const name = String(toolName || '')
  const parts = parseMcpToolName(name)
  const server = parts.serverName || serverName
  return (
    (parts.toolName === 'clone_voice' && (!server || server === 'voice-library')) ||
    server === 'scrapt' ||
    server === 'douyin-shop-search' ||
    server === 'audio-understand' ||
    server === 'aigc-detect' ||
    isKouboTemplateToolName(name) ||
    isMediaGenerationToolName(name) ||
    isSubtitleRecognitionToolName(name) ||
    VIDEO_PORTRAIT_MATTE_TOOL_NAMES.some((tool) => name === tool || name.endsWith(`__video-portrait-matte__${tool}`)) ||
    isReversePromptToolName(name)
  )
}

// Shared ✦ points badge so child tool headers and aggregate group headers render
// the exact same markup: same font sizes and normal weight. Child headers sit on
// a text baseline, so they keep the small translateY optical corrections; flex
// centered contexts (aggregate group header) pass centered to drop them.
export function MediaGenBillingBadge({
  displayText,
  title,
  centered = false
}: {
  displayText: string
  title: string
  centered?: boolean
}) {
  return (
    <span
      className="tool-header-billing-badge"
      title={title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 2,
        paddingLeft: 4,
        paddingRight: 4,
        color: '#000000',
        fontSize: 14,
        fontWeight: 'normal',
        flex: '0 0 auto',
        whiteSpace: 'nowrap',
        lineHeight: 1,
        transform: centered ? undefined : 'translateY(2px)'
      }}>
      <img
        src={getMediaGenerationPointIconUrl()}
        alt=""
        aria-hidden="true"
        style={{
          width: 14,
          height: 14,
          display: 'block',
          flexShrink: 0,
          transform: centered ? undefined : 'translateY(0.5px)'
        }}
      />
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          fontSize: 12,
          fontWeight: 'normal',
          lineHeight: 1,
          transform: centered ? undefined : 'translateY(0.5px)'
        }}>
        {displayText}
      </span>
    </span>
  )
}
