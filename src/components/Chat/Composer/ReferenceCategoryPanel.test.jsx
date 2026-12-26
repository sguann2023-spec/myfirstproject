import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReferencePanelContent } from './ReferenceCategoryPanel';
import { REFERENCE_TABS } from './referenceCatalog';
import { getReferencePanelPosition } from './referencePanelPosition';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key) => key }) }));

const items = ['one', 'two', 'three'].map((id) => ({
  id, name: id.toUpperCase(), uid: `reference:caption:${id}`, gifUrl: `${id}.gif`, sheetUrl: `${id}.jpg`,
}));

describe('# reference picker', () => {
  let container;
  let root;
  const select = vi.fn();
  const changeIndex = vi.fn();
  const changeTab = vi.fn();
  const render = (props = {}) => act(async () => {
    root.render(
      <ReferencePanelContent
        tab="caption" query="" activeIndex={0} items={items}
        onSelect={select} onActiveIndexChange={changeIndex} onTabChange={changeTab} {...props}
      >
        <button type="button">file.txt</button>
      </ReferencePanelContent>
    );
  });

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('places all labeled icon tabs outside and after the scrolling list, without taking focus', async () => {
    await render({ tab: 'files' });
    const list = container.querySelector('.chat-panel__skill-mention-list');
    const footer = container.lastElementChild;
    expect(list.textContent).toBe('file.txt');
    expect(list.contains(footer)).toBe(false);
    const tabs = [...footer.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual(REFERENCE_TABS.map((tab) => `referencePanel.tabs.${tab}`));
    expect(tabs.every((tab) => tab.querySelector('svg'))).toBe(true);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    tabs[1].dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    tabs[1].click();
    expect(changeIndex).toHaveBeenCalledWith(0);
    expect(changeTab).toHaveBeenCalledWith('font');
    expect(select).not.toHaveBeenCalled();
  });

  it('keeps one tooltip across rapid pointer moves and removes it on selection', async () => {
    await render({ tab: 'files' });
    const tabs = container.querySelectorAll('.chat-panel__reference-footer [role="tab"]');
    const tips = () => container.querySelectorAll('[role="tooltip"]');
    for (const target of [tabs[1], tabs[2], tabs[4]]) {
      await act(async () => target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
      expect(tips()).toHaveLength(1);
      expect(tips()[0].textContent).toBe(target.getAttribute('aria-label'));
    }
    await render({ tab: 'transition' });
    expect(tips()).toHaveLength(0);
  });

  it('keeps text animation choices nested, separate from the media entrance category', async () => {
    await render({ tab: 'textIn' });
    const groups = container.querySelectorAll('.chat-panel__reference-subtabs');
    expect(groups).toHaveLength(2);
    expect(groups[0].children).toHaveLength(4);
    expect(groups[1].children).toHaveLength(5);
    expect(groups[1].children[0].getAttribute('aria-selected')).toBe('true');
    groups[1].children[3].click();
    expect(changeTab).toHaveBeenCalledWith('remocn');
    expect(container.querySelector('.chat-panel__reference-footer [aria-selected="true"]').getAttribute('aria-label')).toBe('referencePanel.tabs.text');
    await render({ tab: 'mediaIn' });
    expect(container.querySelectorAll('.chat-panel__reference-subtabs')).toHaveLength(1);
    expect(container.querySelectorAll('.chat-panel__reference-subtabs [role="tab"]')).toHaveLength(4);
    expect(container.querySelector('[aria-label="referencePanel.tabs.mediaIn"]').getAttribute('aria-selected')).toBe('true');
    await render({ tab: 'motion' });
    expect(container.querySelectorAll('.chat-panel__reference-subtabs [role="tab"]')).toHaveLength(6);
    await render({ tab: 'characterEffect' });
    expect(container.querySelectorAll('.chat-panel__reference-subtabs [role="tab"]')).toHaveLength(2);
    expect(container.querySelector('.chat-panel__reference-footer [aria-selected="true"]').getAttribute('aria-label')).toBe('referencePanel.tabs.effects');
  });

  it('keeps the list full width and previews only the hovered preset outside the scroll container', async () => {
    vi.useFakeTimers();
    try {
      await render();
      const rows = container.querySelectorAll('.chat-panel__reference-preset-item');
      const preview = () => document.querySelector('.chat-panel__preset-preview');
      expect(preview()).toBeNull();
      expect(container.querySelector('.chat-panel__reference-preview')).toBeNull();
      expect(rows[1].hasAttribute('title')).toBe(false);
      await act(async () => rows[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
      rows[1].dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      expect(changeIndex).toHaveBeenCalledWith(1);
      await render({ activeIndex: 1 });
      await act(async () => vi.advanceTimersByTimeAsync(250));
      expect(container.querySelectorAll('button.active')).toHaveLength(1);
      expect(rows[1].classList.contains('active')).toBe(true);
      expect(rows[0].querySelector('img').getAttribute('src')).toBe('one.jpg');
      expect(container.contains(preview())).toBe(false);
      expect(preview().querySelector('img').getAttribute('src')).toBe('two.gif');
      await act(async () => preview().querySelector('img').dispatchEvent(new Event('error')));
      expect(preview().querySelector('img').getAttribute('src')).toBe('two.jpg');
      await act(async () => rows[1].dispatchEvent(new MouseEvent('mouseout', { bubbles: true })));
      expect(preview()).toBeNull();
      await render({ activeIndex: 2 });
      expect(rows[2].querySelector('img').getAttribute('src')).toBe('three.gif');
      rows[2].click();
      expect(select).toHaveBeenCalledWith(items[2]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('scrolls only the list for keyboard movement and resets it on a query or category change', async () => {
    await render();
    const list = container.querySelector('.chat-panel__skill-mention-list');
    list.getBoundingClientRect = () => ({ top: 50, bottom: 150 });
    const rows = list.querySelectorAll('button');
    rows[1].getBoundingClientRect = () => ({ top: 124, bottom: 170 });
    await render({ activeIndex: 1 });
    expect(list.scrollTop).toBe(20);
    expect(container.scrollTop).toBe(0);
    await render({ query: 'one', items: [items[0]] });
    expect(list.scrollTop).toBe(0);
    list.scrollTop = 70;
    await render({ tab: 'beauty', items: [] });
    expect(list.scrollTop).toBe(0);
    expect(list.textContent).toBe('referencePanel.emptyCategory');
    expect(container.querySelector('[aria-selected="true"]').getAttribute('aria-label')).toBe('referencePanel.tabs.beauty');
    expect(container.querySelector('.chat-panel__reference-preview')).toBeNull();
  });
});

describe('reference picker position', () => {
  it('fits above the caret without crossing the chat header or the right edge', () => {
    const rect = getReferencePanelPosition({ left: 600, top: 476, bottom: 496 }, { left: 80, right: 620, top: 100, bottom: 630 });
    expect(rect.left + rect.width).toBe(620);
    expect(rect.top + rect.height).toBe(470);
    expect(rect.top).toBeGreaterThanOrEqual(100);
  });

  it('opens below a high caret and constrains the list to the available area', () => {
    const rect = getReferencePanelPosition({ left: 22, top: 90, bottom: 110 }, { left: 30, right: 310, top: 52, bottom: 342 });
    expect(rect).toEqual({ left: 30, top: 116, width: 280, height: 226 });
  });

  it('keeps the footer on screen even if a tall textarea occupies most of the window', () => {
    const rect = getReferencePanelPosition({ left: 48, top: 42, bottom: 330 }, { left: 8, right: 350, top: 8, bottom: 365 });
    expect(rect.top).toBeGreaterThanOrEqual(8);
    expect(rect.top + rect.height).toBeLessThanOrEqual(365);
    expect(rect.height).toBeGreaterThan(100);
  });
});
