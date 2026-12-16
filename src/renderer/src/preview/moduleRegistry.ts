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

import { resolveStaticFile } from './media'

/**
 * AI 代码编译时把这些模块 external 化，这里提供与预览页同一份实例，
 * 保证 AI 组件和 Player 共享同一个 React / Remotion context。
 */
export const installPreviewModules = () => {
  const registry: Record<string, unknown> = {
    react: React,
    'react-dom': ReactDOM,
    'react/jsx-runtime': ReactJSXRuntime,
    remotion: { ...Remotion, staticFile: resolveStaticFile },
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
