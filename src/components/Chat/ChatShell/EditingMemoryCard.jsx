import React from 'react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import EditingMemoryDialog from './EditingMemoryDialog';
import MemorySummary from './MemorySummary';
import writePenIcon from './write-pen.svg';

const EditingMemoryCard = ({ scope, pending = false }) => {
  const { t } = useTranslation();
  const titleId = React.useId();
  const [result, setResult] = React.useState(null);
  const [open, setOpen] = React.useState(false);
  const { agentId, sessionId } = scope || {};

  React.useEffect(() => {
    if (!agentId || !sessionId) return undefined;
    const bridge = window.electronAPI?.cherryChatStream;
    if (!bridge?.getEditingMemory) {
      setResult({ ok: false });
      return undefined;
    }

    let active = true;
    let reading = false;
    let refreshPending = false;
    const refresh = async () => {
      if (!active) return;
      if (reading) {
        refreshPending = true;
        return;
      }
      reading = true;
      do {
        refreshPending = false;
        let next;
        try {
          next = await bridge.getEditingMemory(agentId, sessionId);
        } catch {
          next = { ok: false };
        }
        if (active && !refreshPending) setResult(next ?? { ok: false });
      } while (active && refreshPending);
      reading = false;
    };

    // Subscribe before the first read so a write during startup cannot be missed.
    const unsubscribe = bridge.onEditingMemoryChanged?.(refresh);
    void refresh();
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [agentId, sessionId]);

  const snapshot = result?.ok ? result.snapshot : null;
  const text = snapshot?.text ?? '';
  const status = !scope || (result?.ok && !snapshot) ? (pending ? 'loading' : 'unbound')
    : !result ? 'loading' : !result.ok ? 'error' : text ? 'ready' : 'empty';
  const updatedAt = snapshot?.updatedAt ? dayjs(snapshot.updatedAt) : null;

  const openDialog = () => setOpen(true);

  return (
    <>
      <div className="chat-editing-memory-wrap">
        <div
          className="chat-editing-memory"
          role="button"
          tabIndex={0}
          aria-labelledby={titleId}
          aria-haspopup="dialog"
          onClick={openDialog}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              openDialog();
            }
          }}
        >
          <div className="chat-editing-memory__body">
            <div className="chat-editing-memory__header">
              <span className="chat-editing-memory__icon" aria-hidden="true"><img src={writePenIcon} alt="" width="22" height="22" /></span>
              <h2 id={titleId}>{t('previewTab.editingMemory.title')}</h2>
            </div>
            {updatedAt?.isValid() ? (
              <time className="chat-editing-memory__updated-at" dateTime={snapshot.updatedAt}>
                {t('previewTab.editingMemory.updatedAt', { time: updatedAt.format('YYYY-MM-DD HH:mm') })}
              </time>
            ) : null}
            {status === 'ready' ? (
              <MemorySummary text={text} />
            ) : (
              <p className="chat-editing-memory__summary" role="status">{t(`previewTab.editingMemory.${status}`)}</p>
            )}
          </div>
        </div>
      </div>
      <EditingMemoryDialog open={open} onClose={() => setOpen(false)} scope={scope} status={status} memory={snapshot} />
    </>
  );
};

export default EditingMemoryCard;
