import { describe, expect, it } from 'vitest';
import {
  REFERENCE_GROUPS, REFERENCE_TABS, buildReferenceInsertText, getDefaultTab, getReferenceFilter, getRootTab, toReferenceItem
} from './referenceCatalog.js';
import { filterReferenceItems } from '../../../packages/shared/referenceCatalog';

describe('reference catalog', () => {
  it('keeps the six root tabs and resolves their default categories', () => {
    expect(REFERENCE_TABS).toEqual(['files', 'text', 'mediaAnimation', 'transition', 'effects', 'beauty']);
    expect(REFERENCE_TABS.map(getDefaultTab)).toEqual(['files', 'font', 'mediaIn', 'all', 'effect', 'beauty']);
    expect(REFERENCE_GROUPS.text).toEqual(['font', 'flower', 'textAnimation', 'textTemplate']);
    expect(REFERENCE_GROUPS.textAnimation).toEqual(['textIn', 'textOut', 'textLoop', 'remocn', 'caption']);
    for (const tab of [...REFERENCE_GROUPS.text, ...REFERENCE_GROUPS.textAnimation]) expect(getRootTab(tab)).toBe('text');
    for (const tab of REFERENCE_GROUPS.effects) expect(getRootTab(tab)).toBe('effects');
  });

  it('keeps UI categories separate from source IDs and filters', () => {
    expect(getReferenceFilter('textOut')).toEqual({ category: 'textAnimation', animation: 'out' });
    expect(getReferenceFilter('mediaOut')).toEqual({ category: 'mediaAnimation', animation: 'out' });
    expect(getReferenceFilter('mediaLoop')).toEqual({ category: 'mediaAnimation', animation: 'loop' });
    expect(getReferenceFilter('mediaCombo')).toEqual({ category: 'mediaAnimation', animation: 'combo' });
    expect(getReferenceFilter('all')).toEqual({ category: 'transition' });
    expect(getReferenceFilter('mask')).toEqual({ category: 'transition', transitionGroup: 'mask' });
    for (const category of ['remocn', 'caption', 'characterEffect', 'effect']) expect(getReferenceFilter(category)).toEqual({ category });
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
    const media = toReferenceItem('mediaAnimation', { id: 'combo:分身', gif: '/tmp/combo%3A%E5%88%86%E8%BA%AB.gif' }, '循环动画');
    expect(decodeURI(media.gifUrl)).toBe('file:///tmp/combo%3A%E5%88%86%E8%BA%AB.gif');
  });
});
