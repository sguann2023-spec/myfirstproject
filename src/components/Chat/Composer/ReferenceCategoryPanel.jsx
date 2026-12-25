import React from 'react';
import { useTranslation } from 'react-i18next';

import {
  REFERENCE_TABS,
  ensureReferenceFont,
  filterReferenceItems,
  getReferenceItems,
  referenceFontFamily,
  toReferenceItem,
  useReferenceCatalog
} from './referenceCatalog';
import './Composer.css';

export function ReferenceTabBar({ activeTab, onChange }) {
  const { t } = useTranslation();
  return (
    <div className="chat-panel__reference-tabs" role="tablist">
      {REFERENCE_TABS.map((tab) => (
        <button
          key={tab}
          type="button"
          role="tab"
          aria-selected={activeTab === tab}
          className={`chat-panel__reference-tab ${activeTab === tab ? 'active' : ''}`.trim()}
          onMouseDown={(event) => {
            event.preventDefault();
            onChange(tab);
          }}
        >
          {t(`referencePanel.tabs.${tab}`)}
        </button>
      ))}
    </div>
  );
}

// 字体文件按需加载：行进入视口或被悬停/键盘选中时才拉取。
function FontSample({ item, className, children }) {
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
      className={className}
      style={ready ? { fontFamily: `"${referenceFontFamily(item.id)}", sans-serif` } : undefined}
    >
      {children}
    </span>
  );
}

function ReferencePresetRow({ category, item, active, onSelect, onHover }) {
  const { t } = useTranslation();
  const ref = React.useRef(null);

  React.useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const renderThumb = () => {
    if (category === 'color') {
      return <span className="chat-panel__reference-preset-thumb" style={{ background: item.id }} />;
    }
    if (category === 'font') {
      return (
        <span className="chat-panel__reference-preset-thumb chat-panel__reference-preset-thumb--text">
          <FontSample item={item} className="chat-panel__reference-preset-font">{t('referencePanel.fontSample')}</FontSample>
        </span>
      );
    }
    if (category === 'beauty') {
      return (
        <span className="chat-panel__reference-preset-thumb">
          {item.imageUrl ? <img src={item.imageUrl} alt="" /> : null}
        </span>
      );
    }
    return (
      <span
        className="chat-panel__reference-preset-thumb chat-panel__reference-preset-thumb--sheet"
        style={item.sheetUrl ? { backgroundImage: `url("${item.sheetUrl}")` } : undefined}
      />
    );
  };

  const renderPreview = () => {
    if (category === 'color') {
      return (
        <div className="chat-panel__reference-preset-preview chat-panel__reference-preset-preview--text">
          <span style={{ color: item.id }}>{t('referencePanel.colorSample')}</span>
        </div>
      );
    }
    if (category === 'font') {
      return (
        <div className="chat-panel__reference-preset-preview chat-panel__reference-preset-preview--text">
          <FontSample item={item}>{t('referencePanel.fontSample')}</FontSample>
        </div>
      );
    }
    if (category === 'beauty') {
      return item.imageUrl ? (
        <div className="chat-panel__reference-preset-preview">
          <img src={item.imageUrl} alt="" />
        </div>
      ) : null;
    }
    const source = item.gifUrl || item.sheetUrl;
    if (!source) return null;
    return (
      <div className="chat-panel__reference-preset-preview">
        <img src={source} alt="" />
      </div>
    );
  };

  return (
    <button
      ref={ref}
      type="button"
      className={`chat-panel__reference-preset-item ${active ? 'active' : ''}`.trim()}
      onMouseEnter={() => onHover(item.uid)}
      onMouseLeave={() => onHover('')}
      onMouseDown={(event) => {
        event.preventDefault();
        onSelect(item);
      }}
    >
      <span className="chat-panel__reference-preset-row">
        {renderThumb()}
        <span className="chat-panel__reference-preset-texts">
          <span className="chat-panel__reference-preset-name">{item.name}</span>
          <span className="chat-panel__reference-preset-id">{item.id}</span>
        </span>
      </span>
      {active ? renderPreview() : null}
    </button>
  );
}

export function ReferenceCategoryList({ category, query, activeUid, onSelect }) {
  const { t } = useTranslation();
  const { catalog, loading } = useReferenceCatalog(true);
  const [hoverUid, setHoverUid] = React.useState('');
  const label = t(`referencePanel.tabs.${category}`);
  const items = React.useMemo(
    () => filterReferenceItems(getReferenceItems(catalog, category), query)
      .map((item) => toReferenceItem(category, item, label)),
    [catalog, category, label, query]
  );

  if (loading && items.length === 0) {
    return <div className="chat-panel__skill-mention-empty">{t('referencePanel.loading')}</div>;
  }
  if (items.length === 0) {
    return (
      <div className="chat-panel__skill-mention-empty">
        {query ? t('referencePanel.noMatchingPresets') : t('referencePanel.noPresets')}
      </div>
    );
  }

  return (
    <div className="chat-panel__reference-preset-list">
      {items.map((item) => (
        <ReferencePresetRow
          key={item.uid}
          category={category}
          item={item}
          active={item.uid === activeUid || item.uid === hoverUid}
          onSelect={onSelect}
          onHover={setHoverUid}
        />
      ))}
    </div>
  );
}
