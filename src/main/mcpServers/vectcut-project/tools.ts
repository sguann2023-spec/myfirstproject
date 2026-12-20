import type { Tool } from '@modelcontextprotocol/sdk/types.js'

const tool = (name: string, description: string, properties: Record<string, object>, required: string[] = []): Tool => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: true }
})

export const VECTCUT_PROJECT_TOOLS: Tool[] = [
  tool("add_video", "Add one video clip to the local project. Trims non-destructively: start/end are source seconds, target_start is the timeline position. Edits project.json in milliseconds; nothing is encoded. video_url must be an absolute path to a local file, for example /Users/me/clip.mp4: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "videoUrl": {
      "type": "string",
      "description": "Alias of video_url; must also be an absolute local file path."
    },
    "video_url": {
      "type": "string",
      "description": "Required absolute path to a local video file, for example /Users/me/clip.mp4. Never pass a bare file name, a workspace-relative path or a remote URL: a relative path is resolved against the workspace root and usually fails, and remote URLs are not supported."
    },
    "start": {
      "type": "number",
      "description": "Optional source start time in seconds."
    },
    "end": {
      "type": "number",
      "description": "Optional source end time in seconds."
    },
    "width": {
      "type": "number",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "number",
      "description": "Optional canvas height."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "transform_y_px": {
      "type": "number",
      "description": "Optional Y transform in pixels."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_x_px": {
      "type": "number",
      "description": "Optional X transform in pixels."
    },
    "speed": {
      "type": "number",
      "description": "Optional playback speed."
    },
    "targetStart": {
      "type": "number",
      "description": "Optional timeline start alias of target_start."
    },
    "target_start": {
      "type": "number",
      "description": "Optional timeline start time in seconds."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "relative_index": {
      "type": "number",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "duration": {
      "type": "number",
      "description": "Optional target duration in seconds."
    },
    "volume": {
      "type": "number",
      "description": "Optional volume."
    },
    "alpha": {
      "type": "number",
      "description": "Optional layer alpha."
    },
    "flip_horizontal": {
      "type": "boolean",
      "description": "Optional horizontal flip flag."
    }
  }, ["video_url"]),
  tool("add_batch_video", "Add several video clips in one call. starts/ends are source seconds; target_starts/target_ends are timeline ranges. All six arrays are required and must have equal length. Every entry of video_urls must be an absolute path to a local file: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "videoUrls": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Alias of video_urls; every entry must be an absolute local file path."
    },
    "video_urls": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Required absolute paths to local video files, one per clip. Never pass bare file names, workspace-relative paths or remote URLs: relative paths are resolved against the workspace root and usually fail, and remote URLs are not supported."
    },
    "starts": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required source start times in seconds."
    },
    "ends": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required source end times in seconds."
    },
    "durations": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required source durations."
    },
    "targetStarts": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required timeline start times alias of target_starts."
    },
    "target_starts": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required timeline start times in seconds."
    },
    "targetEnds": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required timeline end times alias of target_ends."
    },
    "target_ends": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required timeline end times in seconds."
    },
    "width": {
      "type": "integer",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "integer",
      "description": "Optional canvas height."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "transform_y_px": {
      "type": "integer",
      "description": "Optional Y transform in pixels."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_x_px": {
      "type": "integer",
      "description": "Optional X transform in pixels."
    },
    "speed": {
      "type": "number",
      "description": "Optional playback speed."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "relative_index": {
      "type": "integer",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "volume": {
      "type": "number",
      "description": "Optional volume."
    },
    "alpha": {
      "type": "number",
      "description": "Optional layer alpha."
    },
    "flip_horizontal": {
      "type": "boolean",
      "description": "Optional horizontal flip flag."
    }
  }, ["video_urls","starts","ends","durations","target_starts","target_ends"]),
  tool("modify_video", "Change an existing video segment by material_id. Omitted fields keep their current value. When you replace the source, video_url must be an absolute path to a local file: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "materialId": {
      "type": "string",
      "description": "Required material ID alias of material_id."
    },
    "material_id": {
      "type": "string",
      "description": "Required material ID."
    },
    "videoUrl": {
      "type": "string",
      "description": "Alias of video_url; must also be an absolute local file path."
    },
    "video_url": {
      "type": "string",
      "description": "New source: absolute path to a local video file, for example /Users/me/clip.mp4. Never pass a bare file name, a workspace-relative path or a remote URL: a relative path is resolved against the workspace root and usually fails, and remote URLs are not supported."
    },
    "start": {
      "type": "number",
      "description": "Optional source start time in seconds."
    },
    "end": {
      "type": "number",
      "description": "Optional source end time in seconds."
    },
    "target_start": {
      "type": "number",
      "description": "Optional timeline start time in seconds."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_x_px": {
      "type": "number",
      "description": "Optional X transform in pixels."
    },
    "transform_y_px": {
      "type": "number",
      "description": "Optional Y transform in pixels."
    },
    "speed": {
      "type": "number",
      "description": "Optional playback speed."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "relative_index": {
      "type": "number",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "duration": {
      "type": "number",
      "description": "Optional target duration in seconds."
    },
    "volume": {
      "type": "number",
      "description": "Optional volume."
    },
    "alpha": {
      "type": "number",
      "description": "Optional layer alpha."
    },
    "flip_horizontal": {
      "type": "boolean",
      "description": "Optional horizontal flip flag."
    },
    "rotation": {
      "type": "number",
      "description": "Optional rotation in degrees."
    }
  }, ["material_id"]),
  tool("remove_video", "Remove a video segment by material_id.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "materialId": {
      "type": "string",
      "description": "Required material ID alias of material_id."
    },
    "material_id": {
      "type": "string",
      "description": "Required material ID."
    }
  }, ["material_id"]),
  tool("add_image", "Add one still image to the local project. end is required; start defaults to 0. image_url must be an absolute path to a local file, for example /Users/me/photo.png: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "imageUrl": {
      "type": "string",
      "description": "Alias of image_url; must also be an absolute local file path."
    },
    "image_url": {
      "type": "string",
      "description": "Required absolute path to a local image file, for example /Users/me/photo.png. Never pass a bare file name, a workspace-relative path or a remote URL: a relative path is resolved against the workspace root and usually fails, and remote URLs are not supported."
    },
    "start": {
      "type": "number",
      "description": "Optional start time in seconds."
    },
    "end": {
      "type": "number",
      "description": "Required end time in seconds."
    },
    "width": {
      "type": "number",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "number",
      "description": "Optional canvas height."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "relative_index": {
      "type": "number",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "alpha": {
      "type": "number",
      "description": "Optional layer alpha."
    },
    "flip_horizontal": {
      "type": "boolean",
      "description": "Optional horizontal flip flag."
    },
    "rotation": {
      "type": "number",
      "description": "Optional rotation in degrees."
    },
    "transform_x_px": {
      "type": "number",
      "description": "Optional X transform in pixels."
    },
    "transform_y_px": {
      "type": "number",
      "description": "Optional Y transform in pixels."
    }
  }, ["image_url","end"]),
  tool("add_batch_image", "Add several still images in one call. image_urls and ends are required. Every entry of image_urls must be an absolute path to a local file: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "imageUrls": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Alias of image_urls; every entry must be an absolute local file path."
    },
    "image_urls": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Required absolute paths to local image files, one per image. Never pass bare file names, workspace-relative paths or remote URLs: relative paths are resolved against the workspace root and usually fail, and remote URLs are not supported."
    },
    "starts": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Optional start times in seconds."
    },
    "ends": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required end times in seconds."
    },
    "width": {
      "type": "integer",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "integer",
      "description": "Optional canvas height."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_x_px": {
      "type": "integer",
      "description": "Optional X transform in pixels."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "transform_y_px": {
      "type": "integer",
      "description": "Optional Y transform in pixels."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "relative_index": {
      "type": "integer",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "alpha": {
      "type": "number",
      "description": "Optional layer alpha."
    },
    "flip_horizontal": {
      "type": "boolean",
      "description": "Optional horizontal flip flag."
    },
    "rotation": {
      "type": "number",
      "description": "Optional rotation in degrees."
    }
  }, ["image_urls","ends"]),
  tool("modify_image", "Change an existing image segment by material_id. When you replace the source, image_url must be an absolute path to a local file: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "materialId": {
      "type": "string",
      "description": "Required material ID alias of material_id."
    },
    "material_id": {
      "type": "string",
      "description": "Required material ID."
    },
    "imageUrl": {
      "type": "string",
      "description": "Alias of image_url; must also be an absolute local file path."
    },
    "image_url": {
      "type": "string",
      "description": "New source: absolute path to a local image file, for example /Users/me/photo.png. Never pass a bare file name, a workspace-relative path or a remote URL: a relative path is resolved against the workspace root and usually fails, and remote URLs are not supported."
    },
    "start": {
      "type": "number",
      "description": "Optional start time in seconds."
    },
    "end": {
      "type": "number",
      "description": "Optional end time in seconds."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_x_px": {
      "type": "number",
      "description": "Optional X transform in pixels."
    },
    "transform_y_px": {
      "type": "number",
      "description": "Optional Y transform in pixels."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "relative_index": {
      "type": "number",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "alpha": {
      "type": "number",
      "description": "Optional layer alpha."
    },
    "flip_horizontal": {
      "type": "boolean",
      "description": "Optional horizontal flip flag."
    },
    "rotation": {
      "type": "number",
      "description": "Optional rotation in degrees."
    }
  }, ["material_id"]),
  tool("remove_image", "Remove an image segment by material_id.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "materialId": {
      "type": "string",
      "description": "Required material ID alias of material_id."
    },
    "material_id": {
      "type": "string",
      "description": "Required material ID."
    }
  }, ["material_id"]),
  tool("add_text", "Add one text layer. Times are seconds. Use text_styles to emphasize keyword ranges. Fonts come from the bundled font set only.", {
    "text": {
      "type": "string",
      "description": "Required text content."
    },
    "start": {
      "type": "number",
      "description": "Required start time in seconds."
    },
    "end": {
      "type": "number",
      "description": "Required end time in seconds."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "clientRequestId": {
      "type": "string",
      "description": "Optional client request ID used to correlate pending and completed UI updates."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "font": {
      "type": "string",
      "description": "Optional bundled font id or name. Resolve ids with list_project_fonts; only fonts shipped in resources/fonts are available."
    },
    "font_color": {
      "type": "string",
      "description": "Optional font color."
    },
    "font_size": {
      "type": "number",
      "description": "Optional font size in VectCut units (portrait default 12, landscape default 5). Never pixels."
    },
    "trackName": {
      "type": "string",
      "description": "Optional track name alias of track_name."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "vertical": {
      "type": "boolean",
      "description": "Optional vertical text mode. false means horizontal alignment, true means vertical alignment."
    },
    "font_alpha": {
      "type": "number",
      "description": "Optional font alpha."
    },
    "fixed_width_px": {
      "type": "number",
      "description": "Optional fixed layout width in pixels."
    },
    "fixed_height_px": {
      "type": "number",
      "description": "Optional fixed layout height in pixels."
    },
    "border_alpha": {
      "type": "number",
      "description": "Optional border alpha."
    },
    "border_color": {
      "type": "string",
      "description": "Optional border color."
    },
    "border_width": {
      "type": "number",
      "description": "Set 40 to enable the text stroke. Stroke-or-shadow rule: pass border_width=40 OR shadow_enabled=true; never omit both."
    },
    "background_color": {
      "type": "string",
      "description": "Optional background color."
    },
    "background_style": {
      "type": "integer",
      "enum": [
        1,
        2
      ],
      "description": "Optional background style: 1 for a whole text block, 2 for individual lines."
    },
    "background_alpha": {
      "type": "number",
      "description": "Optional background alpha."
    },
    "background_round_radius": {
      "type": "number",
      "description": "Optional background round radius."
    },
    "background_height": {
      "type": "number",
      "description": "Optional background height."
    },
    "background_width": {
      "type": "number",
      "description": "Optional background width."
    },
    "background_horizontal_offset": {
      "type": "number",
      "description": "Optional background horizontal offset."
    },
    "background_vertical_offset": {
      "type": "number",
      "description": "Optional background vertical offset."
    },
    "shadow_enabled": {
      "type": "boolean",
      "description": "Set true to enable the text shadow. Stroke-or-shadow rule: pass shadow_enabled=true OR border_width=40; never omit both."
    },
    "shadow_alpha": {
      "type": "number",
      "description": "Optional shadow alpha."
    },
    "shadow_angle": {
      "type": "number",
      "description": "Optional shadow angle."
    },
    "shadow_color": {
      "type": "string",
      "description": "Optional shadow color."
    },
    "shadow_distance": {
      "type": "number",
      "description": "Optional shadow distance."
    },
    "shadow_smoothing": {
      "type": "number",
      "description": "Optional shadow smoothing."
    },
    "width": {
      "type": "number",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "number",
      "description": "Optional canvas height."
    },
    "text_styles": {
      "type": "array",
      "items": {
        "type": "object"
      },
      "description": "Optional multi-style text configuration list. Every per-range style.size must obey the same mandatory font-size limits as the base font_size; keyword highlighting is not an exception. These project text operations and render_project verification apply only within a user-authorized project workflow. For direct video output, inspect the actual output video instead; do not create a project just to preview or validate it. Browsing style libraries does not authorize project creation. If the user says no projects, do not use project mutation or render tools, including temporary/test projects. MANDATORY FONT-SIZE LIMITS FOR add_text, add_batch_text, and add_subtitle: Use VectCut font-size units, NEVER pixel or point sizes. You MUST explicitly pass font_size. The default is 12 for portrait canvases (9:16, height > width) and 5 for landscape canvases (16:9, width > height). Before EVERY call, determine orientation from the actual project canvas, NOT the vertical text flag; if unknown, inspect the canvas before proceeding, NEVER guess. Without completed pre-render verification, portrait font_size MUST be within [2, 22] inclusive; landscape font_size MUST be >0 and <=15 (baseline +/-10, restricted to positive values). These are mandatory working-project limits, NOT suggestions. They apply to ALL text, including titles, hooks, calls to action, emphasized words, subtitles, every item in a batch, and every text_styles per-range style.size. A request for large or prominent text, including an explicit user-specified size, does NOT waive verification. NEVER send an out-of-range size to the working project first and preview afterward. The ONLY exception is: create a separate cloud test project <=5 seconds matching the actual canvas, text, font, sizes, styles, scales and relevant composition; apply the candidate there; call render_project (pre-render); inspect the rendered output and confirm the text fits and is readable; ONLY THEN apply those same verified parameters to the working project. Merely calling render_project without inspecting its output, a lightweight PNG preview, an intended future render, or verification of different parameters does NOT qualify. If pre-rendering is unavailable, fails, or its output cannot be inspected, use the orientation default or another in-range size; DO NOT proceed with the out-of-range size. Do not bypass these limits through fontSize aliases, text_styles, or oversized scale_x/scale_y. NEVER guess large pixel-like values such as 54. Final pre-call checklist: canvas orientation known, explicit font_size set, all base and rich-text sizes within limits OR the exact candidate already pre-rendered and visually verified."
    },
    "letter_spacing": {
      "type": "number",
      "description": "Optional letter spacing."
    },
    "line_spacing": {
      "type": "number",
      "description": "Optional line spacing."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "relative_index": {
      "type": "number",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "align": {
      "type": "integer",
      "description": "Optional text alignment enum. When vertical=false use 0/1/2 for left/center/right; when vertical=true use 3/1/4 for top/center/bottom."
    },
    "rotation": {
      "type": "number",
      "description": "Optional rotation in degrees."
    },
    "transform_y_px": {
      "type": "number",
      "description": "Optional Y transform in pixels."
    },
    "transform_x_px": {
      "type": "number",
      "description": "Optional X transform in pixels."
    },
    "bold": {
      "type": "boolean",
      "description": "Optional bold flag."
    },
    "italic": {
      "type": "boolean",
      "description": "Optional italic flag."
    },
    "underline": {
      "type": "boolean",
      "description": "Optional underline flag."
    }
  }, ["text","start","end"]),
  tool("add_batch_text", "Add several text layers in one call. texts/starts/ends are required and must have equal length; `end` is accepted as an alias of `ends`.", {
    "texts": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Required text contents."
    },
    "starts": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required start times in seconds."
    },
    "end": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Official doc variant of batch end times."
    },
    "ends": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required end times in seconds."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "transform_y_px": {
      "type": "number",
      "description": "Optional Y transform in pixels."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_x_px": {
      "type": "number",
      "description": "Optional X transform in pixels."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "font": {
      "type": "string",
      "description": "Optional bundled font id or name. Resolve ids with list_project_fonts; only fonts shipped in resources/fonts are available."
    },
    "align": {
      "type": "integer",
      "description": "Optional text alignment enum. When vertical=false use 0/1/2 for left/center/right; when vertical=true use 3/1/4 for top/center/bottom."
    },
    "rotation": {
      "type": "number",
      "description": "Optional rotation in degrees."
    },
    "font_color": {
      "type": "string",
      "description": "Optional font color."
    },
    "font_size": {
      "type": "integer",
      "description": "Optional font size in VectCut units (portrait default 12, landscape default 5). Never pixels."
    },
    "bold": {
      "type": "boolean",
      "description": "Optional bold flag."
    },
    "italic": {
      "type": "boolean",
      "description": "Optional italic flag."
    },
    "underline": {
      "type": "boolean",
      "description": "Optional underline flag."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "relative_index": {
      "type": "integer",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "vertical": {
      "type": "boolean",
      "description": "Optional vertical text mode. false means horizontal alignment, true means vertical alignment."
    },
    "font_alpha": {
      "type": "number",
      "description": "Optional font alpha."
    },
    "fixed_width_px": {
      "type": "number",
      "description": "Optional fixed layout width in pixels."
    },
    "fixed_height_px": {
      "type": "number",
      "description": "Optional fixed layout height in pixels."
    },
    "border_alpha": {
      "type": "number",
      "description": "Optional border alpha."
    },
    "border_color": {
      "type": "string",
      "description": "Optional border color."
    },
    "border_width": {
      "type": "integer",
      "description": "Set 40 to enable the text stroke. Stroke-or-shadow rule: pass border_width=40 OR shadow_enabled=true; never omit both."
    },
    "background_color": {
      "type": "string",
      "description": "Optional background color."
    },
    "background_style": {
      "type": "integer",
      "description": "Optional background style."
    },
    "background_alpha": {
      "type": "number",
      "description": "Optional background alpha."
    },
    "background_round_radius": {
      "type": "number",
      "description": "Optional background round radius."
    },
    "background_height": {
      "type": "number",
      "description": "Optional background height."
    },
    "background_width": {
      "type": "number",
      "description": "Optional background width."
    },
    "background_horizontal_offset": {
      "type": "number",
      "description": "Optional background horizontal offset."
    },
    "background_vertical_offset": {
      "type": "number",
      "description": "Optional background vertical offset."
    },
    "shadow_enabled": {
      "type": "boolean",
      "description": "Set true to enable the text shadow. Stroke-or-shadow rule: pass shadow_enabled=true OR border_width=40; never omit both."
    },
    "shadow_alpha": {
      "type": "number",
      "description": "Optional shadow alpha."
    },
    "shadow_angle": {
      "type": "number",
      "description": "Optional shadow angle."
    },
    "shadow_color": {
      "type": "string",
      "description": "Optional shadow color."
    },
    "shadow_distance": {
      "type": "integer",
      "description": "Optional shadow distance."
    },
    "shadow_smoothing": {
      "type": "number",
      "description": "Optional shadow smoothing."
    },
    "width": {
      "type": "integer",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "integer",
      "description": "Optional canvas height."
    },
    "text_styles": {
      "type": "array",
      "items": {
        "type": "object"
      },
      "description": "Optional multi-style text configuration list. Every per-range style.size in every batch item must obey the same mandatory font-size limits as the base font_size; keyword highlighting is not an exception. These project text operations and render_project verification apply only within a user-authorized project workflow. For direct video output, inspect the actual output video instead; do not create a project just to preview or validate it. Browsing style libraries does not authorize project creation. If the user says no projects, do not use project mutation or render tools, including temporary/test projects. MANDATORY FONT-SIZE LIMITS FOR add_text, add_batch_text, and add_subtitle: Use VectCut font-size units, NEVER pixel or point sizes. You MUST explicitly pass font_size. The default is 12 for portrait canvases (9:16, height > width) and 5 for landscape canvases (16:9, width > height). Before EVERY call, determine orientation from the actual project canvas, NOT the vertical text flag; if unknown, inspect the canvas before proceeding, NEVER guess. Without completed pre-render verification, portrait font_size MUST be within [2, 22] inclusive; landscape font_size MUST be >0 and <=15 (baseline +/-10, restricted to positive values). These are mandatory working-project limits, NOT suggestions. They apply to ALL text, including titles, hooks, calls to action, emphasized words, subtitles, every item in a batch, and every text_styles per-range style.size. A request for large or prominent text, including an explicit user-specified size, does NOT waive verification. NEVER send an out-of-range size to the working project first and preview afterward. The ONLY exception is: create a separate cloud test project <=5 seconds matching the actual canvas, text, font, sizes, styles, scales and relevant composition; apply the candidate there; call render_project (pre-render); inspect the rendered output and confirm the text fits and is readable; ONLY THEN apply those same verified parameters to the working project. Merely calling render_project without inspecting its output, a lightweight PNG preview, an intended future render, or verification of different parameters does NOT qualify. If pre-rendering is unavailable, fails, or its output cannot be inspected, use the orientation default or another in-range size; DO NOT proceed with the out-of-range size. Do not bypass these limits through fontSize aliases, text_styles, or oversized scale_x/scale_y. NEVER guess large pixel-like values such as 54. Final pre-call checklist: canvas orientation known, explicit font_size set, all base and rich-text sizes within limits OR the exact candidate already pre-rendered and visually verified."
    },
    "letter_spacing": {
      "type": "integer",
      "description": "Optional letter spacing."
    },
    "line_spacing": {
      "type": "integer",
      "description": "Optional line spacing."
    }
  }, ["texts","starts","ends"]),
  tool("modify_text", "Change an existing text layer by material_id. text_styles here is an array of JSON strings, matching the upstream contract.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "materialId": {
      "type": "string",
      "description": "Required material ID alias of material_id."
    },
    "material_id": {
      "type": "string",
      "description": "Required material ID."
    },
    "text": {
      "type": "string",
      "description": "Optional updated text content."
    },
    "start": {
      "type": "number",
      "description": "Optional start time in seconds."
    },
    "end": {
      "type": "number",
      "description": "Optional end time in seconds."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_y_px": {
      "type": "number",
      "description": "Optional Y transform in pixels."
    },
    "transform_x_px": {
      "type": "number",
      "description": "Optional X transform in pixels."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "font": {
      "type": "string",
      "description": "Optional bundled font id or name. Resolve ids with list_project_fonts; only fonts shipped in resources/fonts are available."
    },
    "font_color": {
      "type": "string",
      "description": "Optional font color."
    },
    "font_size": {
      "type": "number",
      "description": "Optional font size in VectCut units (portrait default 12, landscape default 5). Never pixels."
    },
    "bold": {
      "type": "boolean",
      "description": "Optional bold flag."
    },
    "italic": {
      "type": "boolean",
      "description": "Optional italic flag."
    },
    "underline": {
      "type": "boolean",
      "description": "Optional underline flag."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "relative_index": {
      "type": "number",
      "description": "Optional track layer among tracks of the same type; higher is closer to the foreground. Equal layers stack in creation order, later on top."
    },
    "vertical": {
      "type": "boolean",
      "description": "Optional vertical text mode. false means horizontal alignment, true means vertical alignment."
    },
    "font_alpha": {
      "type": "number",
      "description": "Optional font alpha."
    },
    "letter_spacing": {
      "type": "number",
      "description": "Optional letter spacing."
    },
    "line_spacing": {
      "type": "number",
      "description": "Optional line spacing."
    },
    "align": {
      "type": "integer",
      "description": "Optional text alignment enum. When vertical=false use 0/1/2 for left/center/right; when vertical=true use 3/1/4 for top/center/bottom."
    },
    "rotation": {
      "type": "number",
      "description": "Optional rotation in degrees."
    },
    "border_alpha": {
      "type": "number",
      "description": "Optional border alpha."
    },
    "border_color": {
      "type": "string",
      "description": "Optional border color."
    },
    "border_width": {
      "type": "number",
      "description": "Optional border width."
    },
    "background_color": {
      "type": "string",
      "description": "Optional background color."
    },
    "background_style": {
      "type": "string",
      "description": "Optional background style."
    },
    "background_alpha": {
      "type": "number",
      "description": "Optional background alpha."
    },
    "background_round_radius": {
      "type": "number",
      "description": "Optional background round radius."
    },
    "background_height": {
      "type": "number",
      "description": "Optional background height."
    },
    "background_width": {
      "type": "number",
      "description": "Optional background width."
    },
    "background_horizontal_offset": {
      "type": "number",
      "description": "Optional background horizontal offset."
    },
    "background_vertical_offset": {
      "type": "number",
      "description": "Optional background vertical offset."
    },
    "shadow_enabled": {
      "type": "boolean",
      "description": "Optional shadow enabled flag."
    },
    "shadow_alpha": {
      "type": "number",
      "description": "Optional shadow alpha."
    },
    "shadow_angle": {
      "type": "number",
      "description": "Optional shadow angle."
    },
    "shadow_color": {
      "type": "string",
      "description": "Optional shadow color."
    },
    "shadow_distance": {
      "type": "number",
      "description": "Optional shadow distance."
    },
    "shadow_smoothing": {
      "type": "number",
      "description": "Optional shadow smoothing."
    },
    "fixed_width_px": {
      "type": "number",
      "description": "Optional fixed layout width in pixels."
    },
    "fixed_height_px": {
      "type": "number",
      "description": "Optional fixed layout height in pixels."
    },
    "text_styles": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Optional multi-style text configuration list."
    }
  }, ["material_id"]),
  tool("remove_text", "Remove a text layer by material_id.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "materialId": {
      "type": "string",
      "description": "Required material ID alias of material_id."
    },
    "material_id": {
      "type": "string",
      "description": "Required material ID."
    }
  }, ["material_id"]),
  tool("add_subtitle", "Add speech captions from SRT (inline text or a local .srt path). time_offset shifts every cue. Afterwards record_project_preview a clip to see the captions on the real picture — static screenshots cannot show caption animation.", {
    "srt": {
      "type": "string",
      "description": "Required SRT content: inline SRT text or a local .srt file path."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "timeOffset": {
      "type": "number",
      "description": "Optional subtitle time offset alias of time_offset."
    },
    "time_offset": {
      "type": "number",
      "description": "Optional subtitle time offset in seconds."
    },
    "font_size": {
      "type": "number",
      "description": "Optional font size in VectCut units (portrait default 12, landscape default 5). Never pixels."
    },
    "font": {
      "type": "string",
      "description": "Optional bundled font id or name. Resolve ids with list_project_fonts; only fonts shipped in resources/fonts are available."
    },
    "bold": {
      "type": "boolean",
      "description": "Optional bold flag."
    },
    "italic": {
      "type": "boolean",
      "description": "Optional italic flag."
    },
    "underline": {
      "type": "boolean",
      "description": "Optional underline flag."
    },
    "font_color": {
      "type": "string",
      "description": "Optional font color."
    },
    "vertical": {
      "type": "boolean",
      "description": "Optional vertical text mode."
    },
    "alpha": {
      "type": "number",
      "description": "Optional subtitle alpha."
    },
    "shadow_enabled": {
      "type": "boolean",
      "description": "Set true to enable the text shadow. Stroke-or-shadow rule: pass shadow_enabled=true OR border_width=40; never omit both."
    },
    "shadow_alpha": {
      "type": "number",
      "description": "Optional shadow alpha."
    },
    "shadow_angle": {
      "type": "number",
      "description": "Optional shadow angle."
    },
    "shadow_color": {
      "type": "string",
      "description": "Optional shadow color."
    },
    "shadow_distance": {
      "type": "number",
      "description": "Optional shadow distance."
    },
    "shadow_smoothing": {
      "type": "number",
      "description": "Optional shadow smoothing."
    },
    "border_alpha": {
      "type": "number",
      "description": "Optional border alpha."
    },
    "border_color": {
      "type": "string",
      "description": "Optional border color."
    },
    "border_width": {
      "type": "number",
      "description": "Set 40 to enable the text stroke. Stroke-or-shadow rule: pass border_width=40 OR shadow_enabled=true; never omit both."
    },
    "background_color": {
      "type": "string",
      "description": "Optional background color."
    },
    "background_style": {
      "type": "string",
      "description": "Optional background style."
    },
    "background_alpha": {
      "type": "number",
      "description": "Optional background alpha."
    },
    "transform_x": {
      "type": "number",
      "description": "Optional X transform ratio."
    },
    "transform_y": {
      "type": "number",
      "description": "Optional Y transform ratio."
    },
    "scale_x": {
      "type": "number",
      "description": "Optional X scale."
    },
    "scale_y": {
      "type": "number",
      "description": "Optional Y scale."
    },
    "rotation": {
      "type": "number",
      "description": "Optional rotation in degrees."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "width": {
      "type": "number",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "number",
      "description": "Optional canvas height."
    },
    "transform_y_px": {
      "type": "number",
      "description": "Optional Y transform in pixels."
    },
    "transform_x_px": {
      "type": "number",
      "description": "Optional X transform in pixels."
    }
  }, ["srt"]),
  tool("add_audio", "Add one audio track. Requires audio_url (local file). volume defaults to 1. audio_url must be an absolute path to a local file, for example /Users/me/music.mp3: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "audioUrl": {
      "type": "string",
      "description": "Alias of audio_url; must also be an absolute local file path."
    },
    "audio_url": {
      "type": "string",
      "description": "Absolute path to a local audio file, for example /Users/me/music.mp3; required unless music_id is given. Never pass a bare file name, a workspace-relative path or a remote URL: a relative path is resolved against the workspace root and usually fails, and remote URLs are not supported."
    },
    "start": {
      "type": "number",
      "description": "Optional source start time in seconds."
    },
    "end": {
      "type": "number",
      "description": "Optional source end time in seconds."
    },
    "targetStart": {
      "type": "number",
      "description": "Optional timeline start alias of target_start."
    },
    "target_start": {
      "type": "number",
      "description": "Optional timeline start time in seconds."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "clientRequestId": {
      "type": "string",
      "description": "Optional client request ID used to correlate pending and completed UI updates."
    },
    "volume": {
      "type": "number",
      "description": "Optional volume."
    },
    "speed": {
      "type": "number",
      "description": "Optional playback speed."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "duration": {
      "type": "number",
      "description": "Optional original source duration in seconds."
    },
    "width": {
      "type": "number",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "number",
      "description": "Optional canvas height."
    },
    "fade_in_duration": {
      "type": "number",
      "description": "Optional fade-in duration."
    },
    "fade_out_duratioin": {
      "type": "number",
      "description": "Optional fade-out duration."
    }
  }, []),
  tool("add_batch_audio", "Add several audio clips in one call. All six timing arrays are required. Every entry of audio_urls must be an absolute path to a local file: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "audioUrls": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Alias of audio_urls; every entry must be an absolute local file path."
    },
    "audio_urls": {
      "type": "array",
      "items": {
        "type": "string"
      },
      "description": "Required absolute paths to local audio files, one per clip. Never pass bare file names, workspace-relative paths or remote URLs: relative paths are resolved against the workspace root and usually fail, and remote URLs are not supported."
    },
    "starts": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required source start times in seconds."
    },
    "ends": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required source end times in seconds."
    },
    "targetStarts": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required timeline start times alias of target_starts."
    },
    "target_starts": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required timeline start times in seconds."
    },
    "targetEnds": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required timeline end times alias of target_ends."
    },
    "target_ends": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required timeline end times in seconds."
    },
    "durations": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Required source durations."
    },
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "volume": {
      "type": "number",
      "description": "Optional volume."
    },
    "speed": {
      "type": "number",
      "description": "Optional playback speed."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "width": {
      "type": "integer",
      "description": "Optional canvas width."
    },
    "height": {
      "type": "integer",
      "description": "Optional canvas height."
    },
    "fade_in_duration": {
      "type": "number",
      "description": "Optional fade-in duration."
    },
    "fade_out_duratioin": {
      "type": "number",
      "description": "Optional fade-out duration."
    }
  }, ["audio_urls","starts","ends","durations","target_starts","target_ends"]),
  tool("modify_audio", "Change an existing audio segment by material_id. When you replace the source, audio_url must be an absolute path to a local file: a bare file name or a workspace-relative path is resolved against the workspace root and usually fails.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "materialId": {
      "type": "string",
      "description": "Required material ID alias of material_id."
    },
    "material_id": {
      "type": "string",
      "description": "Required material ID."
    },
    "audioUrl": {
      "type": "string",
      "description": "Alias of audio_url; must also be an absolute local file path."
    },
    "audio_url": {
      "type": "string",
      "description": "New source: absolute path to a local audio file, for example /Users/me/music.mp3. Never pass a bare file name, a workspace-relative path or a remote URL: a relative path is resolved against the workspace root and usually fails, and remote URLs are not supported."
    },
    "start": {
      "type": "number",
      "description": "Optional source start time in seconds."
    },
    "end": {
      "type": "number",
      "description": "Optional source end time in seconds."
    },
    "volume": {
      "type": "number",
      "description": "Optional volume."
    },
    "target_start": {
      "type": "number",
      "description": "Optional timeline start time in seconds."
    },
    "speed": {
      "type": "number",
      "description": "Optional playback speed."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "duration": {
      "type": "number",
      "description": "Optional target duration in seconds."
    },
    "fade_in_duration": {
      "type": "number",
      "description": "Optional fade-in duration."
    },
    "fade_out_duratioin": {
      "type": "number",
      "description": "Optional fade-out duration."
    }
  }, ["material_id"]),
  tool("remove_audio", "Remove an audio segment by material_id.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "materialId": {
      "type": "string",
      "description": "Required material ID alias of material_id."
    },
    "material_id": {
      "type": "string",
      "description": "Required material ID."
    }
  }, ["material_id"]),
  tool("add_video_keyframe", "Add keyframes to a segment. property_types/times/values are parallel arrays; times are seconds relative to the segment start. Supported properties: position_x, position_y, position_x_px, position_y_px, rotation, scale_x, scale_y, uniform_scale, alpha.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "trackName": {
      "type": "string",
      "description": "Optional track name alias of track_name."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "propertyTypes": {
      "type": "array",
      "items": {
        "type": "string",
        "enum": [
          "position_x",
          "position_y",
          "position_x_px",
          "position_y_px",
          "rotation",
          "scale_x",
          "scale_y",
          "uniform_scale",
          "alpha"
        ]
      },
      "description": "Alias of property_types."
    },
    "property_types": {
      "type": "array",
      "items": {
        "type": "string",
        "enum": [
          "position_x",
          "position_y",
          "position_x_px",
          "position_y_px",
          "rotation",
          "scale_x",
          "scale_y",
          "uniform_scale",
          "alpha"
        ]
      },
      "description": "Keyframed properties, parallel to times/values."
    },
    "times": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Keyframe times in seconds relative to the segment start."
    },
    "values": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Keyframe values, parallel to times."
    },
    "material_id": {
      "type": "string",
      "description": "Target segment material_id. Preferred over track_name."
    },
    "materialId": {
      "type": "string",
      "description": "Alias of material_id."
    }
  }, []),
  tool("remove_video_keyframe", "Delete keyframes from a segment, located by material_id (preferred) or track_name. property_types limits the deletion to those properties — position_x_px and position_y_px delete position_x and position_y, uniform_scale deletes scale_x and scale_y; omit it to touch every keyframed property. times limits it to the keyframes at those seconds relative to the segment start; omit it to delete every keyframe of the selected properties. Omit both to clear the segment's animation completely. It errors and lists the keyframes the segment really has when nothing matches, so read the current state with query_project first instead of guessing.", {
    "projectId": {
      "type": "string",
      "description": "Alias of project_id."
    },
    "project_id": {
      "type": "string",
      "description": "Optional project id. Omit to use the workspace default project."
    },
    "trackName": {
      "type": "string",
      "description": "Optional track name alias of track_name."
    },
    "track_name": {
      "type": "string",
      "description": "Optional track name."
    },
    "propertyTypes": {
      "type": "array",
      "items": {
        "type": "string",
        "enum": [
          "position_x",
          "position_y",
          "position_x_px",
          "position_y_px",
          "rotation",
          "scale_x",
          "scale_y",
          "uniform_scale",
          "alpha"
        ]
      },
      "description": "Alias of property_types."
    },
    "property_types": {
      "type": "array",
      "items": {
        "type": "string",
        "enum": [
          "position_x",
          "position_y",
          "position_x_px",
          "position_y_px",
          "rotation",
          "scale_x",
          "scale_y",
          "uniform_scale",
          "alpha"
        ]
      },
      "description": "Optional properties to delete keyframes from; omit to cover every keyframed property."
    },
    "times": {
      "type": "array",
      "items": {
        "type": "number"
      },
      "description": "Optional keyframe times in seconds relative to the segment start; omit to delete all keyframes of the selected properties."
    },
    "material_id": {
      "type": "string",
      "description": "Target segment material_id. Preferred over track_name."
    },
    "materialId": {
      "type": "string",
      "description": "Alias of material_id."
    }
  }, []),
]
