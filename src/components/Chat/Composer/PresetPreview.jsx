import React from 'react';
import { Film } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ReferenceHoverPreview from './FileReferenceImagePreview';
import { ensureReferenceFont, referenceFontFamily } from './referenceCatalog';

function FontSample({ item, compact }) {
  const { t } = useTranslation();
  const ref = React.useRef(null);
  const [ready, setReady] = React.useState(false);

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    let cancelled = false;
    const load = () => {
      ensureReferenceFont(item.id, item.fontUrl).then((ok) => { if (!cancelled && ok) setReady(true); });
    };
    if (typeof IntersectionObserver !== 'function') {
      load();
      return () => { cancelled = true; };
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    });
    observer.observe(element);
    return () => { cancelled = true; observer.disconnect(); };
  }, [item.id, item.fontUrl]);

  return (
    <span
      ref={ref}
      className="chat-panel__reference-preset-font"
      style={ready ? { fontFamily: `"${referenceFontFamily(item.id)}", sans-serif` } : undefined}
    >
      {compact ? 'Aa' : item.tags?.includes('Latin') ? 'Aa 123' : t('referencePanel.fontSample')}
    </span>
  );
}

function MediaSample({ item, play }) {
  const [failed, setFailed] = React.useState([]);
  const image = [item.imageUrl, play && item.gifUrl, item.sheetUrl, item.gifUrl]
    .find((src) => src && !failed.includes(src));
  if (!image) return <Film size={16} />;
  return (
    <img
      className={image === item.sheetUrl ? 'chat-panel__reference-sheet' : undefined}
      src={image} alt="" loading="lazy" onError={() => setFailed((previous) => [...previous, image])}
    />
  );
}

export function PresetThumbnail({ item, active, compact }) {
  if (item.category === 'font') return <FontSample item={item} compact={compact} />;
  return (
    <span className="chat-panel__reference-preset-thumb">
      <MediaSample item={item} play={active} />
    </span>
  );
}

function renderPresetPreview(item) {
  return (
    <div className="chat-panel__file-ref-preview chat-panel__preset-preview">
      <div className="chat-panel__file-ref-preview-title">{item.name}</div>
      {item.category === 'font' ? <FontSample item={item} /> : <MediaSample item={item} play />}
    </div>
  );
}

export function PresetPreview({ item, placement, children }) {
  return (
    <ReferenceHoverPreview file={item} placement={placement} renderPreview={renderPresetPreview} zIndex={1401}>
      {children}
    </ReferenceHoverPreview>
  );
}
