import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { previewAudioSchema, previewClipSchema, previewContactSheetSchema, previewScreenshotSchema, previewSetSchema } from '@shared/previewScene'

import { PreviewController } from './controller'

// First sentence of every tool description: codemode namespace summaries keep only the first sentence.
const previewDesignRule =
  'DEFAULT DESIGN RULE: iterate on Remotion effect code in the live preview panel (set a scene, then read single frames) instead of rendering a video for every check.'
const previewBoundary =
  'ROLE: preview is for iterating on effect layout and animation; preview_export_video is the tool that produces a finished MP4 with sound, while anything that has to be combined with the real draft still goes through caption-template / remocn / draft-render.'

/** 工作区路径里常带空格（Application Support），Markdown 里必须用 <> 包住，否则整段会被解析成纯文本而不是图片。 */
const imageMarkdown = (filePath: string, alt: string) => `![${alt}](<${filePath}>)`

const tools: Tool[] = [
  {
    name: 'preview_set',
    title: 'Set Preview Scene',
    description:
      previewDesignRule +
      ' Declares a scene: nodes (text/image/video/audio with start_sec, duration_sec, src, transform/style) plus optional TSX code that default-exports a React component receiving { nodes, fps, width, height, durationInFrames, ...props }. code may import react, remotion, @remotion/layout-utils, @remotion/captions, @remotion/fonts, remotion-captions-kit, remotion-captions-themes, remotion-captioneer/components, remotion-captioneer/presets; other imports are bundled from the workspace, electron and node builtins are rejected. Video must be rendered with <OffthreadVideo> or <Video> from remotion (or declared as a video node) — a plain <video> element is never seeked, so it stays frozen in screenshots and exports and the page reports a warning. Omitted fields keep the current scene, code:null clears code. Times are seconds; local src/static_files paths must be inside the workspace or accessible roots, http(s) URLs are allowed, and staticFile(name) only resolves assets declared in static_files. Returns compile_errors, runtime_errors, warnings, fps and duration_in_frames. ' +
      previewBoundary,
    inputSchema: z.toJSONSchema(previewSetSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'preview_screenshot',
    title: 'Capture Preview Frame',
    description:
      previewDesignRule +
      ' Captures one frame of the current preview scene as an image at composition size × scale; give frame or time_sec (seconds), omit both to reuse the current frame. The preview panel is opened and activated automatically, and capture fails when the panel cannot be shown. Returns a workspace file path plus the inline image together with any runtime errors and warnings from the page. To show the picture in your reply, paste the returned markdown field verbatim (you may only change its alt text) — workspace paths contain spaces, so a bare ![alt](path) is parsed as plain text and no image appears. ' +
      previewBoundary,
    inputSchema: z.toJSONSchema(previewScreenshotSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_contact_sheet',
    title: 'Capture Preview Contact Sheet',
    description:
      previewDesignRule +
      ' Captures several frames of the current preview scene into one labelled grid image; frames is either a count (evenly sampled across the whole scene) or an explicit frame list, with optional cols and scale. Each tile is labelled with its frame number and time. Returns a workspace file path plus the inline image together with any runtime errors and warnings from the page. To show the sheet in your reply, paste the returned markdown field verbatim (you may only change its alt text) — workspace paths contain spaces, so a bare ![alt](path) is parsed as plain text and no image appears. ' +
      previewBoundary,
    inputSchema: z.toJSONSchema(previewContactSheetSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  },
  {
    name: 'preview_capture_clip',
    title: 'Capture Preview Clip',
    description:
      previewDesignRule +
      ' Exports a range of the current preview scene as a local silent MP4 (H.264) by capturing every frame — use it for a quick look at motion; give start_sec and end_sec (default: the whole scene), optional fps (default: scene fps, lower it to cut frame count) and scale. At most 600 frames per clip. Audio is not mixed in — use preview_capture_audio for the sound alone, or preview_export_video for a finished MP4 with sound. Returns a workspace file path together with any runtime errors and warnings from the page. ' +
      previewBoundary,
    inputSchema: z.toJSONSchema(previewClipSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'preview_export_video',
    title: 'Export Preview Video',
    description:
      previewDesignRule +
      ' Exports the current preview scene as a finished local MP4 with sound: every frame is captured and encoded to H.264, and the scene audio (audio nodes and unmuted video nodes) is rendered offline and muxed in as AAC. Give start_sec and end_sec (default: the whole scene), optional fps (default: scene fps) and scale; at most 600 frames and 30 seconds. Only the declared start/duration/trim/volume of the nodes are honoured — volume changes made inside code are not reflected. Returns a workspace file path together with any runtime errors and warnings from the page. ' +
      previewBoundary,
    inputSchema: z.toJSONSchema(previewClipSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'preview_capture_audio',
    title: 'Capture Preview Audio',
    description:
      previewDesignRule +
      ' Renders the audio nodes of the current preview scene (audio nodes and unmuted video nodes) into a local 48 kHz stereo WAV for a range; give start_sec and end_sec (default: the whole scene), at most 30 seconds. Only the declared start/duration/trim/volume are honoured — volume changes made inside code are not reflected. Returns a workspace file path together with any runtime errors and warnings from the page. ' +
      previewBoundary,
    inputSchema: z.toJSONSchema(previewAudioSchema, { target: 'draft-7' }) as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
  },
  {
    name: 'preview_close',
    title: 'Close Preview Panel',
    description:
      previewDesignRule +
      ' Closes the preview tab and releases the preview page when effect debugging is finished. ' +
      previewBoundary,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false } as Tool['inputSchema'],
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }
]

export default class PreviewServer {
  public mcpServer: McpServer
  private controller: PreviewController

  constructor(workspaceRoot: string = process.cwd(), readRoots: string[] = []) {
    const resolvedWorkspaceRoot = path.resolve(workspaceRoot)
    this.controller = new PreviewController({ workspaceRoot: resolvedWorkspaceRoot, readRoots })
    this.mcpServer = new McpServer({ name: 'preview', version: '1.0.0' }, { capabilities: { tools: {} } })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
      try {
        const args = request.params.arguments || {}
        const name = request.params.name

        if (name === 'preview_set') {
          const result = await this.controller.setScene(previewSetSchema.parse(args))
          return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
            isError: !result.ok
          }
        }

        if (name === 'preview_screenshot') {
          const result = await this.controller.screenshot(previewScreenshotSchema.parse(args))
          const { base64, ...rest } = result
          const summary = { ...rest, markdown: imageMarkdown(result.path, path.basename(result.path)) }
          const content: CallToolResult['content'] = [
            { type: 'text', text: JSON.stringify(summary) },
            {
              type: 'resource_link',
              uri: pathToFileURL(result.path).href,
              name: path.basename(result.path),
              mimeType: result.mimeType
            }
          ]
          if (base64) content.push({ type: 'image', data: base64, mimeType: result.mimeType })
          return { content, structuredContent: summary }
        }

        if (name === 'preview_contact_sheet') {
          const result = await this.controller.contactSheet(previewContactSheetSchema.parse(args))
          const { base64, ...rest } = result
          const summary = { ...rest, markdown: imageMarkdown(result.path, path.basename(result.path)) }
          const content: CallToolResult['content'] = [
            { type: 'text', text: JSON.stringify(summary) },
            {
              type: 'resource_link',
              uri: pathToFileURL(result.path).href,
              name: path.basename(result.path),
              mimeType: result.mimeType
            }
          ]
          if (base64) content.push({ type: 'image', data: base64, mimeType: result.mimeType })
          return { content, structuredContent: summary }
        }

        if (name === 'preview_capture_clip') {
          const result = await this.controller.captureClip(previewClipSchema.parse(args))
          return {
            content: [
              { type: 'text', text: JSON.stringify(result) },
              {
                type: 'resource_link',
                uri: pathToFileURL(result.path).href,
                name: path.basename(result.path),
                mimeType: result.mimeType
              }
            ],
            structuredContent: result
          }
        }

        if (name === 'preview_export_video') {
          const result = await this.controller.exportVideo(previewClipSchema.parse(args))
          return {
            content: [
              { type: 'text', text: JSON.stringify(result) },
              {
                type: 'resource_link',
                uri: pathToFileURL(result.path).href,
                name: path.basename(result.path),
                mimeType: result.mimeType
              }
            ],
            structuredContent: result
          }
        }

        if (name === 'preview_capture_audio') {
          const result = await this.controller.captureAudio(previewAudioSchema.parse(args))
          return {
            content: [
              { type: 'text', text: JSON.stringify(result) },
              {
                type: 'resource_link',
                uri: pathToFileURL(result.path).href,
                name: path.basename(result.path),
                mimeType: result.mimeType
              }
            ],
            structuredContent: result
          }
        }

        if (name === 'preview_close') {
          const result = this.controller.close()
          return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result }
        }

        throw new Error(`Unknown tool: ${name}`)
      } catch (error) {
        return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true }
      }
    })
  }
}
