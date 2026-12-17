import * as Captions from '@remotion/captions'
import * as Fonts from '@remotion/fonts'
import * as LayoutUtils from '@remotion/layout-utils'
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import * as ReactJSXRuntime from 'react/jsx-runtime'
import * as Remotion from 'remotion'
import * as CaptioneerComponents from 'remotion-captioneer/components'
import * as CaptioneerPresets from 'remotion-captioneer/presets'
import * as CaptionsKit from 'remotion-captions-kit'
import * as CaptionsThemes from 'remotion-captions-themes'

import NodeRenderer from '../../../../renderer/src/preview/NodeRenderer'
import {
  isDirectMediaUrl,
  mediaBasename,
  type PreviewNode
} from '../../../../packages/shared/previewScene'

export type PreviewRenderProps = {
  code: string | null
  nodes: PreviewNode[]
  width: number
  height: number
  fps: number
  durationInFrames: number
  /** 场景里出现的本地路径 → 主进程本地资产服务给出的 URL。 */
  mediaUrls: Record<string, string>
  props?: Record<string, unknown>
  /** 只渲染叠加层时置 true：内置渲染器不出黑底，渲染出的 ProRes 4444 才带 alpha。 */
  transparentBackground?: boolean
}

/** 渲染页与预览页共用同一份模块实例，AI 代码编译时 external 化的 import 在这里落地。 */
let mediaUrls: Record<string, string> = {}

const resolveSrc = (src: unknown) => {
  if (typeof src !== 'string' || isDirectMediaUrl(src)) return src
  return mediaUrls[src] ?? src
}

const withResolvedSrc = (name: string, Component: unknown) => {
  const Wrapped: React.FC<Record<string, unknown>> = (props) =>
    React.createElement(Component as React.ComponentType<Record<string, unknown>>, {
      ...props,
      src: resolveSrc(props.src)
    })
  Wrapped.displayName = `Render${name}`
  return Wrapped
}

const MEDIA_COMPONENTS = ['OffthreadVideo', 'Video', 'Html5Video', 'Audio', 'Html5Audio', 'Img'] as const

const resolveStaticFile = (name: string) => mediaUrls[name] ?? mediaUrls[mediaBasename(name)] ?? name

const installRenderModules = () => {
  const remotion: Record<string, unknown> = { ...Remotion, staticFile: resolveStaticFile }
  for (const name of MEDIA_COMPONENTS) {
    const component = (Remotion as Record<string, unknown>)[name]
    if (component) remotion[name] = withResolvedSrc(name, component)
  }

  ;(window as unknown as { __preview_modules?: Record<string, unknown> }).__preview_modules = {
    react: React,
    'react-dom': ReactDOM,
    'react/jsx-runtime': ReactJSXRuntime,
    remotion,
    '@remotion/layout-utils': LayoutUtils,
    '@remotion/captions': Captions,
    '@remotion/fonts': Fonts,
    'remotion-captions-kit': CaptionsKit,
    'remotion-captions-themes': CaptionsThemes,
    'remotion-captioneer/components': CaptioneerComponents,
    'remotion-captioneer/presets': CaptioneerPresets
  }
}

installRenderModules()

const PreviewScene: React.FC<PreviewRenderProps> = (inputProps) => {
  mediaUrls = inputProps.mediaUrls ?? {}
  const [codeComponent, setCodeComponent] = React.useState<React.ComponentType<Record<string, unknown>> | null>(null)
  const [handle] = React.useState(() => Remotion.delayRender('Loading preview code'))

  React.useEffect(() => {
    if (!inputProps.code) {
      Remotion.continueRender(handle)
      return undefined
    }

    let active = true
    const url = URL.createObjectURL(new Blob([inputProps.code], { type: 'text/javascript' }))
    import(/* webpackIgnore: true */ url)
      .then((module: { default?: unknown }) => {
        if (typeof module.default !== 'function') throw new Error('code must default-export a React component')
        if (active) setCodeComponent(() => module.default as React.ComponentType<Record<string, unknown>>)
        Remotion.continueRender(handle)
      })
      .catch((error) => Remotion.cancelRender(error))

    return () => {
      active = false
      URL.revokeObjectURL(url)
    }
  }, [inputProps.code, handle])

  const nodes = React.useMemo(
    () => inputProps.nodes.map((node) => (node.kind === 'text' ? node : { ...node, src: resolveSrc(node.src) as string })),
    [inputProps.nodes]
  )

  // 内置渲染器只读 nodes，AI 代码组件还会用到 fps / width / height / durationInFrames。
  const Component = (codeComponent ?? NodeRenderer) as React.ComponentType<Record<string, unknown>>
  return (
    <Component
      {...(inputProps.props ?? {})}
      nodes={nodes}
      fps={inputProps.fps}
      width={inputProps.width}
      height={inputProps.height}
      durationInFrames={inputProps.durationInFrames}
      transparentBackground={inputProps.transparentBackground}
    />
  )
}

export const previewSceneDefaults: PreviewRenderProps = {
  code: null,
  nodes: [],
  width: 720,
  height: 1280,
  fps: 30,
  durationInFrames: 120,
  mediaUrls: {},
  props: {}
}

export const previewSceneMetadata = ({ props }: { props: PreviewRenderProps }) => ({
  width: props.width,
  height: props.height,
  fps: props.fps,
  durationInFrames: props.durationInFrames
})

export default PreviewScene
