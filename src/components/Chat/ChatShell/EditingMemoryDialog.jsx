import React from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Input } from 'antd';
import { EDITING_MEMORY_MAX_TEXT_LENGTH } from '@shared/editingMemory';
import ReferencePanel, { useReferencePanel } from '../Composer/ReferencePanel';
import { createLocalReferenceFile, getBaseName, normalizePath, tryGetNativeFilePath } from '../Composer/referenceFiles';

const { TextArea } = Input;

const isWindows = typeof process !== 'undefined' && process.platform === 'win32';

// `#` opens the reference panel only when nothing but a query follows it on the current line.
const readMention = (text, caret) => {
  const before = text.slice(0, caret);
  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.slice(lineStart);
  const hashIndex = line.lastIndexOf('#');
  if (hashIndex < 0) return null;
  const query = line.slice(hashIndex + 1);
  if (/[\s@#]/.test(query)) return null;
  return { query, start: lineStart + hashIndex, end: caret };
};

const EditingMemoryDialog = ({ open, onClose, scope, status, memory }) => {
  const { t } = useTranslation();
  const [draft, setDraft] = React.useState(null);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState(null);
  const [mention, setMention] = React.useState(null);
  const [pickedFiles, setPickedFiles] = React.useState([]);
  const [panelPosition, setPanelPosition] = React.useState(null);
  const fieldRef = React.useRef(null);
  const pendingCaretRef = React.useRef(null);
  const { agentId, sessionId, workspacePath } = scope || {};
  const editable = status === 'ready' || status === 'empty';
  const saved = memory?.text ?? '';
  const value = draft ?? saved;
  const panelOpen = Boolean(mention) && editable;
  const referenceQuery = String(mention?.query || '').trim().toLowerCase();
  const panel = useReferencePanel({ open: panelOpen, query: referenceQuery, workspacePath, localFiles: pickedFiles });
  const itemsRef = React.useRef(panel.items);
  React.useEffect(() => { itemsRef.current = panel.items; }, [panel.items]);

  // A newer snapshot is the source of truth and replaces whatever was being typed.
  React.useEffect(() => {
    setDraft(null);
    setError(null);
  }, [saved]);

  React.useEffect(() => {
    if (!open) return;
    setPickedFiles([]);
    setMention(null);
  }, [open]);

  React.useEffect(() => {
    if (!mention) return;
    const itemCount = panel.items.length;
    // Nothing to select yet; resetting here would loop while the list is still empty.
    if (itemCount === 0 || mention.activeIndex <= itemCount - 1) return;
    setMention((previous) => (previous ? { ...previous, activeIndex: 0 } : previous));
  }, [mention, panel.items.length]);

  React.useEffect(() => {
    if (!panelOpen) return undefined;
    const handlePointerDown = (event) => {
      if (fieldRef.current?.contains(event.target)) return;
      setMention(null);
    };
    document.addEventListener('mousedown', handlePointerDown, true);
    return () => document.removeEventListener('mousedown', handlePointerDown, true);
  }, [panelOpen]);

  React.useLayoutEffect(() => {
    if (!panelOpen) {
      setPanelPosition(null);
      return;
    }
    const element = fieldRef.current?.querySelector('textarea');
    if (!element) return;
    const rect = element.getBoundingClientRect();
    const width = Math.min(panel.tab === 'files' ? 320 : 420, window.innerWidth - 16);
    const spaceBelow = window.innerHeight - rect.bottom;
    const above = spaceBelow < 260 && rect.top > spaceBelow;
    setPanelPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      top: above ? rect.top - 6 : rect.bottom + 6,
      above,
    });
  }, [panelOpen, panel.tab]);

  React.useLayoutEffect(() => {
    const caret = pendingCaretRef.current;
    if (caret === null) return;
    pendingCaretRef.current = null;
    const element = fieldRef.current?.querySelector('textarea');
    if (!element) return;
    element.focus();
    element.setSelectionRange(caret, caret);
  }, [value]);

  const syncMention = (element) => {
    const next = readMention(element.value, element.selectionStart ?? element.value.length);
    setMention((previous) => {
      if (!next) return null;
      const activeIndex = previous && previous.start === next.start ? previous.activeIndex : 0;
      return { ...next, activeIndex };
    });
  };

  const insertReference = (file) => {
    const text = String(file?.insertText || file?.sourcePath || '').trim();
    if (!text || !mention) return;
    pendingCaretRef.current = mention.start + text.length + 1;
    setDraft(`${value.slice(0, mention.start)}${text} ${value.slice(mention.end)}`);
    setMention(null);
  };

  const handlePickFiles = (fileList) => {
    const additions = [];
    for (const file of fileList || []) {
      const sourcePath = normalizePath(file?.path || tryGetNativeFilePath(file) || '').trim();
      if (!sourcePath) continue;
      additions.push(createLocalReferenceFile({
        rootPath: sourcePath,
        node: { path: sourcePath, name: file?.name || getBaseName(sourcePath), type: 'file' },
        sourceType: 'local',
        sourceLabel: '本地文件',
      }));
    }
    if (additions.length === 0) return;
    setPickedFiles((previous) => {
      const seen = new Set(previous.map((item) => item.uid));
      return [...previous, ...additions.filter((item) => !seen.has(item.uid))];
    });
  };

  const handleKeyDown = (event) => {
    if (!mention) return;
    const items = itemsRef.current;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setMention((previous) => (previous
        ? { ...previous, activeIndex: items.length > 0 ? (previous.activeIndex + 1) % items.length : 0 }
        : previous));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setMention((previous) => (previous
        ? { ...previous, activeIndex: items.length > 0 ? (previous.activeIndex - 1 + items.length) % items.length : 0 }
        : previous));
      return;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && items.length > 0) {
      event.preventDefault();
      insertReference(items[mention.activeIndex] || items[0]);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      setMention(null);
    }
  };

  const close = () => {
    if (saving) return;
    setDraft(null);
    setSaving(false);
    setError(null);
    setMention(null);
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
            <div className="chat-editing-memory-dialog__field" ref={fieldRef}>
              <TextArea
                showCount
                maxLength={EDITING_MEMORY_MAX_TEXT_LENGTH}
                value={value}
                placeholder={t('previewTab.editingMemory.empty')}
                aria-label={t('previewTab.editingMemory.title')}
                style={{ height: 288, resize: 'none' }}
                onChange={(event) => {
                  setDraft(event.target.value);
                  syncMention(event.target);
                }}
                onKeyDown={handleKeyDown}
                onKeyUp={(event) => syncMention(event.target)}
                onClick={(event) => syncMention(event.target)}
              />
              {mention && panelPosition ? (
                <ReferencePanel
                  className={`chat-editing-memory-dialog__reference-panel ${
                    panelPosition.above ? 'chat-editing-memory-dialog__reference-panel--above' : ''
                  }`.trim()}
                  style={{ left: `${panelPosition.left}px`, top: `${panelPosition.top}px` }}
                  panel={panel}
                  activeUid={panel.items[mention.activeIndex]?.uid || ''}
                  onSelect={insertReference}
                  onPickFiles={handlePickFiles}
                />
              ) : null}
            </div>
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
