import React from 'react';

import { createLocalFileUrl } from './referenceFiles';

// 文件之外的可选预设分类；顺序即标签顺序。
export const REFERENCE_TABS = [
  'files',
  'font',
  'color',
  'caption',
  'remocn',
  'textAnimation',
  'textTemplate',
  'flower',
  'mediaAnimation',
  'transition',
  'effect',
  'characterEffect',
  'beauty'
];

export const REFERENCE_CATEGORY_TABS = REFERENCE_TABS.filter((tab) => tab !== 'files');

// 字幕常用色；面板实时渲染示例文字，不依赖任何预生成图片。
export const REFERENCE_COLORS = [
  { id: '#FFFFFF', name: '纯白', nameEn: 'White' },
  { id: '#000000', name: '纯黑', nameEn: 'Black' },
  { id: '#FFF9EE', name: '米白', nameEn: 'Cream' },
  { id: '#FFE14D', name: '亮黄', nameEn: 'Bright yellow' },
  { id: '#FFC300', name: '金黄', nameEn: 'Gold' },
  { id: '#FF8A00', name: '橙色', nameEn: 'Orange' },
  { id: '#FF5A5F', name: '珊瑚红', nameEn: 'Coral' },
  { id: '#E60012', name: '正红', nameEn: 'Red' },
  { id: '#FF2E88', name: '玫红', nameEn: 'Rose' },
  { id: '#FF9EC7', name: '粉色', nameEn: 'Pink' },
  { id: '#00FF88', name: '荧光绿', nameEn: 'Neon green' },
  { id: '#8CE99A', name: '浅绿', nameEn: 'Mint' },
  { id: '#00C853', name: '翠绿', nameEn: 'Green' },
  { id: '#00E5FF', name: '青色', nameEn: 'Cyan' },
  { id: '#40A9FF', name: '天蓝', nameEn: 'Sky blue' },
  { id: '#1677FF', name: '宝蓝', nameEn: 'Blue' },
  { id: '#9254DE', name: '紫色', nameEn: 'Purple' },
  { id: '#D3ADF7', name: '浅紫', nameEn: 'Lilac' },
  { id: '#FF00FF', name: '荧光粉', nameEn: 'Magenta' },
  { id: '#E6F7FF', name: '冰蓝', nameEn: 'Ice blue' },
  { id: '#D9D9D9', name: '浅灰', nameEn: 'Light grey' },
  { id: '#8C8C8C', name: '灰色', nameEn: 'Grey' },
  { id: '#262626', name: '深灰', nameEn: 'Dark grey' },
  { id: '#181923', name: '描边黑', nameEn: 'Outline black' }
];

const EMPTY_CATALOG = {};

let pending = null;

export function loadReferenceCatalog() {
  if (!pending) {
    const request = window?.api?.reference?.getCatalog;
    pending = Promise.resolve(typeof request === 'function' ? request() : {})
      .then((catalog) => (catalog && typeof catalog === 'object' ? catalog : EMPTY_CATALOG))
      .catch(() => EMPTY_CATALOG);
  }
  return pending;
}

export function useReferenceCatalog(open) {
  const [state, setState] = React.useState({ catalog: EMPTY_CATALOG, loading: false, error: false });

  React.useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setState((previous) => ({ ...previous, loading: true, error: false }));
    loadReferenceCatalog().then(
      (catalog) => { if (current) setState({ catalog, loading: false, error: false }); },
      () => { if (current) setState({ catalog: EMPTY_CATALOG, loading: false, error: true }); }
    );
    return () => { current = false; };
  }, [open]);

  return state;
}

export const getReferenceItems = (catalog, category) => {
  if (category === 'color') return REFERENCE_COLORS;
  const items = catalog?.[category];
  return Array.isArray(items) ? items : [];
};

export const filterReferenceItems = (items, query) => {
  const keyword = String(query || '').trim().toLowerCase();
  if (!keyword) return items;
  return items.filter((item) => [item?.name, item?.nameEn, item?.id, ...(item?.tags || [])]
    .some((value) => String(value || '').toLowerCase().includes(keyword)));
};

// 插入文本：分类中文名 + 名称（ID），美颜带参数，颜色带色值。
export const buildReferenceInsertText = (category, item, label) => {
  if (!item) return '';
  const name = item.name || item.id;
  if (category === 'beauty') return `${label} ${name}（smooth ${item.smooth}，brighten ${item.brighten}）`;
  return `${label} ${name}（${item.id}）`;
};

export const toReferenceItem = (category, item, label) => ({
  ...item,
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
