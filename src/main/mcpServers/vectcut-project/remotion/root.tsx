import React from 'react'
import { Composition, registerRoot } from 'remotion'

import type { ProjectRenderProps } from '../model'
import { ProjectVideo } from './index'

const defaults: ProjectRenderProps = {
  project: { version: 1, id: 'default', name: 'default', canvas_config: { width: 1080, height: 1920, ratio: 'original' }, fps: 30, duration: 0, materials: { videos: [], audios: [], texts: [], codes: [], captions: [], textAnimations: [] }, tracks: [] },
  assets: {},
  fonts: {},
  codes: {},
  layerAssets: {},
  registryFonts: [],
  captions: {},
  captionFonts: {},
  textAnimations: {},
  textAnimationFonts: {},
  fallbackFont: '',
  width: 1080,
  height: 1920,
  fps: 30,
  durationInFrames: 30
}

const Root: React.FC = () => <>
  <Composition
    id="VectCutProject"
    component={ProjectVideo}
    width={1080}
    height={1920}
    fps={30}
    durationInFrames={30}
    defaultProps={defaults}
    calculateMetadata={({ props }) => ({ width: props.width, height: props.height, fps: props.fps, durationInFrames: Math.max(1, props.durationInFrames) })}
  />
</>
registerRoot(Root)