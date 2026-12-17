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

import { resolveKnownMedia, resolveStaticFile } from './media'

/**
 * code 里直接写本地路径时，媒体组件的 src 在渲染期同步换成已加载的 Blob URL；
 * 没有这层包装时裸路径会被解析成页面源下的相对地址（dev 下是 http://host/Users/...）而 404。
 */
const withResolvedSrc = (name: string, Component: unknown) => {
  const Wrapped: React.FC<Record<string, unknown>> = (props) =>
    React.createElement(Component as React.ComponentType<Record<string, unknown>>, {
      ...props,
      src: typeof props.src === 'string' ? resolveKnownMedia(props.src) : props.src
    })
  Wrapped.displayName = `Preview${name}`
  return Wrapped
}

const MEDIA_COMPONENTS = ['OffthreadVideo', 'Video', 'Html5Video', 'Audio', 'Html5Audio', 'Img'] as const

/**
 * AI 代码编译时把这些模块 external 化，这里提供与预览页同一份实例，
 * 保证 AI 组件和 Player 共享同一个 React / Remotion context。
 */
export const installPreviewModules = () => {
  const remotion: Record<string, unknown> = { ...Remotion, staticFile: resolveStaticFile }
  for (const name of MEDIA_COMPONENTS) {
    const component = (Remotion as Record<string, unknown>)[name]
    if (component) remotion[name] = withResolvedSrc(name, component)
  }

  const registry: Record<string, unknown> = {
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

  ;(window as unknown as { __preview_modules?: Record<string, unknown> }).__preview_modules = registry
}
