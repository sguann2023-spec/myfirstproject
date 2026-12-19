// Server-level guidance for the whole vectcut-project namespace. It is declared once as MCP server instructions and
// as the codemode namespace instructions; repeating it in every tool description would be re-sent with every search hit.
// The catalog is English-only so that BM25 tool search matches one language; keep it under 400 characters, otherwise
// api() answers only point at describeNamespace() instead of printing it.
export const VECTCUT_PROJECT_INSTRUCTIONS = 'Local editing project: edits rewrite project.json in the workspace (fast, offline, no encoding). Media may be any local file path: reference read-only, never copy or transcode. Verify with capture_project_preview (still frame) and record_project_preview (animation, audio sync). Export with export_project_video. Animation uses add_code_layer or add_caption_layer, live rendered, never an MP4 first.'
