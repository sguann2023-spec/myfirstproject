// Adapted from Remotion Elements Word Highlight, Popping Word and Moving Pill.
// Source URLs and adaptation notes are retained in ../README.md.
import React from 'react'
import { AbsoluteFill, Composition, OffthreadVideo, registerRoot, staticFile } from 'remotion'

import { DEFAULT_FONT_ID } from '../model'
import type { RenderProps } from '../model'
import { CaptionLayer } from './layer'

const CaptionVideo: React.FC<RenderProps> = (props) => {
  return <AbsoluteFill style={{ backgroundColor: props.transparentBackground ? 'transparent' : '#18202b' }}>
    {props.videoSrc ? <OffthreadVideo src={props.videoSrc} style={{ width: '100%', height: '100%', objectFit: 'contain' }} /> : null}
    <CaptionLayer
      templateId={props.templateId}
      pages={props.pages}
      style={props.style}
      font={props.font}
      fallbackFontSrc={staticFile('NotoSansCJKsc-Regular.otf')}
      width={props.width}
      height={props.height}
      fps={props.fps}
      durationInFrames={props.durationInFrames}
    />
  </AbsoluteFill>
}

const defaults: RenderProps = {
  templateId: 'word-highlight', pages: [], videoSrc: null, width: 720, height: 1280, fps: 30, durationInFrames: 120,
  font: { id: DEFAULT_FONT_ID, family: 'Noto Sans CJK SC', src: null },
  style: {
    font_id: DEFAULT_FONT_ID,
    font_size: 64,
    color: '#ffffff',
    highlight_color: '#e8bd62',
    background_color: '#00000000',
    position: 'bottom',
    padding: 12,
    stroke_width: 0,
    stroke_color: '#000000',
    shadow_color: '#000000',
    shadow_blur: 0,
    max_tokens_per_page: 12
  }
}

const Root: React.FC = () => <>
  <Composition
    id="CaptionTemplate" component={CaptionVideo} width={720} height={1280} fps={30} durationInFrames={120} defaultProps={defaults}
    calculateMetadata={({ props }) => ({ width: props.width, height: props.height, fps: props.fps, durationInFrames: props.durationInFrames })}
  />
</>
registerRoot(Root)
