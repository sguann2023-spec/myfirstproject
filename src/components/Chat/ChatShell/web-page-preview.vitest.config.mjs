import { fileURLToPath } from 'node:url';
import { defineConfig, transformWithEsbuild } from 'vite';

export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      '@logger': fileURLToPath(new URL('../../../shared/logger.js', import.meta.url)),
      '@renderer': fileURLToPath(new URL('../../../renderer/src', import.meta.url)),
      '@shared': fileURLToPath(new URL('../../../packages/shared', import.meta.url))
    }
  },
  plugins: [{
    name: 'web-preview-jsx',
    enforce: 'pre',
    transform(code, id) {
      if (id.split('?')[0].match(/\/(WebPagePreview|ArtifactPreview|ProjectPreviewTab|ProjectPreviewTracks)\.js$/)) {
        return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
      }
    }
  }],
  test: {
    environment: 'jsdom',
    include: ['src/components/Chat/ChatShell/SkillSourcePreview.test.jsx', 'src/components/Chat/ChatShell/WorkspacePreview.test.jsx', 'src/components/Chat/ChatShell/SessionTokenStats.test.jsx', 'src/components/Chat/sessionArtifacts.test.js','src/components/Chat/pinnedVideos.test.js', 'src/components/Chat/ChatShell/VideoArtifacts.test.jsx', 'src/components/Chat/pinnedImages.test.js', 'src/components/Chat/ChatShell/AudioGenerationTool.test.jsx', 'src/components/Chat/ChatShell/WorkSpace/WorkspaceFileContextMenu.test.jsx', 'src/components/Chat/ChatShell/WebPagePreview.test.jsx', 'src/components/Chat/pinnedDraftMetadata.test.js', 'src/components/Chat/useArtifactAutoPreview.test.jsx', 'src/components/Chat/pinnedAudioMetadata.test.js', 'src/components/Chat/ChatShell/ArtifactPreview.test.jsx', 'src/components/Chat/ChatShell/ProjectPreviewTab.test.jsx', 'src/components/Chat/ChatShell/ProjectPreviewTracks.test.jsx']
  }
});
