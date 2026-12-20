// Standalone Remotion entry for the text-animation service.
// Kept separate from caption-templates so that directory is never modified.
import React from 'react'
import { Composition, registerRoot } from 'remotion'
import { resolveTextStyle } from '../model'
import type { TextAnimationProps } from '../types'
import { TextAnimationVideo } from './AnimatedText'

const defaults: TextAnimationProps = {
  segments: [{ text: '文字动画', start_ms: 0, end_ms: 2000, animations: { in: 'in-ref14' } }], style: resolveTextStyle(),
  font: { id: 'noto-sans-cjk-sc', family: 'Noto Sans CJK SC', src: null }, videoSrc: null,
  width: 720, height: 1280, fps: 30, durationInFrames: 60
}

const Root: React.FC = () => (
  <Composition
    id="TextAnimation" component={TextAnimationVideo} width={720} height={1280} fps={30} durationInFrames={60} defaultProps={defaults}
    calculateMetadata={({ props }) => ({ width: props.width, height: props.height, fps: props.fps, durationInFrames: props.durationInFrames })}
  />
)

registerRoot(Root)
