import { describe, expect, it } from 'vitest';
import {
  REFERENCE_TABS,
  buildReferenceInsertText,
  filterReferenceItems,
  getReferenceItems,
  toReferenceItem
} from './referenceCatalog.js';

describe('reference catalog', () => {
  it('keeps the file tab first and exposes every preset tab', () => {
    expect(REFERENCE_TABS[0]).toBe('files');
    expect(REFERENCE_TABS).toHaveLength(13);
  });

  it('inserts the category label, name and id, with beauty parameters', () => {
    expect(buildReferenceInsertText('font', { id: 'huninn', name: 'Huninn 粉圆' }, '字体')).toBe('字体 Huninn 粉圆（huninn）');
    expect(buildReferenceInsertText('beauty', { id: 'natural', name: '自然', smooth: 0.32, brighten: 0.18 }, '美颜模版'))
      .toBe('美颜模版 自然（smooth 0.32，brighten 0.18）');
  });

  it('matches name, English name, id and tags case-insensitively', () => {
    const items = [{ id: 'a', name: '花字', nameEn: 'Flower', tags: ['节日'] }, { id: 'b', name: 'Other' }];
    expect(filterReferenceItems(items, 'FLOW')).toEqual([items[0]]);
    expect(filterReferenceItems(items, '节日')).toEqual([items[0]]);
    expect(filterReferenceItems(items, '')).toEqual(items);
  });

  it('derives local preview urls only for the fields a preset provides', () => {
    const item = toReferenceItem('caption', { id: 'basic', name: '基础', sheet: '/tmp/basic.jpg', gif: '/tmp/basic.gif' }, '字幕动画');
    expect(item.uid).toBe('reference:caption:basic');
    expect(item.sheetUrl).toBe('file:///tmp/basic.jpg');
    expect(item.gifUrl).toBe('file:///tmp/basic.gif');
    expect(item.imageUrl).toBe('');
    expect(item.fontUrl).toBe('');
    expect(toReferenceItem('color', getReferenceItems({}, 'color')[0], '颜色').insertText).toBe('颜色 纯白（#FFFFFF）');
  });
});
