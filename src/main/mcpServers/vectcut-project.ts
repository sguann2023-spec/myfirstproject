import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

import { loggerService } from '@logger'
import { getResourcePath } from '@main/utils'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type ProgressToken, type Tool } from '@modelcontextprotocol/sdk/types.js'

import { loadCaptionFonts } from './caption-templates/fonts'
import { validatePath } from './filesystem/types'
import { resolveMediaAnimations } from './media-animations/model'
import { VECTCUT_PROJECT_GUIDANCE, VECTCUT_PROJECT_INSTRUCTIONS } from './vectcut-project/guidance'
import { MediaResolver } from './vectcut-project/media'
import { applyMutation, insertFlowerTextPreset, insertTitleTemplatePreset, type FlowerTextPresetInput, type TitleTemplatePresetInput } from './vectcut-project/mutations'
import { PROJECT_PREVIEW_LIMITS } from './vectcut-project/render'
import { DEFAULT_PROJECT_ID, type Project, type ProjectStore, findSegment, isTouchingCut, projectStoreFor, seconds } from './vectcut-project/store'
import { VECTCUT_PROJECT_TOOLS } from './vectcut-project/tools'
import { normalizeVideoEffects } from './video-effects/model'
import { normalizeVideoTransition } from './video-transitions/model'

const logger = loggerService.withContext('MCPServer:VectCutProject')

// Explicit long ranges can still be captured from an already open preview.
const RECORD_DEADLINE_SLACK_MS = 10 * 60 * 1000
const RECORD_DEADLINE_MAX_MS = 25 * 60 * 1000

function callDeadlineMs(name: string, body: Record<string, unknown>): number {
  if (name !== 'record_project_preview') return PROJECT_PREVIEW_LIMITS.timeoutMs
  const from = Number(body.from ?? 0)
  const to = Number(body.to ?? from + PROJECT_PREVIEW_LIMITS.defaultClipSeconds)
  const rate = Number(body.rate ?? 1)
  const playbackMs = Number.isFinite(to) && to > from && rate > 0 ? ((to - from) * 1000) / rate : RECORD_DEADLINE_MAX_MS
  return Math.min(RECORD_DEADLINE_MAX_MS, playbackMs + RECORD_DEADLINE_SLACK_MS)
}

type ToolExecutionExtra = {
  _meta?: { progressToken?: ProgressToken }
  sendNotification: (notification: {
    method: 'notifications/progress'
    params: { progressToken: ProgressToken; progress: number; total?: number; message?: string }
  }) => Promise<void>
}

const ARG_ALIASES: Record<string, string> = {
  projectId: 'project_id',
  materialId: 'material_id',
  timeOffset: 'time_offset',
  trackName: 'track_name',
  relativeIndex: 'relative_index',
  transformX: 'transform_x',
  transformXPx: 'transform_x_px',
  transformY: 'transform_y',
  transformYPx: 'transform_y_px',
  scaleX: 'scale_x',
  scaleY: 'scale_y',
  fontColor: 'font_color',
  fontSize: 'font_size',
  fontAlpha: 'font_alpha',
  fixedWidthPx: 'fixed_width_px',
  fixedHeightPx: 'fixed_height_px',
  borderAlpha: 'border_alpha',
  borderColor: 'border_color',
  borderWidth: 'border_width',
  backgroundColor: 'background_color',
  backgroundStyle: 'background_style',
  backgroundAlpha: 'background_alpha',
  backgroundRoundRadius: 'background_round_radius',
  backgroundHeight: 'background_height',
  backgroundWidth: 'background_width',
  backgroundHorizontalOffset: 'background_horizontal_offset',
  backgroundVerticalOffset: 'background_vertical_offset',
  shadowEnabled: 'shadow_enabled',
  shadowAlpha: 'shadow_alpha',
  shadowAngle: 'shadow_angle',
  shadowColor: 'shadow_color',
  shadowDistance: 'shadow_distance',
  shadowSmoothing: 'shadow_smoothing',
  textStyles: 'text_styles',
  letterSpacing: 'letter_spacing',
  lineSpacing: 'line_spacing',
  imageUrl: 'image_url',
  imageUrls: 'image_urls',
  videoUrl: 'video_url',
  videoUrls: 'video_urls',
  audioUrl: 'audio_url',
  audioUrls: 'audio_urls',
  targetStart: 'target_start',
  targetStarts: 'target_starts',
  targetEnds: 'target_ends',
  propertyTypes: 'property_types',
  flipHorizontal: 'flip_horizontal',
  outputPath: 'output_path',
  codeFile: 'code_file',
  componentExport: 'component_export',
  templateId: 'template_id',
  animationId: 'animation_id',
  startMs: 'start_ms',
  endMs: 'end_ms'
}

const REQUIRED_FIELDS: Record<string, string[]> = {
  add_text: ['text', 'start', 'end'],
  add_batch_text: ['texts', 'starts', 'ends'],
  remove_text: ['material_id'],
  modify_text: ['material_id'],
  add_subtitle: ['srt'],
  add_image: ['image_url', 'end'],
  add_batch_image: ['image_urls', 'ends'],
  modify_image: ['material_id'],
  remove_image: ['material_id'],
  set_media_animation: ['material_id'],
  add_video: ['video_url'],
  add_batch_video: ['video_urls', 'starts', 'ends', 'durations', 'target_starts', 'target_ends'],
  modify_video: ['material_id'],
  remove_video: ['material_id'],
  add_audio: ['audio_url'],
  add_batch_audio: ['audio_urls', 'starts', 'ends', 'durations', 'target_starts', 'target_ends'],
  modify_audio: ['material_id'],
  remove_audio: ['material_id'],
  // 定位符是 material_id 或 track_name，二选一，交给 applyMutation 校验。
  add_video_keyframe: [],
  remove_video_keyframe: [],
  // code 与 code_file 二选一，交给 applyMutation 校验。
  add_code_layer: [],
  modify_code_layer: ['material_id'],
  remove_code_layer: ['material_id'],
  // captions / transcript / srt / text 四选一，交给 applyMutation 校验。
  add_caption_layer: [],
  modify_caption_layer: ['material_id'],
  remove_caption_layer: ['material_id'],
  // animation_id 与 animations 二选一、cues 与 text 二选一，都交给 applyMutation 校验。
  add_text_animation_layer: [],
  modify_text_animation_layer: ['material_id'],
  remove_text_animation_layer: ['material_id']
}

