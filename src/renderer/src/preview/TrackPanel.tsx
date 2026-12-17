import type { PreviewNode } from '@shared/previewScene'

import type { PreviewSnapshot } from './store'

const KIND_LABEL = { video: '视频', image: '图片', text: '文字', audio: '音频' } as const
const KIND_COLOR = { video: '#2f6fed', image: '#129a6b', text: '#c9821b', audio: '#7b52d3' } as const

const ROW_HEIGHT = 22
const ROW_GAP = 4
const MIN_ROW_HEIGHT = 6
const LABEL_WIDTH = 40
const PANEL_PADDING = 8
/** 高度固定：舞台按可用区域等比缩放，面板高度一变舞台就会跳。 */
const PANEL_HEIGHT = 120

const blockLabel = (node: PreviewNode): string => (node.kind === 'text' ? node.text : node.id)

/**
 * 只读轨道占位：每个节点一行，行序即层级（nodes 里后声明的在上层），块的位置和宽度来自 start_sec / duration_sec。
 * 不响应任何指针事件，AI 之外的人类入口仍然只有看。
 */
export default function TrackPanel({ snapshot }: { snapshot: PreviewSnapshot }) {
  const total = snapshot.durationInFrames / snapshot.fps
  const rows = [...snapshot.nodes].reverse()
  const available = PANEL_HEIGHT - PANEL_PADDING * 2
  const rowHeight = Math.max(
    MIN_ROW_HEIGHT,
    Math.min(ROW_HEIGHT, Math.floor((available - ROW_GAP * (rows.length - 1)) / Math.max(1, rows.length)))
  )

  return (
    <div
      id="preview-tracks"
      style={{
        flex: `0 0 ${PANEL_HEIGHT}px`,
        height: PANEL_HEIGHT,
        boxSizing: 'border-box',
        padding: `${PANEL_PADDING}px 10px`,
        overflow: 'hidden',
        pointerEvents: 'none',
        background: '#0e1013',
        borderTop: '1px solid #23272e',
        color: '#9aa4b2',
        fontFamily: 'system-ui, sans-serif',
        fontSize: 11
      }}>
      <div style={{ position: 'relative', height: available }}>
        {rows.map((node, index) => {
          const left = Math.min(100, (node.start_sec / total) * 100)
          const width = Math.max(0.5, Math.min(100 - left, (node.duration_sec / total) * 100))
          return (
            <div
              key={`${node.id}-${index}`}
              style={{
                position: 'absolute',
                top: index * (rowHeight + ROW_GAP),
                left: 0,
                right: 0,
                height: rowHeight,
                display: 'flex',
                alignItems: 'center'
              }}>
              <span style={{ flex: `0 0 ${LABEL_WIDTH}px`, width: LABEL_WIDTH }}>{KIND_LABEL[node.kind]}</span>
              <div style={{ position: 'relative', flex: 1, height: '100%', background: '#161a20', borderRadius: 4 }}>
                <div
                  style={{
                    position: 'absolute',
                    left: `${left}%`,
                    width: `${width}%`,
                    top: 2,
                    bottom: 2,
                    boxSizing: 'border-box',
                    padding: '0 4px',
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                    textOverflow: 'ellipsis',
                    lineHeight: `${rowHeight - 4}px`,
                    color: '#ffffff',
                    background: KIND_COLOR[node.kind],
                    borderRadius: 3
                  }}>
                  {rowHeight >= 12 ? blockLabel(node) : null}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
