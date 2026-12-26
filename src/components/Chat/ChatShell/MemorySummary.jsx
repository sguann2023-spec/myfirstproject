import React from 'react';
import { useTranslation } from 'react-i18next';
import { findColorLiterals, findPresetMarkers, formatPresetMarker } from '../../../packages/shared/presetMarkers';
import { PresetChip } from '../Composer/PresetReference';
import { resolvePresetMarkers } from '../Composer/presetText';

export default function MemorySummary({ text }) {
  const { t } = useTranslation();
  const [resolved, setResolved] = React.useState(null);
  const markers = React.useMemo(() => findPresetMarkers(text), [text]);
  React.useEffect(() => {
    if (!markers.length) return undefined;
    let current = true;
    resolvePresetMarkers(markers, t).then(items => {
      if (current) setResolved({ text, items });
    });
    return () => { current = false; };
  }, [markers, text, t]);

  const parts = [];
  let cursor = 0;
  const spans = [...markers, ...findColorLiterals(text)].sort((a, b) => a.from - b.from);
  for (const span of spans) {
    const item = span.category && resolved?.text === text
      ? resolved.items.get(formatPresetMarker(span.category, span.id)) : null;
    parts.push(text.slice(cursor, span.from));
    if (item) parts.push(<PresetChip key={span.from} item={item} />);
    else if (!span.category) parts.push(<span key={span.from} className="chat-panel__preset-color" style={{ '--preset-color': span.raw }}>{span.raw}</span>);
    else parts.push(span.raw);
    cursor = span.to;
  }
  return <p className="chat-editing-memory__summary">{parts}{text.slice(cursor)}</p>;
}
