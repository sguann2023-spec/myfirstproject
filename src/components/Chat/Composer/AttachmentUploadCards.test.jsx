import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AttachmentUploadCards from './AttachmentUploadCards';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let host;
let root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(props = {}) {
  act(() => root.render(<AttachmentUploadCards {...props} />));
  return Array.from(host.querySelectorAll('button'));
}

function dispatchDrag(target, type, dataTransfer, relatedTarget = null) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    dataTransfer: { value: dataTransfer },
    relatedTarget: { value: relatedTarget },
  });
  act(() => target.dispatchEvent(event));
  return event;
}

describe('AttachmentUploadCards', () => {
  it.each(['添加文件', '添加文件夹'])('offers %s when clicking material without opening a picker immediately', async (label) => {
    const onSelect = vi.fn();
    const onSelectFolder = vi.fn();
    const [, material] = render({ onSelect, onSelectFolder });
    await act(async () => material.click());
    expect(onSelect).not.toHaveBeenCalled();
    expect(onSelectFolder).not.toHaveBeenCalled();
    const items = Array.from(document.querySelectorAll('[role="menuitem"]'));
    expect(items.map((item) => item.textContent)).toEqual(['添加文件', '添加文件夹']);
    await act(async () => items.find((item) => item.textContent === label).click());
    if (label === '添加文件夹') {
      expect(onSelectFolder).toHaveBeenCalledOnce();
      expect(onSelect).not.toHaveBeenCalled();
    } else {
      expect(onSelect).toHaveBeenCalledExactlyOnceWith('material');
      expect(onSelectFolder).not.toHaveBeenCalled();
    }
  });

  it('renders exactly two accessible upload buttons with matching decorative plus icons', () => {
    const buttons = render();

    expect(buttons).toHaveLength(2);
    expect(buttons.map((button) => button.textContent)).toEqual(['参考', '素材']);
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual(['上传参考', '上传素材']);
    expect(host.querySelector('.chat-panel__attachment-upload-cards')).not.toBeNull();
    expect(host.querySelector('input')).toBeNull();

    for (const button of buttons) {
      expect(button.type).toBe('button');
      expect(button.disabled).toBe(false);
      expect(button.tabIndex).toBe(0);
      const icon = button.querySelector('svg.lucide-plus');
      expect(icon).not.toBeNull();
      expect(icon.getAttribute('stroke-width')).toBe('2');
      expect(icon.getAttribute('stroke')).toBe('#9c9d9e');
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(icon.getAttribute('focusable')).toBe('false');
    }
    expect(buttons[0].querySelector('svg').innerHTML).toBe(buttons[1].querySelector('svg').innerHTML);
  });

  it('passes the selected purpose once per click, including clicks on card content', () => {
    const onSelect = vi.fn();
    const [reference, material] = render({ onSelect });

    act(() => reference.click());
    act(() => material.querySelector('span').click());

    expect(onSelect.mock.calls).toEqual([['reference'], ['material']]);
  });

  it('disables both buttons and prevents selection', () => {
    const onSelect = vi.fn();
    const buttons = render({ onSelect, disabled: true });

    for (const button of buttons) {
      expect(button.disabled).toBe(true);
      act(() => button.click());
      act(() => button.querySelector('span').click());
    }
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('responds to disabled changes without losing the purpose callbacks', () => {
    const onSelect = vi.fn();
    render({ onSelect, disabled: true });
    const buttons = render({ onSelect, disabled: false });

    for (const button of buttons) {
      expect(button.disabled).toBe(false);
      act(() => button.click());
    }
    expect(onSelect.mock.calls).toEqual([['reference'], ['material']]);
  });

  it('uses keyboard-focusable native buttons without submitting an enclosing form', () => {
    const onSelect = vi.fn();
    const onSubmit = vi.fn((event) => event.preventDefault());
    act(() => root.render(<form onSubmit={onSubmit}><AttachmentUploadCards onSelect={onSelect} /></form>));

    for (const button of host.querySelectorAll('button')) {
      button.focus();
      expect(document.activeElement).toBe(button);
      act(() => button.click());
    }
    expect(onSelect.mock.calls).toEqual([['reference'], ['material']]);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('can render and be clicked without an optional selection handler', () => {
    const buttons = render();
    expect(() => act(() => buttons.forEach((button) => button.click()))).not.toThrow();
  });

  it.each(['reference', 'material'])('drops a batch onto %s without opening the picker or bubbling to the input', (purpose) => {
    const onDropFiles = vi.fn();
    const onSelect = vi.fn();
    const parentDrop = vi.fn();
    act(() => root.render(
      <div onDrop={parentDrop}>
        <AttachmentUploadCards onDropFiles={onDropFiles} onSelect={onSelect} />
      </div>
    ));
    const buttons = Array.from(host.querySelectorAll('button'));
    const card = buttons[purpose === 'reference' ? 0 : 1];
    const files = [new File(['image'], 'image.png', { type: 'image/png' }), new File(['video'], 'video.mp4', { type: 'video/mp4' })];
    const transfer = { types: ['Files'], files, dropEffect: 'none' };

    expect(dispatchDrag(card, 'dragenter', transfer).defaultPrevented).toBe(true);
    expect(dispatchDrag(card, 'dragover', transfer).defaultPrevented).toBe(true);
    expect(transfer.dropEffect).toBe('copy');
    expect(card.classList.contains('chat-panel__attachment-upload-cards__card--drag-active')).toBe(true);
    expect(dispatchDrag(card.querySelector('span'), 'drop', transfer).defaultPrevented).toBe(true);

    expect(onDropFiles).toHaveBeenCalledExactlyOnceWith(files, purpose);
    expect(onSelect).not.toHaveBeenCalled();
    expect(parentDrop).not.toHaveBeenCalled();
    expect(card.classList.contains('chat-panel__attachment-upload-cards__card--drag-active')).toBe(false);
  });

  it('keeps highlighting over child elements and clears it when leaving the card', () => {
    const [card] = render();
    const transfer = { types: ['Files'], files: [] };
    dispatchDrag(card, 'dragenter', transfer);
    dispatchDrag(card, 'dragleave', transfer, card.querySelector('span'));
    expect(card.classList.contains('chat-panel__attachment-upload-cards__card--drag-active')).toBe(true);
    dispatchDrag(card, 'dragleave', transfer, host);
    expect(card.classList.contains('chat-panel__attachment-upload-cards__card--drag-active')).toBe(false);
  });

  it('ignores text drags and does not import files while disabled', () => {
    const onDropFiles = vi.fn();
    const [card] = render({ onDropFiles });
    const textTransfer = { types: ['text/plain'], files: [] };
    expect(dispatchDrag(card, 'dragover', textTransfer).defaultPrevented).toBe(false);
    expect(dispatchDrag(card, 'drop', textTransfer).defaultPrevented).toBe(false);
    const [disabledCard] = render({ onDropFiles, disabled: true });
    const transfer = { types: ['Files'], files: [new File(['video'], 'video.mp4')] };
    dispatchDrag(disabledCard, 'dragenter', transfer);
    dispatchDrag(disabledCard, 'drop', transfer);
    expect(disabledCard.classList.contains('chat-panel__attachment-upload-cards__card--drag-active')).toBe(false);
    expect(onDropFiles).not.toHaveBeenCalled();
  });

  it('forwards empty file drops so the input can reset its drag overlay', () => {
    const onDropFiles = vi.fn();
    const [card] = render({ onDropFiles });
    dispatchDrag(card, 'drop', { types: ['Files'], files: [] });
    expect(onDropFiles).toHaveBeenCalledExactlyOnceWith([], 'reference');
  });
});
