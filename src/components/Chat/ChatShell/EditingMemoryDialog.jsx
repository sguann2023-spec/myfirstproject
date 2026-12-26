import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { StarterKit } from '@tiptap/starter-kit';
import { EDITING_MEMORY_MAX_TEXT_LENGTH } from '@shared/editingMemory';
import { formatPresetMarker } from '@shared/presetMarkers';
import ReferencePanel, { useReferencePanel } from '../Composer/ReferencePanel';
import { PresetReference } from '../Composer/PresetReference';
import { memoryText, plainParagraphs, PresetText } from '../Composer/presetText';
import { getReferencePanelPosition } from '../Composer/referencePanelPosition';
import { createLocalReferenceFile, getBaseName, normalizePath, tryGetNativeFilePath } from '../Composer/referenceFiles';

const isWindows = typeof process !== 'undefined' && process.platform === 'win32';
const memoryKit = StarterKit.configure({
  bold: false, italic: false, strike: false, underline: false, code: false, link: false,
  bulletList: false, orderedList: false, listItem: false, listKeymap: false,
  heading: false, codeBlock: false, blockquote: false, horizontalRule: false, trailingNode: false,
});

// The storage limit counts the full notation, not the number of visible chips.
const MemoryLimit = Extension.create({
  name: 'memoryLimit',
  addProseMirrorPlugins() {
    return [new Plugin({
      filterTransaction: tr => !tr.docChanged || memoryText(tr.doc).length <= EDITING_MEMORY_MAX_TEXT_LENGTH,
    })];
  },
});

function readMention({ selection }) {
  if (!selection.empty) return null;
  const { $from, from } = selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC');
  const index = before.lastIndexOf('#');
  if (index < 0) return null;
  const query = before.slice(index + 1);
  if (/[\s@#\uFFFC]/.test(query) || /^[a-f\d]{6}(?:[a-f\d]{2})?(?:\W|$)/i.test(query)) return null;
  return { query, start: $from.start() + index, end: from };
}

function MemoryEditor({ initialText, workspacePath, onChange }) {
  const { t } = useTranslation();
  const [mention, setMention] = React.useState(null);
  const [pickedFiles, setPickedFiles] = React.useState([]);
  const [panelPosition, setPanelPosition] = React.useState(null);
  const fieldRef = React.useRef(null);
  const panel = useReferencePanel({
    open: Boolean(mention), query: mention?.query.toLowerCase() || '', workspacePath, localFiles: pickedFiles,
  });
  const syncMention = (state) => {
    const next = readMention(state);
    setMention((previous) => {
      if (!next) return null;
      if (previous?.start === next.start && previous.query === next.query) return previous;
      return { ...next, activeIndex: 0 };
    });
  };

  const insertReference = (item) => {
    if (!mention || !editor || editor.isDestroyed) return;
    const marker = formatPresetMarker(item.category, item.id);
    const path = String(item.sourcePath || '').trim();
    if (!marker && !path) return;
    const { start, end } = mention;
    const { schema, tr } = editor.state;
    const content = marker
      ? [schema.nodes.presetReference.create(item), schema.text(' ')]
      : [schema.text(`${path} `)];
    editor.view.dispatch(tr.replaceWith(start, end, content).scrollIntoView());
    editor.view.focus();
    if (editor.state.doc === tr.doc) setMention(null);
  };

  const handleKeyDown = (_, event) => {
    if (!mention || !panelPosition || event.isComposing || event.keyCode === 229) return false;
    const { items } = panel;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setMention(previous => previous && ({ ...previous,
        activeIndex: items.length ? (previous.activeIndex + step + items.length) % items.length : 0,
      }));
      return true;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && items.length) {
      insertReference(items[mention.activeIndex] || items[0]);
      return true;
    }
    if (event.key === 'Escape') {
      setMention(null);
      return true;
    }
    return false;
  };

  const editor = useEditor({
    extensions: [memoryKit, PresetReference, PresetText.configure({ t, plainOnly: true }), MemoryLimit],
    content: { type: 'doc', content: plainParagraphs(initialText) },
    editorProps: {
      attributes: {
        class: 'chat-editing-memory-dialog__editor', role: 'textbox', 'aria-multiline': 'true',
        'aria-label': t('previewTab.editingMemory.title'), 'aria-placeholder': t('previewTab.editingMemory.empty'),
      },
      handleKeyDown,
    },
    onUpdate: ({ editor: instance }) => {
      onChange(memoryText(instance.state.doc));
      syncMention(instance.state);
    },
    onSelectionUpdate: ({ editor: instance }) => syncMention(instance.state),
    onFocus: ({ editor: instance }) => syncMention(instance.state),
  });

  const setActiveIndex = React.useCallback((activeIndex) => {
    setMention((previous) => previous && { ...previous, activeIndex });
  }, []);
  React.useEffect(() => {
    if (mention && mention.activeIndex >= panel.items.length && mention.activeIndex !== 0) setActiveIndex(0);
  }, [mention, panel.items.length, setActiveIndex]);

  const hashStart = mention?.start;
  React.useLayoutEffect(() => {
    if (hashStart == null || !editor || editor.isDestroyed) {
      setPanelPosition(null);
      return;
    }
    const element = editor.view.dom;
    const updatePosition = () => {
      if (editor.isDestroyed || hashStart + 1 > editor.state.doc.content.size) return;
      const anchor = editor.view.coordsAtPos(hashStart + 1, -1);
      const field = element.getBoundingClientRect();
      if (field.height && (anchor.bottom <= field.top || anchor.top >= field.bottom)) {
        setPanelPosition(null);
        return;
      }
      setPanelPosition(getReferencePanelPosition(anchor, {
        left: 8, top: 8, right: window.innerWidth - 8, bottom: window.innerHeight - 8,
      }));
    };
    const handlePointerDown = (event) => {
      if (!fieldRef.current?.contains(event.target)) setMention(null);
    };
    updatePosition();
    document.addEventListener('mousedown', handlePointerDown, true);
    element.addEventListener('scroll', updatePosition);
    window.addEventListener('resize', updatePosition);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      element.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', updatePosition);
    };
  }, [editor, hashStart, mention?.query]);

  const handlePickFiles = (fileList) => {
    const additions = [];
    for (const file of fileList || []) {
      const sourcePath = normalizePath(file?.path || tryGetNativeFilePath(file) || '').trim();
      if (!sourcePath) continue;
      additions.push(createLocalReferenceFile({
        rootPath: sourcePath,
        node: { path: sourcePath, name: getBaseName(sourcePath), type: 'file' },
        sourceType: 'local', sourceLabel: '本地文件',
      }));
    }
    setPickedFiles((previous) => {
      const seen = new Set(previous.map((item) => item.uid));
      return [...previous, ...additions.filter((item) => !seen.has(item.uid))];
    });
  };

  return (
    <div className="chat-editing-memory-dialog__field" ref={fieldRef}>
      <EditorContent editor={editor} />
      <span className="chat-editing-memory-dialog__count">{editor ? memoryText(editor.state.doc).length : initialText.length} / {EDITING_MEMORY_MAX_TEXT_LENGTH}</span>
      {mention && panelPosition && (
        <ReferencePanel
          className="chat-editing-memory-dialog__reference-panel"
          style={panelPosition}
          panel={panel}
          activeIndex={mention.activeIndex}
          onActiveIndexChange={setActiveIndex}
          onSelect={insertReference}
          onPickFiles={handlePickFiles}
        />
      )}
    </div>
  );
}

