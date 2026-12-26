import React from 'react';
import { ArrowRightLeft, Film, Folder, ScanFace, Search, Sparkles, Type } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  REFERENCE_GROUPS, REFERENCE_TABS, ensureReferenceFont, getDefaultTab, getRootTab, referenceFontFamily
} from './referenceCatalog';
import './Composer.css';

const TAB_ICONS = {
  files: Folder,
  text: Type,
  mediaAnimation: Film,
  transition: ArrowRightLeft,
  effects: Sparkles,
  beauty: ScanFace,
};

function ReferenceTabBar({ activeTab, onChange }) {
  const { t } = useTranslation();
  const stripRef = React.useRef(null);
  const [tip, setTip] = React.useState(null);
  const index = REFERENCE_TABS.indexOf(activeTab);

  const showTip = (event, tab) => {
    if (tab === activeTab) return;
    const button = event.currentTarget.getBoundingClientRect();
    const footer = stripRef.current.parentElement.getBoundingClientRect();
    setTip({ tab, left: button.left + button.width / 2 - footer.left });
  };

  React.useLayoutEffect(() => {
    setTip(null);
    const strip = stripRef.current;
    const selected = strip.children[index];
    const revealTab = () => {
      const left = selected.offsetLeft - strip.scrollLeft;
      if (left < 0) strip.scrollLeft += left;
      else if (left + selected.offsetWidth > strip.clientWidth) {
        strip.scrollLeft += left + selected.offsetWidth - strip.clientWidth;
      }
    };
    revealTab();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(revealTab);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [index]);

  return (
    <div
      className="chat-panel__reference-footer"
      onMouseDown={(event) => { event.preventDefault(); setTip(null); }}
      onMouseLeave={() => setTip(null)}
    >
      <div ref={stripRef} className="chat-panel__reference-tabs" role="tablist" onScroll={() => setTip(null)}>
        {REFERENCE_TABS.map((tab) => {
          const Icon = TAB_ICONS[tab];
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-label={t(`referencePanel.tabs.${tab}`)}
              aria-selected={activeTab === tab}
              className="chat-panel__reference-tab"
              onMouseEnter={(event) => showTip(event, tab)}
              onMouseLeave={() => setTip(null)}
              onClick={() => onChange(tab)}
            >
              <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {tip && tip.tab !== activeTab && (
        <span key={tip.tab} className="chat-panel__reference-tip" role="tooltip" style={{ '--tip-x': `${tip.left}px` }}>
          {t(`referencePanel.tabs.${tip.tab}`)}
        </span>
      )}
    </div>
  );
}

function ReferenceCategories({ root, tab, onChange }) {
  const { t } = useTranslation();
  const section = REFERENCE_GROUPS.textAnimation.includes(tab) ? 'textAnimation' : tab;
  const row = (group, active) => (
    <div role="tablist" aria-label={t(`referencePanel.tabs.${group}`)} className="chat-panel__reference-subtabs">
      {REFERENCE_GROUPS[group].map((key) => (
        <button
          key={key} type="button" role="tab" aria-label={t(`referencePanel.tabs.${key}`)} aria-selected={active === key}
          onClick={() => { if (active !== key) onChange(key); }}
        >
          {t(`referencePanel.tabs.${key}`)}
        </button>
      ))}
    </div>
  );
  return (
    <div key={root} className="chat-panel__reference-categories">
      {row(root, section)}
      {REFERENCE_GROUPS[section] && row(section, tab)}
    </div>
  );
}

// 字体文件按需加载：行进入视口时才拉取。
function FontSample({ item }) {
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
      {item.tags?.includes('Latin') ? 'Aa 123' : t('referencePanel.fontSample')}
    </span>
  );
}

function MediaSample({ item, play }) {
  const source = item.imageUrl || (play && item.gifUrl);
  if (source) return <img src={source} alt="" loading="lazy" />;
  if (item.sheetUrl) {
    // The middle frame of the 3×3 sheet usually shows the effect; the first is often blank.
    return <img className="chat-panel__reference-sheet" src={item.sheetUrl} alt="" loading="lazy" />;
  }
  return <Film size={16} />;
}

const ReferencePresetRow = React.memo(function ReferencePresetRow({ category, item, index, active, onSelect, onHover }) {
  return (
    <button
      type="button"
      className={`chat-panel__reference-preset-item${active ? ' active' : ''}`}
      title={`${item.name} · ${item.id}`}
      onMouseMove={active ? undefined : () => onHover(index)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onSelect(item)}
    >
      {category === 'font' ? (
        <FontSample item={item} />
      ) : (
        <span className="chat-panel__reference-preset-thumb"><MediaSample item={item} play={active} /></span>
      )}
      <span className="chat-panel__reference-preset-name">{item.name}</span>
      <span className="chat-panel__reference-preset-id">{item.id}</span>
    </button>
  );
});

export function ReferencePanelContent({
  tab, onTabChange, query, items, catalog, activeIndex, onActiveIndexChange, onSelect, children
}) {
  const { t } = useTranslation();
  const rootTab = getRootTab(tab);
  const { total = items.length, loading, error, hasMore, loadMore } = catalog || {};
  const changeTab = (next) => {
    if (next === tab || next === rootTab) return;
    onActiveIndexChange(0);
    onTabChange(getDefaultTab(next));
  };
  const listRef = React.useRef(null);
  const hoveredIndex = React.useRef(null);
  const isFiles = tab === 'files';
  const active = items[activeIndex];
  const showMedia = !isFiles && tab !== 'font' && active;
  const handleHover = React.useCallback((index) => {
    hoveredIndex.current = index;
    onActiveIndexChange(index);
  }, [onActiveIndexChange]);

  React.useLayoutEffect(() => {
    listRef.current.scrollTop = 0;
    hoveredIndex.current = null;
  }, [tab, query]);

  React.useLayoutEffect(() => {
    // Only scroll the results, never the editor, the footer or an outer clipping ancestor.
    const pointer = hoveredIndex.current === activeIndex;
    hoveredIndex.current = null;
    if (pointer || !active) return;
    const list = listRef.current;
    if (!isFiles && activeIndex === 0) {
      list.scrollTop = 0;
      return;
    }
    const row = list.querySelector('button.active');
    if (!row) return;
    const bounds = list.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    if (rect.top < bounds.top) list.scrollTop += rect.top - bounds.top;
    else if (rect.bottom > bounds.bottom) list.scrollTop += rect.bottom - bounds.bottom;
  }, [activeIndex, active?.uid, isFiles]);

  return (
    <>
      <div className="chat-panel__reference-heading">
        <strong>{t(`referencePanel.tabs.${rootTab}`)}</strong>
        {!isFiles && (total > 0 || (!error && !loading)) && <span>{total}</span>}
        <span className="chat-panel__reference-query">
          <Search size={13} aria-hidden="true" />
          <span>{query ? `#${query}` : t('referencePanel.searchHint')}</span>
        </span>
      </div>
      {REFERENCE_GROUPS[rootTab] && <ReferenceCategories root={rootTab} tab={tab} onChange={changeTab} />}
      <div className={`chat-panel__reference-body${showMedia ? ' chat-panel__reference-body--media' : ''}`}>
        <div ref={listRef} className="chat-panel__skill-mention-list">
          {isFiles ? children : items.map((item, index) => (
            <ReferencePresetRow
              key={item.uid}
              category={tab}
              item={item}
              index={index}
              active={index === activeIndex}
              onSelect={onSelect}
              onHover={handleHover}
            />
          ))}
          {!isFiles && !items.length && !error && (
            <div className="chat-panel__skill-mention-empty">
              {loading ? t('referencePanel.loading') : t(query ? 'referencePanel.noMatches' : 'referencePanel.emptyCategory')}
            </div>
          )}
          {error && <div className="chat-panel__skill-mention-empty" role="alert">{t('referencePanel.pageError')}</div>}
          {(hasMore || error) && (
            <button
              type="button"
              className="chat-panel__reference-load-more"
              disabled={loading}
              onMouseDown={(event) => event.preventDefault()}
              onClick={loadMore}
            >
              {loading ? t('referencePanel.loading') : error ? t('referencePanel.retry') : t('referencePanel.loadMore')}
            </button>
          )}
        </div>
        {showMedia && (
          <div className="chat-panel__reference-preview">
            <div className="chat-panel__reference-preview-frame"><MediaSample item={active} play /></div>
            <strong>{active.name}</strong>
            <span>{active.id}</span>
          </div>
        )}
      </div>
      <ReferenceTabBar activeTab={rootTab} onChange={changeTab} />
    </>
  );
}
