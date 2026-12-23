import React from 'react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import writePenIcon from './write-pen.svg';

const EditingMemoryCard = ({ scope }) => {
  const { t } = useTranslation();
  const titleId = React.useId();
  const entriesId = React.useId();
  const [result, setResult] = React.useState(null);
  const [expanded, setExpanded] = React.useState(false);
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
        if (active && !refreshPending) {
          setResult(next ?? { ok: false });
          if (!next?.ok || !next.snapshot?.entries?.length) setExpanded(false);
        }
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
  const entries = snapshot?.entries ?? [];
  const emptyState = !scope || (result?.ok && !snapshot) ? 'unbound'
    : !result ? 'loading' : !result.ok ? 'error' : 'empty';
  const updatedAt = snapshot?.updatedAt ? dayjs(snapshot.updatedAt) : null;

  return (
    <section className="chat-editing-memory" aria-labelledby={titleId}>
      <div className="chat-editing-memory__header">
        <span className="chat-editing-memory__icon" aria-hidden="true"><img src={writePenIcon} alt="" width="22" height="22" /></span>
        <h2 id={titleId}>{t('previewTab.editingMemory.title')}</h2>
        {entries.length > 0 ? (
          <button type="button" className="chat-preview-start__open artifact-preview__export"
            aria-expanded={expanded} aria-controls={entriesId} onClick={() => setExpanded(!expanded)}>
            {t(`previewTab.editingMemory.${expanded ? 'collapse' : 'expand'}`)}
          </button>
        ) : null}
      </div>
      {updatedAt?.isValid() ? (
        <time className="chat-editing-memory__updated-at" dateTime={snapshot.updatedAt}>
          {t('previewTab.editingMemory.updatedAt', { time: updatedAt.format('YYYY-MM-DD HH:mm') })}
        </time>
      ) : null}
      {!entries.length ? (
        <p className="chat-editing-memory__summary" role="status">{t(`previewTab.editingMemory.${emptyState}`)}</p>
      ) : !expanded ? (
        <>
          <p className="chat-editing-memory__summary chat-editing-memory__summary--excerpt">{entries[0].text}</p>
          {entries.length > 1 ? (
            <span className="chat-editing-memory__more">{t('previewTab.editingMemory.more', { count: entries.length - 1 })}</span>
          ) : null}
        </>
      ) : null}
      <div id={entriesId} hidden={!expanded}>
        {expanded ? (
          <ul className="chat-editing-memory__entries">
            {entries.map(({ id, category, text }) => (
              <li key={id}>
                <strong>{t(`previewTab.editingMemory.categories.${category}`, { defaultValue: category })}</strong>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
};

export default EditingMemoryCard;
