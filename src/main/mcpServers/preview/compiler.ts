import fs from 'node:fs'
import { app } from 'electron'
import type { Plugin } from 'esbuild'

import { toAsarUnpackedPath } from '@main/utils'
import { PREVIEW_MODULES } from '@shared/previewScene'

const BLOCKED_MODULES = /^(electron|node:.*)$/

let esbuildPromise: Promise<typeof import('esbuild')> | null = null

/** 打包后 esbuild 的原生二进制被解到 app.asar.unpacked，必须在加载 esbuild 之前指过去。 */
const loadEsbuild = () => {
  if (!esbuildPromise) {
    if (app.isPackaged) {
      try {
        const subpath = process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild'
        const binary = require.resolve(`@esbuild/${process.platform}-${process.arch}/${subpath}`)
        const unpacked = toAsarUnpackedPath(binary)
        if (unpacked !== binary && fs.existsSync(unpacked)) {
          process.env.ESBUILD_BINARY_PATH = unpacked
        }
      } catch {
        // 解析不到就交给 esbuild 自己找
      }
    }
    esbuildPromise = import('esbuild')
  }
  return esbuildPromise
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const PREVIEW_GLOBALS_FILTER = new RegExp(`^(${PREVIEW_MODULES.map(escapeRegExp).join('|')})$`)

/**
 * 白名单模块不打包，改为引用预览页里的同一份实例（React / Remotion 必须单例）；
 * electron 与 node 内置模块在编译期直接报错。
 */
const previewModulesPlugin: Plugin = {
  name: 'preview-modules',
  setup(build) {
    build.onResolve({ filter: BLOCKED_MODULES }, (args) => ({
      errors: [{ text: `Cannot import "${args.path}" in preview code` }]
    }))

    build.onResolve({ filter: PREVIEW_GLOBALS_FILTER }, (args) => ({
      path: args.path,
      namespace: 'preview-global'
    }))

    build.onLoad({ filter: /.*/, namespace: 'preview-global' }, (args) => ({
      contents: [
        `const mod = window.__preview_modules && window.__preview_modules[${JSON.stringify(args.path)}];`,
        `if (!mod) throw new Error('Preview module "${args.path}" is not registered in the preview page');`,
        'module.exports = mod;'
      ].join('\n'),
      loader: 'js'
    }))
  }
}

export type PreviewCompileResult = { ok: true; code: string } | { ok: false; errors: string[] }

const formatBuildErrors = (error: unknown): string[] => {
  const buildErrors = (error as { errors?: Array<{ text: string; location?: { line: number; column: number } }> })
    ?.errors
  if (Array.isArray(buildErrors) && buildErrors.length > 0) {
    return buildErrors.map((item) => {
      const location = item.location ? `(${item.location.line}:${item.location.column}) ` : ''
      return `${location}${item.text}`
    })
  }
  return [error instanceof Error ? error.message : String(error)]
}

export const compilePreviewCode = async (code: string, resolveDir: string): Promise<PreviewCompileResult> => {
  try {
    const { build } = await loadEsbuild()
    const result = await build({
      stdin: { contents: code, loader: 'tsx', resolveDir, sourcefile: 'preview-scene.tsx' },
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2020',
      write: false,
      jsx: 'automatic',
      jsxImportSource: 'react',
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"development"' },
      plugins: [previewModulesPlugin]
    })

    const output = result.outputFiles?.[0]?.text
    if (!output) return { ok: false, errors: ['esbuild produced no output'] }
    return { ok: true, code: output }
  } catch (error) {
    return { ok: false, errors: formatBuildErrors(error) }
  }
}
