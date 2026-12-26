import { defineConfig, transformWithEsbuild } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'send-queue-jsx',
    enforce: 'pre',
    transform(code, id) {
      if (id.split('?')[0].endsWith('/SendQueuePanel.js')) {
        return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
      }
    }
  }],
  test: {
    environment: 'jsdom',
    include: ['src/components/Chat/Composer/presetMarkers.test.js', 'src/components/Chat/Composer/PresetReference.test.jsx', 'src/components/Chat/Composer/FileReferenceImagePreview.test.jsx', 'src/components/Chat/Composer/ReferenceCategoryPanel.test.jsx', 'src/components/Chat/Composer/{conversationPlaceholder,attachmentPurpose,purposeUpload,composerLayout,presetReferences,editorLinks,skillExample,skillExampleThinking,skillExampleInstallation,templatePromptSync,referenceTree,referenceCatalog,sendQueue}.test.js', 'src/components/Chat/Composer/SendQueuePanel.test.jsx', 'src/components/Chat/Composer/CustomModelsDialog.test.jsx', 'src/components/Chat/Composer/ThinkingLevelSlider.test.jsx', 'src/components/Chat/Composer/AttachmentUploadCards.test.jsx', 'src/components/Chat/Composer/attachmentPrompt.test.jsx', 'src/components/Chat/Composer/useUploadCardVisibility.test.jsx', 'src/shared/quickSkillManifest.test.ts'],
  },
});