const EditingMemoryDialog = ({ open, onClose, scope, status, memory }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = React.useState(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState(null);
  const { agentId, sessionId, workspacePath } = scope || {};
  const editable = status === 'ready' || status === 'empty';
  const saved = memory?.text ?? '';
  const value = draft ?? saved;

  // The editor is keyed by the snapshot so AI writes also reset undo history.
  React.useEffect(() => {
    setDraft(null);
    setError(null);
  }, [saved]);

  const close = () => {
    if (saving) return;
    setDraft(null);
    setSaving(false);
    setError(null);
    onClose();
  };

  const submit = async () => {
    const text = value.trim();
    if (!text || saving) return;
    const bridge = window.electronAPI?.cherryChatStream;
    if (!bridge?.saveEditingMemory) {
      setError('failed');
      return;
    }
    setSaving(true);
    setError(null);
    let response;
    try {
      response = await bridge.saveEditingMemory(agentId, sessionId, text);
    } catch {
      response = null;
    }
    setSaving(false);
    if (!response?.ok) {
      setError(response?.error || 'failed');
      return;
    }
    setDraft(null);
    setError(null);
    onClose();
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div className="chat-editing-memory-dialog__mask" onClick={close}>
      <div
        className="chat-editing-memory-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="editing-memory-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="chat-editing-memory-dialog__header">
          <h2 id="editing-memory-dialog-title" className="chat-editing-memory-dialog__title">
            {t('previewTab.editingMemory.title')}
          </h2>
          <p className="chat-editing-memory-dialog__hint">{t('previewTab.editingMemory.hint')}</p>
          <button
            type="button"
            className={`traffic-btn close chat-editing-memory-dialog__close ${
              isWindows ? 'chat-editing-memory-dialog__close--win' : 'chat-editing-memory-dialog__close--mac'
            }`}
            aria-label={t('previewTab.editingMemory.close')}
            onClick={close}
          />
        </div>
        <div className="chat-editing-memory-dialog__body">
          {editable ? (
            <MemoryEditor key={saved} initialText={saved} workspacePath={workspacePath} onChange={setDraft} />
          ) : (
            <p className="chat-editing-memory-dialog__status" role="status">{t(`previewTab.editingMemory.${status}`)}</p>
          )}
          {error ? (
            <p className="chat-editing-memory-dialog__error" role="alert">
              {t(`previewTab.editingMemory.errors.${error}`, { defaultValue: t('previewTab.editingMemory.errors.failed') })}
            </p>
          ) : null}
        </div>
        <div className="chat-editing-memory-dialog__actions">
          <button type="button" className="chat-editing-memory-dialog__cancel" disabled={saving} onClick={close}>
            {t('previewTab.editingMemory.cancel')}
          </button>
          {editable ? (
            <button
              type="button"
              className={`chat-editing-memory-dialog__save ${value.trim() && !saving ? 'chat-editing-memory-dialog__save--enabled' : ''}`}
              disabled={!value.trim() || saving}
              onClick={submit}
            >
              {t('previewTab.editingMemory.save')}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default EditingMemoryDialog;
