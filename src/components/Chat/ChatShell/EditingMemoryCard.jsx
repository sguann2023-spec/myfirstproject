import React from 'react';
import { useTranslation } from 'react-i18next';
import writePenIcon from './write-pen.svg';

const summaryFor = (text) => {
  const characters = Array.from(text.replace(/\s+/g, ' ').trim());
  return characters.length > 96 ? `${characters.slice(0, 96).join('')}…` : characters.join('');
};

const EditingMemoryCard = ({ scope }) => {
  const { t, i18n } = useTranslation();
  const titleId = React.useId();
  const entriesId = React.useId();
  const [snapshot, setSnapshot] = React.useState(null);
  const [expanded, setExpanded] = React.useState(false);
  const { agentId, sessionId } = scope || {};

  React.useEffect(() => {
    if (!agentId || !sessionId) return undefined;
    const bridge = window.electronAPI?.cherryChatStream;
    if (!bridge?.getEditingMemory) return undefined;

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
          next = null;
        }
        if (active && !refreshPending) {
          const data = next?.ok && next.snapshot?.entries?.length ? next.snapshot : null;
          setSnapshot(data);
          if (!data) setExpanded(false);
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

  if (!snapshot) return null;
  const { entries } = snapshot;
  const updatedAt = snapshot.updatedAt ? new Date(snapshot.updatedAt) : null;
  const lastUpdated = updatedAt && !Number.isNaN(updatedAt.getTime())
    ? new Intl.DateTimeFormat(i18n?.language, { dateStyle: 'medium', timeStyle: 'short' }).format(updatedAt) : '';

  return (
    <section className="chat-editing-memory" aria-labelledby={titleId}>
      <div className="chat-editing-memory__header">
        <span className="chat-editing-memory__icon" aria-hidden="true"><img src={writePenIcon} alt="" width="22" height="22" /></span>
        <div className="chat-editing-memory__heading">
          <h2 id={titleId}>{t('previewTab.editingMemory.title')}</h2>
          {lastUpdated ? (
            <time dateTime={snapshot.updatedAt}>{t('previewTab.editingMemory.updatedAt', { time: lastUpdated })}</time>
          ) : null}
        </div>
        <button type="button" className="chat-preview-start__open artifact-preview__export"
          aria-expanded={expanded} aria-controls={entriesId} onClick={() => setExpanded(!expanded)}>
          {t(`previewTab.editingMemory.${expanded ? 'collapse' : 'expand'}`)}
        </button>
      </div>
      {!expanded ? (
        <p className="chat-editing-memory__summary">
          {summaryFor(entries[0].text)}
          {entries.length > 1 ? (
            <span className="chat-editing-memory__more">{t('previewTab.editingMemory.more', { count: entries.length - 1 })}</span>
          ) : null}
        </p>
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
