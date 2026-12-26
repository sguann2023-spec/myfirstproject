import React from 'react';

import { createLocalFileUrl } from './referenceFiles';

export const REFERENCE_TABS = ['files', 'text', 'mediaAnimation', 'transition', 'effects', 'beauty'];
export const REFERENCE_GROUPS = {
  text: ['font', 'flower', 'textAnimation', 'textTemplate'],
  textAnimation: ['textIn', 'textOut', 'textLoop', 'remocn', 'caption'],
  mediaAnimation: ['mediaIn', 'mediaOut', 'mediaLoop', 'mediaCombo'],
  transition: ['all', 'basic', 'motion', 'mask', 'light', 'creative'],
  effects: ['effect', 'characterEffect'],
};

const parents = new Map(Object.entries(REFERENCE_GROUPS).flatMap(([group, tabs]) => tabs.map((tab) => [tab, group])));
const motionTypes = {
  textIn: 'in', textOut: 'out', textLoop: 'loop',
  mediaIn: 'in', mediaOut: 'out', mediaLoop: 'loop', mediaCombo: 'combo',
};

export const getRootTab = (tab) => {
  const parent = parents.get(tab);
  return parent ? getRootTab(parent) : tab;
};
export const getDefaultTab = (tab) => REFERENCE_GROUPS[tab]?.[0] ?? tab;

// UI groups don't change catalog keys or the IDs used by the editing tools.
export function getReferenceFilter(tab) {
  const parent = parents.get(tab);
  if (motionTypes[tab]) return { category: parent, animation: motionTypes[tab] };
  if (parent === 'transition') return tab === 'all' ? { category: parent } : { category: parent, transitionGroup: tab };
  return { category: tab };
}

const EMPTY_PAGE = { items: [], total: 0, loading: false, error: false };

export function useReferenceCatalog(open, tab, query, t) {
  const request = React.useMemo(() => (
    open && tab !== 'files' ? { ...getReferenceFilter(tab), query } : null
  ), [open, tab, query]);
  const [result, setResult] = React.useState(EMPTY_PAGE);
  const pending = React.useRef(null);

  const fetchPage = React.useCallback(async (offset) => {
    if (!request || pending.current === request) return;
    pending.current = request;
    setResult((previous) => ({ ...(offset ? previous : EMPTY_PAGE), request, loading: true, error: false }));
    try {
      const { items, total } = await window.api.reference.getCatalog({ ...request, offset });
      if (pending.current !== request) return;
      setResult((previous) => ({
        request, items: offset ? [...previous.items, ...items] : items, total, loading: false, error: false,
      }));
    } catch {
      if (pending.current === request) setResult((previous) => ({ ...previous, loading: false, error: true }));
    } finally {
      if (pending.current === request) pending.current = null;
    }
  }, [request]);

  React.useEffect(() => {
    if (!request) return undefined;
    void fetchPage(0);
    return () => { pending.current = null; };
  }, [request, fetchPage]);

  const current = result.request === request ? result : EMPTY_PAGE;
  const category = request?.category;
  const label = category ? t(`referencePanel.tabs.${category === 'mediaAnimation' ? tab : category}`) : '';
  const items = React.useMemo(() => current.items.map((item) => toReferenceItem(category, item, label)), [current.items, category, label]);
  return {
    items, total: current.total, error: current.error,
    loading: Boolean(request) && (current === EMPTY_PAGE || current.loading),
    hasMore: items.length < current.total,
    loadMore: () => fetchPage(items.length),
  };
}

// 插入文本：分类名 + 名称（ID），美颜带参数。
export const buildReferenceInsertText = (category, item, label) => {
  if (!item) return '';
  const name = item.name || item.id;
  if (category === 'beauty') return `${label} ${name}（smooth ${item.smooth}，brighten ${item.brighten}）`;
  return `${label} ${name}（${item.id}）`;
};

export const toReferenceItem = (category, item, label) => ({
  ...item,
  category,
  uid: `reference:${category}:${item.id}`,
  insertText: buildReferenceInsertText(category, item, label),
  sheetUrl: item.sheet ? createLocalFileUrl(item.sheet) : '',
  gifUrl: item.gif ? createLocalFileUrl(item.gif) : '',
  imageUrl: item.image ? createLocalFileUrl(item.image) : '',
  fontUrl: item.font ? createLocalFileUrl(item.font) : ''
});

const loadedFonts = new Map();

// 字体只在行可见或悬停时加载，避免一次拉起几十个 CJK 字体文件。
export function ensureReferenceFont(id, fontUrl) {
  if (!fontUrl || typeof FontFace !== 'function') return Promise.resolve(false);
  if (!loadedFonts.has(id)) {
    const family = `vectcut-reference-${id}`;
    const face = new FontFace(family, `url("${fontUrl}")`);
    loadedFonts.set(id, face.load().then((loaded) => {
      document.fonts.add(loaded);
      return true;
    }).catch(() => false));
  }
  return loadedFonts.get(id);
}

export const referenceFontFamily = (id) => `vectcut-reference-${id}`;