const MEDIA_ANIMATION_SLOT = {
  type: ['object', 'null'],
  properties: {
    id: { type: 'string', description: 'Media animation preset id for this phase.' },
    duration_ms: { type: 'number', description: 'Optional duration override in milliseconds. Uses the preset default when omitted.' }
  },
  required: ['id'],
  additionalProperties: false
}

const EXTRA_TOOLS: Tool[] = [
  {
    name: 'create_project',
    description: `Create an empty editing project. Call it in exactly two cases: the user explicitly asks for a new project, or list_project shows this workspace has no project yet. In every other case edit the existing project in place — list_project to find it, query_project to read it, modify_* to change it. Never create a new project to try a variation, to keep a backup or to compare versions: a new project_id only multiplies the work and leaves the real one untouched. Omitting project_id uses the default project.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id (letters, digits, underscore, hyphen).' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        width: { type: 'integer', description: 'Canvas width, default 1080. Must be even.' },
        height: { type: 'integer', description: 'Canvas height, default 1920. Must be even.' },
        fps: { type: 'integer', description: 'Frame rate, default 30.' },
        name: { type: 'string', description: 'Optional project name.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'query_project',
    description: `Read the project structure: canvas, duration, and every segment's material_id, segment_id and time range, plus configured media_animations, video_effects, transition_in, or a flower-text or title-template preset_id and props. Call it first to get material_id before modifying anything. ${VECTCUT_PROJECT_GUIDANCE}`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'set_media_animation',
    description: 'Set live visual animation on an existing image or video clip. Choose preset ids with list_media_animations. Set an in, out or combo phase with {id, duration_ms?}; omitted phases stay unchanged, a null phase clears just that phase, and animations: null clears all phases. This does not change source trim, clip keyframes or audio. Check the motion with a short record_project_preview.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Existing project id; defaults to the default project.' },
        material_id: { type: 'string', description: 'Image or video material_id from query_project.' },
        animations: {
          type: ['object', 'null'],
          properties: { in: MEDIA_ANIMATION_SLOT, out: MEDIA_ANIMATION_SLOT, combo: MEDIA_ANIMATION_SLOT },
          description: 'Phase updates, or null to clear all media animation.',
          additionalProperties: false
        }
      },
      required: ['material_id', 'animations'],
      additionalProperties: false
    }
  },
  {
    name: 'list_project',
    description: `List the editing projects that already exist in this workspace: project_id, name, path, canvas, duration and segment count. Call it first when the user refers to an existing project, instead of guessing a project_id; pass the project_id it returns to every other tool.`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'list_project_fonts',
    description: 'List the bundled fonts with their ids and names. The font of add_text accepts only ids or names returned here.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'open_project_preview',
    description: `Open (or reuse) the project preview tab in the artifact panel: real playback with picture and sound. The tab follows project.json changes on its own. Screenshots and recordings open it themselves, so you rarely need to call this.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'capture_project_preview',
    description: `Return composed timeline stills at the requested times. Reuse the project preview tab only if it is already open, ready and in the foreground; otherwise render the same frames offscreen. Never opens, activates or restores a window. The result reports source (window or offscreen). Use for position, size, cropping, stacking and fonts; use record_project_preview for motion or audio. At most ${PROJECT_PREVIEW_LIMITS.frames} times per call.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        times: { type: 'array', items: { type: 'number' }, description: 'Sample times in seconds on the project timeline.' },
        time: { type: 'number', description: 'Single sample time in seconds; used when times is omitted.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'export_project_video',
    description: `Export the final video: renders the whole timeline frame by frame off-screen and writes an MP4 at the canvas resolution with synced audio into the workspace. Use it when the user asks to export, render or deliver the finished video; never substitute a recording. It is the most expensive tool: the whole timeline is re-rendered, about 2 minutes for a 21 s 1080x1920 project, longer for longer or larger projects. In a normal flow it runs once at the very end — to check the result in between, always record a clip with record_project_preview (seconds, not minutes); do not use export as acceptance, or every edit costs minutes of waiting. Before exporting, confirm in the short preview that captions, animation and audio sync are right; a problem found after export means re-rendering everything. Cost grows with duration and resolution. Refuses to overwrite an existing file.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        output_path: { type: 'string', description: 'Output .mp4 path inside the workspace. Defaults to exports/<project>-<timestamp>.mp4.' },
        outputPath: { type: 'string', description: 'Alias of output_path.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'record_project_preview',
    description: `Create a short preview MP4 with picture and project audio. Record the preview tab (including playback controls and tracks) only when this project's tab is already open and in the foreground. Otherwise render just the requested range offscreen (composition only, no UI). Never opens or activates a window. If the tab is hidden while recording, discard the take and switch to offscreen. Reports source (window or offscreen); default range is up to 3 seconds. Offscreen ranges are limited to ${PROJECT_PREVIEW_LIMITS.clipSeconds} seconds; keep motion and audio checks to 2–3 seconds. Use export_project_video for final delivery. Refuses to overwrite an existing file.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        from: { type: 'number', description: 'Start time in seconds on the project timeline. Defaults to 0.' },
        to: { type: 'number', description: 'Exclusive end, in seconds. Defaults to 3 seconds after from, capped at the project duration.' },
        fps: { type: 'integer', description: 'Capture frame rate, 1-60. Defaults to the project fps.' },
        rate: { type: 'number', description: 'Preview playback rate, 0.25-4. Defaults to 1 (real time).' },
        output_path: { type: 'string', description: 'Output .mp4 path inside the workspace. Defaults to previews/record-<timestamp>.mp4.' },
        outputPath: { type: 'string', description: 'Alias of output_path.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'control_project_preview',
    description: `Drive the preview tab live: play/pause, seek to a time, rate for playback speed, volume for monitor loudness, state to read the current playback state (cursor/playing/duration/rate/volume/levels). Playback is real time and asynchronous: after play, poll with action=state instead of waiting for it to finish. To verify animation and audio sync, prefer record_project_preview.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        action: { type: 'string', enum: ['play', 'pause', 'seek', 'rate', 'volume', 'state'], description: 'Preview command to run.' },
        time: { type: 'number', description: 'Target time in seconds for seek.' },
        rate: { type: 'number', description: 'Playback rate for rate, 0.25-4. Only affects live preview, never recordings.' },
        volume: { type: 'number', description: 'Monitor volume for volume, 0-1. Never affects recording loudness.' }
      },
      required: ['action'],
      additionalProperties: true
    }
  },
  {
    name: 'add_code_layer',
    description: `Add a code animation layer: its default export is a Remotion component that the preview tab and the final export both render live — never render it to an MP4 first and paste that back as a video. Pass exactly one of component (a remocn component name from remocn search_components: the compiler resolves its registry source, its @/lib/remocn and @/components/remocn dependencies and its npm dependencies from the offline bundle, so nothing is written to the workspace and nothing is installed), code (inline TSX) or code_file (path to a workspace file; preferred over inline code, no need to resend the source). Allowed imports: react, react/jsx-runtime, vectcut (asset), the whole remotion namespace, @remocn/<name> with its @/lib/remocn and @/components/remocn dependencies, the bundled packages @remotion/paths, @remotion/transitions, @remotion/captions, @paper-design/shaders-react, lucide-react, culori, date-fns, swr, or relative paths inside the workspace resolved from the code_file directory (workspace root for inline code). Google Fonts requested by a remocn component — through @remotion/google-fonts or an @fontsource/<package> CSS import — load from the offline bundle, never from the network; a family that is not bundled falls back to the project CJK font, so offline renders never hang. Media (video/image/audio/font) cannot be referenced by a raw src path — at render time it would resolve into the app bundle directory and 404; put the files in the workspace, register them in assets, then in code import { asset } from 'vectcut' and call asset('<workspace-relative path>') for the URL; a remocn component that reads images through staticFile gets its own template images from the offline bundle, and only images that are not bundled need to be registered in assets. The source is compiled before the layer is saved, so a compile error (unsupported import, import escaping the workspace, hardcoded src, unregistered staticFile) returns immediately and adds nothing. The host already wraps the layer in a Sequence and applies its position/scale/rotation/alpha, so the component only fills the frame: useCurrentFrame() starts at 0 at the layer start and useVideoConfig() gives the project width/height/fps. props are passed to the component unchanged; change them later with modify_code_layer instead of removing and re-adding the layer. Times are start/end or target_start+duration. After adding, record a clip with record_project_preview to see the real effect; a static screenshot cannot show animation.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        component: { type: 'string', description: 'remocn component name (for example abacus-count) installed straight from the offline registry. Mutually exclusive with code and code_file.' },
        component_export: { type: 'string', description: 'Export name to install when the component file exports several candidates. Defaults to the export matching the component name.' },
        componentExport: { type: 'string', description: 'Alias of component_export.' },
        code: { type: 'string', description: 'Inline TSX source whose default export is a Remotion component. Mutually exclusive with code_file and component.' },
        code_file: { type: 'string', description: 'Path to a .tsx/.ts file inside the workspace holding the layer source. Preferred over code: no need to resend the source. Mutually exclusive with code and component.' },
        codeFile: { type: 'string', description: 'Alias of code_file.' },
        assets: { type: 'array', items: { type: 'string' }, description: 'Workspace files the layer loads through asset() from \'vectcut\' or through staticFile in a remocn component.' },
        name: { type: 'string', description: 'Layer name shown on the track panel.' },
        props: { type: 'object', description: 'Props passed to the component.' },
        start: { type: 'number', description: 'Timeline start seconds. Defaults to 0.' },
        target_start: { type: 'number', description: 'Alias of start.' },
        end: { type: 'number', description: 'Timeline end seconds; or use duration.' },
        duration: { type: 'number', description: 'Layer duration seconds when end is omitted.' },
        track_name: { type: 'string', description: 'Optional track name; overlapping layers auto-move to a free lane.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'modify_code_layer',
    description: `Change a code layer in place: props are merged into the current props, so a remocn component's text, colors or numbers change without recompiling or re-adding the layer, and the preview tab picks the change up on its own. For a static flower-text preset, props accepts only text, x, y, size. For a static title-template preset from text-template, props accepts only texts (replace the ordered array of text slots), x, y, size. Position and size are normalized fractions; neither type's preset ID nor source can be replaced. For scripted layers, code or code_file replaces the layer source and recompiles it under the same material_id, so a layer added from a workspace file can be reloaded after editing that file — never remove and re-add a layer just to change its code. The new source is compiled before it is stored, so a compile error returns immediately and leaves the previous code in place. name renames the layer; start, end or duration move it on the timeline. An overlapping layer moves to a free lane by itself.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        material_id: { type: 'string', description: 'The code layer material_id from add_code_layer, add_flower_text_preset, add_text_template_preset, or query_project.' },
        materialId: { type: 'string', description: 'Alias of material_id.' },
        code: { type: 'string', description: 'Inline TSX source whose default export is a Remotion component. Mutually exclusive with code_file.' },
        code_file: { type: 'string', description: 'Path to a .tsx/.ts file inside the workspace holding the layer source; the file is read again and replaces the stored code. Mutually exclusive with code.' },
        codeFile: { type: 'string', description: 'Alias of code_file.' },
        props: { type: 'object', description: 'Props merged into the current props of the layer.' },
        name: { type: 'string', description: 'New layer name shown on the track panel.' },
        start: { type: 'number', description: 'New timeline start seconds.' },
        end: { type: 'number', description: 'New timeline end seconds.' },
        duration: { type: 'number', description: 'New duration seconds when end is omitted.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'remove_code_layer',
    description: `Remove a scripted code layer or a static flower-text or title-template preset and reclaim its material.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        material_id: { type: 'string', description: 'The code layer material_id from add_code_layer, add_flower_text_preset, add_text_template_preset, or query_project.' },
        materialId: { type: 'string', description: 'Alias of material_id.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'add_caption_layer',
    description: `Add an animated caption layer: template_id picks a caption animation preset and the words are drawn live in the preview tab and in the final export, so a style or wording change later is a single edit instead of a re-render. Give exactly one source: transcript (the subtitle-recognition transcript object, or a workspace path to its sre_*.json artifact — per-word timing comes straight from it, so no script is needed to convert it), captions (array of {text, start_ms, end_ms, words?} in milliseconds), srt (inline SRT text or a local .srt path) or text with end_ms. start places the layer on the timeline in seconds and time_offset shifts every cue. style accepts font_id, font_size, color, highlight_color, position (top/center/bottom), padding, stroke_width, stroke_color, shadow_color, shadow_blur, max_tokens_per_page; call list_caption_templates for the template ids and preview_caption_template to see a template's 3×3 contact sheet, and list_project_fonts for font ids. This tool is for speech-synchronized captions only; independent keyword emphasis, text stickers and full-screen motion graphics belong to remocn (search_components, then add_code_layer({component})). Without per-word timestamps the word timing is estimated from the cue intervals. Verify the animation with record_project_preview: a still screenshot cannot show it.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        template_id: { type: 'string', description: 'Caption animation template id from list_caption_templates.' },
        templateId: { type: 'string', description: 'Alias of template_id.' },
        captions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Caption text.' },
              start_ms: { type: 'number', description: 'Start in milliseconds on the project timeline.' },
              end_ms: { type: 'number', description: 'End in milliseconds.' },
              words: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    text: { type: 'string' },
                    start_ms: { type: 'number' },
                    end_ms: { type: 'number' }
                  },
                  required: ['text', 'start_ms', 'end_ms']
                },
                description: 'Optional per-word timing; the words must cover the whole caption text.'
              }
            },
            required: ['text', 'start_ms', 'end_ms']
          },
          description: 'Cues with millisecond timing; mutually exclusive with srt and text.'
        },
        srt: { type: 'string', description: 'Inline SRT text or a local .srt path; mutually exclusive with captions, transcript and text.' },
        transcript: {
          oneOf: [{ type: 'object' }, { type: 'string' }],
          description: 'Subtitle-recognition transcript: the `transcript` object (words[]/utterances[] with millisecond start/end) or a workspace path to the sre_*.json artifact; mutually exclusive with captions, srt and text. Word timing is taken from it as is.'
        },
        text: { type: 'string', description: 'Single caption text; requires end_ms.' },
        start_ms: { type: 'number', description: 'Start in milliseconds for the single text source. Defaults to 0.' },
        end_ms: { type: 'number', description: 'End in milliseconds for the single text source.' },
        start: { type: 'number', description: 'Timeline start of the layer in seconds. Defaults to 0.' },
        time_offset: { type: 'number', description: 'Seconds added to every cue.' },
        style: { type: 'object', description: 'Style overrides: font_id, font_size, color, highlight_color, position, padding, stroke_width, stroke_color, shadow_color, shadow_blur, max_tokens_per_page.' },
        name: { type: 'string', description: 'Layer name shown on the track panel.' },
        track_name: { type: 'string', description: 'Optional track name; overlapping layers auto-move to a free lane.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'modify_caption_layer',
    description: `Change an existing animated caption layer in place, keeping its material_id: template_id swaps the animation preset, style overrides single fields (colors, size, position, font, tokens per page), captions/transcript/srt/text replace the words, start/end move the layer. Only the fields you pass change, so tweaking a caption animation costs one call and never a re-render.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        material_id: { type: 'string', description: 'The caption layer material_id returned by add_caption_layer.' },
        materialId: { type: 'string', description: 'Alias of material_id.' },
        template_id: { type: 'string', description: 'New caption animation template id.' },
        templateId: { type: 'string', description: 'Alias of template_id.' },
        style: { type: 'object', description: 'Style fields to override; omitted fields keep their current value (template defaults apply when the template changes).' },
        captions: { type: 'array', items: { type: 'object' }, description: 'Replacement cues with millisecond timing.' },
        transcript: { oneOf: [{ type: 'object' }, { type: 'string' }], description: 'Replacement subtitle-recognition transcript object or sre_*.json path.' },
        srt: { type: 'string', description: 'Replacement inline SRT text or local .srt path.' },
        text: { type: 'string', description: 'Replacement single caption text; requires end_ms.' },
        start_ms: { type: 'number', description: 'Start in milliseconds for the single text source.' },
        end_ms: { type: 'number', description: 'End in milliseconds for the single text source.' },
        start: { type: 'number', description: 'New timeline start of the layer in seconds.' },
        end: { type: 'number', description: 'New timeline end of the layer in seconds.' },
        time_offset: { type: 'number', description: 'Seconds added to every replacement cue.' },
        name: { type: 'string', description: 'New layer name shown on the track panel.' },
        track_name: { type: 'string', description: 'Move the layer to this track.' }
      },
      required: ['material_id'],
      additionalProperties: true
    }
  },
  {
    name: 'remove_caption_layer',
    description: `Remove an animated caption layer and reclaim its material.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        material_id: { type: 'string', description: 'The caption layer material_id returned by add_caption_layer.' },
        materialId: { type: 'string', description: 'Alias of material_id.' }
      },
      required: ['material_id'],
      additionalProperties: true
    }
  },
  {
    name: 'add_text_animation_layer',
    description: `Add a text animation layer: the words are drawn live in the preview tab and in the final export with a Jianying-style animation preset, so changing the animation, the wording or the timing later is a single edit instead of a re-render. Pick the animation with list_text_animations (its embedded 3×3 contact sheets) and preview_text_animation; pass animation_id (it fills the phase it belongs to: in / loop / out) or animations ({in, loop, out} with null to leave a phase empty). Give exactly one source: cues (array of {text, start_ms, end_ms, animations?} in milliseconds relative to the layer start; each cue may override the phases) or text with end_ms. start places the layer on the timeline in seconds and time_offset shifts every cue. style accepts font_id, font_size (12-400, 120 is the default title size), color, highlight_color, background_color, stroke_width, stroke_color, shadow_color, shadow_blur, position_x and position_y (anchor fractions 0-1). Use this for animated titles, keyword emphasis and sticker-like text; speech-synchronized subtitles belong to add_caption_layer. Verify the motion with record_project_preview: a still screenshot cannot show it.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        animation_id: { type: 'string', description: 'Animation id from list_text_animations; it fills its own phase (in / loop / out).' },
        animationId: { type: 'string', description: 'Alias of animation_id.' },
        animations: {
          type: 'object',
          properties: {
            in: { type: ['string', 'null'], description: 'Entrance animation id, or null for none.' },
            loop: { type: ['string', 'null'], description: 'Hold animation id, or null for none.' },
            out: { type: ['string', 'null'], description: 'Exit animation id, or null for none.' }
          },
          description: 'Phase selection; mutually exclusive with animation_id.'
        },
        cues: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Cue text; use \\n for a line break.' },
              start_ms: { type: 'number', description: 'Start in milliseconds relative to the layer start.' },
              end_ms: { type: 'number', description: 'End in milliseconds relative to the layer start.' },
              animations: { type: 'object', description: 'Optional per-cue phases overriding the layer animations.' }
            },
            required: ['text', 'start_ms', 'end_ms']
          },
          description: 'Ordered non-overlapping cues; mutually exclusive with text.'
        },
        text: { type: 'string', description: 'Single text; requires end_ms.' },
        start_ms: { type: 'number', description: 'Start in milliseconds for the single text source. Defaults to 0.' },
        end_ms: { type: 'number', description: 'End in milliseconds for the single text source.' },
        start: { type: 'number', description: 'Timeline start of the layer in seconds. Defaults to 0.' },
        target_start: { type: 'number', description: 'Alias of start.' },
        time_offset: { type: 'number', description: 'Seconds added to every cue.' },
        style: { type: 'object', description: 'Style overrides: font_id, font_size, color, highlight_color, background_color, stroke_width, stroke_color, shadow_color, shadow_blur, position_x, position_y.' },
        name: { type: 'string', description: 'Layer name shown on the track panel.' },
        track_name: { type: 'string', description: 'Optional track name; overlapping layers auto-move to a free lane.' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'modify_text_animation_layer',
    description: `Change an existing text animation layer in place, keeping its material_id: animation_id or animations swaps the animation, style overrides single fields, cues or text replace the words, start/end move the layer. Only the fields you pass change. Passing animation_id or animations without cues applies the new phases to every existing cue; send cues again to keep per-cue overrides.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        material_id: { type: 'string', description: 'The text animation layer material_id returned by add_text_animation_layer.' },
        materialId: { type: 'string', description: 'Alias of material_id.' },
        animation_id: { type: 'string', description: 'New animation id; it fills its own phase.' },
        animationId: { type: 'string', description: 'Alias of animation_id.' },
        animations: { type: 'object', description: 'New phase selection {in, loop, out}; null clears a phase.' },
        cues: { type: 'array', items: { type: 'object' }, description: 'Replacement cues with millisecond timing relative to the layer start.' },
        text: { type: 'string', description: 'Replacement single text; requires end_ms.' },
        start_ms: { type: 'number', description: 'Start in milliseconds for the single text source.' },
        end_ms: { type: 'number', description: 'End in milliseconds for the single text source.' },
        start: { type: 'number', description: 'New timeline start of the layer in seconds.' },
        end: { type: 'number', description: 'New timeline end of the layer in seconds.' },
        time_offset: { type: 'number', description: 'Seconds added to every replacement cue.' },
        style: { type: 'object', description: 'Style fields to override; omitted fields keep their current value.' },
        name: { type: 'string', description: 'New layer name shown on the track panel.' },
        track_name: { type: 'string', description: 'Move the layer to this track.' }
      },
      required: ['material_id'],
      additionalProperties: true
    }
  },
  {
    name: 'remove_text_animation_layer',
    description: `Remove a text animation layer and reclaim its material.`,
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'Optional project id.' },
        projectId: { type: 'string', description: 'Alias of project_id.' },
        material_id: { type: 'string', description: 'The text animation layer material_id returned by add_text_animation_layer.' },
        materialId: { type: 'string', description: 'Alias of material_id.' }
      },
      required: ['material_id'],
      additionalProperties: true
    }
  }
]

type Envelope = { provider: 'vectcut'; action: string; success: boolean; error: string | null; output: unknown }

const envelope = (action: string, output: unknown): Envelope => ({ provider: 'vectcut', action, success: true, error: null, output })
const failure = (action: string, error: string): Envelope => ({ provider: 'vectcut', action, success: false, error, output: null })

function normalizeArgs(toolName: string, args: Record<string, unknown>): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue
    const canonical = ARG_ALIASES[key]
    if (canonical) {
      if (body[canonical] === undefined) body[canonical] = value
      continue
    }
    body[key] = value
  }
  if (toolName === 'add_batch_text' && body.ends === undefined && body.end !== undefined) body.ends = body.end
  return body
}

function ensureRequiredFields(toolName: string, body: Record<string, unknown>): void {
  for (const key of REQUIRED_FIELDS[toolName] ?? []) {
    const value = body[key]
    const missing = value === undefined || value === null ||
      (typeof value === 'string' && !value.trim()) ||
      (Array.isArray(value) && value.length === 0)
    if (missing) throw new Error(`'${key}' is required for ${toolName}`)
  }
}

function summarize(project: Project) {
  return {
    project_id: project.id,
    name: project.name,
    canvas: project.canvas_config,
    fps: project.fps,
    duration: seconds(project.duration),
    tracks: project.tracks.map((track) => ({
      name: track.name,
      type: track.type,
      render_index: track.render_index,
      segments: track.segments.map((segment) => {
        const material = [...project.materials.videos, ...project.materials.audios, ...project.materials.texts, ...project.materials.codes, ...(project.materials.captions ?? []), ...(project.materials.textAnimations ?? [])].find((item) => item.id === segment.material_id)
        const text = material && 'content' in material ? (JSON.parse(material.content) as { text?: string }).text : undefined
        return {
          material_id: segment.material_id,
          segment_id: segment.id,
          kind: material?.type,
          name: material && 'name' in material ? material.name : undefined,
          template_id: material && 'template_id' in material ? material.template_id : undefined,
          animations: material && 'animations' in material ? material.animations : undefined,
          media_animations: segment.media_animations,
          video_effects: segment.video_effects,
          transition_in: segment.transition_in,
          component: material && 'component' in material ? material.component : undefined,
          preset_id: material?.type === 'code' ? material.flower_text_preset_id ?? material.title_template_preset_id : undefined,
          props: material && 'props' in material ? material.props : undefined,
          source: material && 'path' in material ? path.basename(material.path) : undefined,
          text,
          target_start: seconds(segment.target_timerange.start),
          target_duration: seconds(segment.target_timerange.duration),
          source_start: seconds(segment.source_timerange.start),
          source_duration: seconds(segment.source_timerange.duration),
          speed: segment.speed,
          volume: segment.volume,
          transform: segment.clip.transform,
          scale: segment.clip.scale,
          keyframes: segment.common_keyframes.length
        }
      })
    }))
  }
}

export class VectCutProjectServer {
  public mcpServer: McpServer
  private store: ProjectStore
  private resolver: MediaResolver

  constructor(private workspacePath: string = process.env.WORKSPACE_ROOT || process.cwd(), private readonly runtimeSessionId?: string) {
    this.store = projectStoreFor(workspacePath)
    this.resolver = new MediaResolver(workspacePath)
    this.mcpServer = new McpServer({ name: 'vectcut-project', version: '1.0.0' }, { capabilities: { tools: {} }, instructions: VECTCUT_PROJECT_INSTRUCTIONS })
    this.mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [...VECTCUT_PROJECT_TOOLS, ...EXTRA_TOOLS] }))
    this.mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const name = request.params.name
      const body = normalizeArgs(name, (request.params.arguments ?? {}) as Record<string, unknown>)
      const deadline = new AbortController()
      const timer = setTimeout(() => deadline.abort(new Error('剪辑工程预览超时')), callDeadlineMs(name, body))
      const signal = extra.signal ? AbortSignal.any([extra.signal, deadline.signal]) : deadline.signal
      try {
        const result = await this.dispatch(name, body, signal, extra as ToolExecutionExtra)
        return result
      } catch (error) {
        const message = String(signal.aborted ? signal.reason : error instanceof Error ? error.message : error).slice(0, 2048)
        logger.warn('vectcut-project 调用失败', { tool: name, error: message })
        return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(failure(name, message)) }] }
      } finally {
        clearTimeout(timer)
      }
    })
  }

  /** 把工程登记进产物索引，渲染进程的产物面板据此列出「剪辑工程」卡片。 */
  private async registerProjectArtifact(project: Project) {
    if (!this.runtimeSessionId?.trim()) return
    try {
      const { registerArtifact } = await import('@main/services/artifactIndex')
      const { windowService } = await import('@main/services/WindowService')
      const artifact = registerArtifact({
        type: 'project',
        runtimeSessionId: this.runtimeSessionId,
        projectId: project.id,
        name: project.name,
        filePath: this.store.projectPath(project.id),
        workspaceRoot: this.workspacePath
      })
      windowService.getMainWindow()?.webContents.send('app:artifact-registered', artifact)
    } catch (error) {
      logger.warn('登记剪辑工程产物失败', { error: error instanceof Error ? error.message : String(error) })
    }
  }

  public async addFlowerTextPreset(input: FlowerTextPresetInput & { project_id?: string }, signal?: AbortSignal) {
    return this.addStaticCodePreset(input.project_id, 'flower_text_preset_id', (project) => insertFlowerTextPreset(project, input), signal)
  }

  public async addTitleTemplatePreset(input: TitleTemplatePresetInput & { project_id?: string }, signal?: AbortSignal) {
    return this.addStaticCodePreset(input.project_id, 'title_template_preset_id', (project) => insertTitleTemplatePreset(project, input), signal)
  }

  public async setVideoEffects(input: { project_id?: string; material_id: string; effects: unknown }, signal?: AbortSignal, readRoots: string[] = []) {
    signal?.throwIfAborted()
    if (typeof input.material_id !== 'string' || !input.material_id.trim()) {
      throw new Error('material_id 必须是非空字符串')
    }
    const materialId = input.material_id.trim()
    const projectId = input.project_id?.trim() || DEFAULT_PROJECT_ID
    const projectFile = this.store.projectPath(projectId)
    const validateProjectPath = async () => {
      await validatePath(path.resolve(path.dirname(projectFile)), this.workspacePath)
      await validatePath(path.resolve(projectFile), this.workspacePath)
      signal?.throwIfAborted()
    }
    await validateProjectPath()
    // Passing an explicit id (including default) prevents implicit project creation.
    const { project, result } = await this.store.transact(projectId, undefined, async (current) => {
      await validateProjectPath()
      if (current.id !== projectId) throw new Error(`project.json 中的 id 与 project_id 不匹配：${projectId}`)
      const found = findSegment(current, materialId)
      const material = current.materials.videos.find((item) => item.id === materialId)
      if (!found || found.track.type !== 'video' || (material?.type !== 'photo' && material?.type !== 'video')) {
        throw new Error(`material_id 必须是已有的图片或视频片段：${materialId}`)
      }
      const requests = normalizeVideoEffects(input.effects, material.type === 'photo' ? 'image' : 'video', seconds(found.segment.target_timerange.duration))
      let effects = requests
      if (requests.some(effect => effect.auto_face)) {
        const { analyzeFaceEffects, resolveSource } = await import('./video-effects/face-analysis')
        const source = await resolveSource(material.path, this.workspacePath, readRoots)
        effects = await analyzeFaceEffects(requests, source, found.segment, current, signal)
        await validateProjectPath()
      }
      if (effects.length) found.segment.video_effects = effects
      else delete found.segment.video_effects
      return { material_id: materialId, video_effects: effects }
    })
    await this.registerProjectArtifact(project)
    return { project_id: project.id, ...result }
  }

  public async setVideoTransition(input: { project_id?: string; from_material_id: string; to_material_id: string; transition: unknown }, signal?: AbortSignal) {
    signal?.throwIfAborted()
    if (typeof input.from_material_id !== 'string' || !input.from_material_id.trim() ||
        typeof input.to_material_id !== 'string' || !input.to_material_id.trim()) {
      throw new Error('from_material_id 和 to_material_id 必须是非空字符串')
    }
    const fromId = input.from_material_id.trim()
    const toId = input.to_material_id.trim()
    if (fromId === toId) throw new Error('转场需要两个不同的片段')
    const projectId = input.project_id?.trim() || DEFAULT_PROJECT_ID
    const projectFile = this.store.projectPath(projectId)
    const validateProjectPath = async () => {
      await validatePath(path.resolve(path.dirname(projectFile)), this.workspacePath)
      await validatePath(path.resolve(projectFile), this.workspacePath)
      signal?.throwIfAborted()
    }
    await validateProjectPath()
    const { project, result } = await this.store.transact(projectId, undefined, async (current) => {
      await validateProjectPath()
      if (current.id !== projectId) throw new Error(`project.json 中的 id 与 project_id 不匹配：${projectId}`)
      const picture = (id: string) => {
        const found = findSegment(current, id)
        const material = current.materials.videos.find((item) => item.id === id)
        if (!found || found.track.type !== 'video' || (material?.type !== 'photo' && material?.type !== 'video')) {
          throw new Error(`material_id 必须是已有的图片或视频片段：${id}`)
        }
        return found
      }
      const outgoing = picture(fromId)
      const incoming = picture(toId)
      if (input.transition === null) {
        // Clearing a known attachment is allowed even if a later edit invalidated its cut.
        if (incoming.segment.transition_in?.from_segment_id !== outgoing.segment.id) {
          throw new Error('这两个片段没有已关联的转场')
        }
        delete incoming.segment.transition_in
      } else {
        if (outgoing.track !== incoming.track) throw new Error('转场必须连接同一轨道上的两个片段')
        // Timing edits do not always re-sort the segment array. Compare in timeline order.
        const ordered = [...incoming.track.segments].sort((a, b) => a.target_timerange.start - b.target_timerange.start)
        if (ordered[ordered.indexOf(incoming.segment) - 1] !== outgoing.segment || !isTouchingCut(outgoing.segment, incoming.segment)) {
          throw new Error('转场必须连接直接相邻且时间精确相接的片段（from 在 to 之前）')
        }
        const maxDuration = seconds(Math.min(outgoing.segment.target_timerange.duration, incoming.segment.target_timerange.duration))
        const transition = normalizeVideoTransition(input.transition, outgoing.segment.id, maxDuration)
        if (!transition || Math.min(transition.duration, maxDuration) * current.fps < 2) {
          throw new Error('转场时长必须至少覆盖工程的两帧')
        }
        incoming.segment.transition_in = { ...transition, duration: Math.min(transition.duration, maxDuration) }
      }
      return { from_material_id: fromId, to_material_id: toId, transition_in: incoming.segment.transition_in ?? null }
    })
    await this.registerProjectArtifact(project)
    return { project_id: project.id, ...result }
  }

  private async addStaticCodePreset(
    requestedProjectId: string | undefined,
    presetKey: 'flower_text_preset_id' | 'title_template_preset_id',
    insert: (project: Project) => { material_id: string; track_name: string },
    signal?: AbortSignal
  ) {
    signal?.throwIfAborted()
    const projectId = requestedProjectId?.trim() || DEFAULT_PROJECT_ID
    const projectFile = this.store.projectPath(projectId)
    const validateProjectPath = async () => {
      await validatePath(path.resolve(path.dirname(projectFile)), this.workspacePath)
      await validatePath(path.resolve(projectFile), this.workspacePath)
      signal?.throwIfAborted()
    }
    await validateProjectPath()
    // Pass an explicit id so an add never creates a missing default project.
    const { project, result } = await this.store.transact(projectId, undefined, async (current) => {
      await validateProjectPath()
      if (current.id !== projectId) throw new Error(`project.json 中的 id 与 project_id 不匹配：${projectId}`)
      return insert(current)
    })
    await this.registerProjectArtifact(project)
    const material = project.materials.codes.find((item) => item.id === result.material_id)!
    return {
      project_id: project.id,
      path: this.store.projectPath(project.id),
      duration: seconds(project.duration),
      ...result,
      preset_id: material[presetKey],
      props: material.props
    }
  }

  private requireSession() {
    const sessionId = this.runtimeSessionId?.trim()
    if (!sessionId) throw new Error('剪辑工程预览需要会话上下文，请在会话中调用')
    return sessionId
  }

  private async dispatch(name: string, body: Record<string, unknown>, signal: AbortSignal, extra?: ToolExecutionExtra) {
    const projectId = typeof body.project_id === 'string' && body.project_id.trim() ? body.project_id.trim() : undefined

    if (name === 'list_project_fonts') {
      const fonts = await loadCaptionFonts(path.join(getResourcePath(), 'fonts'))
      const output = fonts.map((font) => ({ id: font.id, family: font.family, group: font.group, supports_cjk: font.supports_cjk, variable: font.variable }))
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, { fonts: output })) }] }
    }

    if (name === 'list_project') {
      const projects = await this.store.list()
      const output = projects.map((project) => ({
        project_id: project.id,
        name: project.name,
        path: this.store.projectPath(project.id),
        canvas: project.canvas_config,
        fps: project.fps,
        duration: seconds(project.duration),
        segment_count: project.tracks.reduce((total, track) => total + track.segments.length, 0)
      }))
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, { projects: output })) }] }
    }

    if (name === 'create_project') {
      const width = Number(body.width ?? 1080)
      const height = Number(body.height ?? 1920)
      const fps = Number(body.fps ?? 30)
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width % 2 || height % 2) {
        throw new Error('width/height 必须是偶数整数')
      }
      if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('fps 必须是 1-60 的整数')
      const project = await this.store.create({ projectId, width, height, fps, name: typeof body.name === 'string' ? body.name : undefined })
      await this.registerProjectArtifact(project)
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, { project_id: project.id, path: this.store.projectPath(project.id), canvas: project.canvas_config, fps: project.fps })) }] }
    }

    if (name === 'query_project') {
      const project = await this.store.loadOrCreate(projectId)
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, { ...summarize(project), path: this.store.projectPath(project.id) })) }] }
    }

    if (name === 'set_media_animation') {
      ensureRequiredFields(name, body)
      if (typeof body.material_id !== 'string') throw new Error('material_id 必须是字符串')
      if (body.animations === undefined) throw new Error("'animations' is required for set_media_animation")
      const materialId = body.material_id.trim()
      // Use an explicit id even for the default project: transact must not create a missing project for an edit.
      const { project, result } = await this.store.transact(projectId ?? DEFAULT_PROJECT_ID, undefined, (current) => {
        const found = findSegment(current, materialId)
        const material = current.materials.videos.find((item) => item.id === materialId)
        if (!found || found.track.type !== 'video' || (material?.type !== 'photo' && material?.type !== 'video')) {
          throw new Error(`material_id 必须是已有的图片或视频片段：${materialId}`)
        }
        const animations = resolveMediaAnimations(body.animations, material.type === 'photo' ? 'image' : 'video', found.segment.media_animations)
        if (animations && Object.keys(animations).length) found.segment.media_animations = animations
        else delete found.segment.media_animations
        return { material_id: materialId, media_animations: found.segment.media_animations ?? null }
      })
      await this.registerProjectArtifact(project)
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, { project_id: project.id, ...result })) }] }
    }

    if (name === 'open_project_preview') {
      const project = await this.store.loadOrCreate(projectId)
      const { openProjectPreview } = await import('./vectcut-project/previewTab')
      const size = await openProjectPreview(this.store.projectPath(project.id), this.workspacePath, this.requireSession())
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, { project_id: project.id, path: this.store.projectPath(project.id), preview: size, duration: seconds(project.duration) })) }] }
    }

    if (name === 'capture_project_preview') {
      const project = await this.store.loadOrCreate(projectId)
      const durationSeconds = seconds(project.duration)
      if (durationSeconds <= 0) throw new Error('剪辑工程时间线为空，先添加片段再预览')
      const times = Array.isArray(body.times) && body.times.length
        ? (body.times as unknown[]).map(Number)
        : [Number(body.time ?? Math.min(durationSeconds / 2, Math.max(0, durationSeconds - 0.001)))]
      if (times.length > PROJECT_PREVIEW_LIMITS.frames) throw new Error(`一次最多采样 ${PROJECT_PREVIEW_LIMITS.frames} 帧`)
      for (const time of times) {
        if (!Number.isFinite(time) || time < 0 || time >= durationSeconds) {
          throw new Error(`采样时间必须在 [0, ${durationSeconds.toFixed(3)}) 秒内：${time}`)
        }
      }
      const { captureForegroundPreviewFrames } = await import('./vectcut-project/previewTab')
      const foreground = await captureForegroundPreviewFrames(this.store.projectPath(project.id), times, signal)
      signal.throwIfAborted()
      const source = foreground ? 'window' : 'offscreen'
      const { captureProjectFrames } = await import('./vectcut-project/render')
      const frames = foreground ?? await Promise.all((await captureProjectFrames(project, times, this.workspacePath, signal, { preview: true }))
        .map(async ({ time, png }) => ({ time, jpeg: await sharp(png).jpeg({ quality: 85 }).toBuffer() })))
      signal.throwIfAborted()
      const content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] = [
        { type: 'text', text: JSON.stringify(envelope(name, { project_id: project.id, source, frames: frames.map((frame) => ({ time: frame.time, bytes: frame.jpeg.byteLength })) })) }
      ]
      for (const frame of frames) {
        if (frame.jpeg.byteLength <= PROJECT_PREVIEW_LIMITS.inlineBytes) {
          content.push({ type: 'image', data: frame.jpeg.toString('base64'), mimeType: 'image/jpeg' })
        }
      }
      return { content }
    }

    if (name === 'export_project_video') {
      const project = await this.store.loadOrCreate(projectId)
      if (seconds(project.duration) <= 0) throw new Error('剪辑工程时间线为空，先添加片段再导出')
      const outputPath = typeof body.output_path === 'string' && body.output_path.trim()
        ? body.output_path.trim()
        : path.join('exports', `${project.id}-${Date.now()}.mp4`)
      const { exportProjectVideo } = await import('./vectcut-project/render')
      const progressToken = extra?._meta?.progressToken
      const exported = await exportProjectVideo(project, this.workspacePath, outputPath, signal, (progress) => {
        if (!progressToken || !extra) return
        void extra.sendNotification({
          method: 'notifications/progress',
          params: { progressToken, progress: Math.round(progress * 100), total: 100, message: '正在导出成片' }
        }).catch(() => undefined)
      })
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, { project_id: project.id, ...exported })) }] }
    }

    if (name === 'record_project_preview') {
      const project = await this.store.loadOrCreate(projectId)
      const durationSeconds = seconds(project.duration)
      if (durationSeconds <= 0) throw new Error('剪辑工程时间线为空，先添加片段再录屏')
      const from = Number(body.from ?? 0)
      const to = Number(body.to ?? Math.min(durationSeconds, from + PROJECT_PREVIEW_LIMITS.defaultClipSeconds))
      if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to > durationSeconds + 0.001) {
        throw new Error(`录屏区间必须落在 [0, ${durationSeconds.toFixed(3)}] 秒内`)
      }
      const fps = Number(body.fps ?? project.fps)
      if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('fps 必须是 1-60 的整数')
      const rate = Number(body.rate ?? 1)
      if (!Number.isFinite(rate) || rate < 0.25 || rate > 4) throw new Error('rate 必须是 0.25-4 的数')
      const outputPath = typeof body.output_path === 'string' && body.output_path.trim()
        ? body.output_path.trim()
        : path.join('previews', `record-${Date.now()}.mp4`)
      const output = await validatePath(outputPath, this.workspacePath)
      if (!output.toLowerCase().endsWith('.mp4')) throw new Error('预览片段输出必须是 .mp4')
      if (await fs.lstat(output).then(() => true, (error) => {
        if (error.code !== 'ENOENT') throw error
        return false
      })) throw new Error(`输出文件已存在，拒绝覆盖：${output}`)
      const { recordForegroundPreview } = await import('./vectcut-project/previewTab')
      const foreground = await recordForegroundPreview(this.store.projectPath(project.id), this.workspacePath, { from, to, fps, rate, outputPath: output }, signal)
      const { renderProjectPreviewClip } = await import('./vectcut-project/render')
      const preview = foreground ?? await renderProjectPreviewClip(project, this.workspacePath, output, signal, { from, to, fps, rate })
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, {
        project_id: project.id, source: foreground ? 'window' : 'offscreen', from, to, fps, rate, ...preview
      })) }] }
    }

    if (name === 'control_project_preview') {
      const project = await this.store.loadOrCreate(projectId)
      const action = String(body.action || '')
      const { controlPreview } = await import('./vectcut-project/previewTab')
      const result = await controlPreview(this.store.projectPath(project.id), this.workspacePath, this.requireSession(), action, {
        time: Number(body.time),
        rate: Number(body.rate),
        volume: Number(body.volume)
      })
      return { content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, { project_id: project.id, action, ...result })) }] }
    }

    if (REQUIRED_FIELDS[name]) {
      ensureRequiredFields(name, body)
      const canvas = { width: Number(body.width) || undefined, height: Number(body.height) || undefined }
      const { project, result } = await this.store.transact(projectId, canvas, async (current) => {
        if (body.width !== undefined || body.height !== undefined) {
          const width = Number(body.width ?? current.canvas_config.width)
          const height = Number(body.height ?? current.canvas_config.height)
          if (width % 2 || height % 2) throw new Error('width/height 必须是偶数')
          current.canvas_config.width = width
          current.canvas_config.height = height
        }
        return applyMutation(current, name, body, { resolver: this.resolver, signal, workspaceRoot: this.workspacePath })
      })
      await this.registerProjectArtifact(project)
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(envelope(name, {
          project_id: project.id,
          path: this.store.projectPath(project.id),
          duration: seconds(project.duration),
          ...result
        })) }]
      }
    }

    throw new Error(`未知工具：${name}`)
  }
}

export default VectCutProjectServer