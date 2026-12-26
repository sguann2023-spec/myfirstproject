import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresetReference } from './PresetReference';
import { toReferenceItem } from './referenceCatalog';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => '字样 Aa' }) }));

const beauty = toReferenceItem('beauty', {
  name: '磨皮提亮', id: 'smooth-brighten', smooth: 0.6, brighten: 0.45, image: '/preview/beauty.jpg',
}, '美颜');
const animation = toReferenceItem('caption', {
  name: '逐字高亮', id: 'word-highlight', gif: '/preview/words.gif', sheet: '/preview/words.jpg',
}, '字幕动画');
const font = toReferenceItem('font', { name: '粉圆', id: 'huninn', font: '/fonts/a.ttf' }, '字体');
const node = (item) => ({ type: 'presetReference', attrs: item });

let editor, root, host;
const chip = () => host.querySelector('.chat-panel__preset-ref-chip');
const popup = () => document.querySelector('.chat-panel__preset-preview');

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  editor = new Editor({ extensions: [StarterKit, PresetReference] });
  await act(async () => root.render(<EditorContent editor={editor} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  editor.destroy();
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('inline preset references', () => {
  it('keeps parameters in plain text without showing them or serializing local asset URLs to HTML', async () => {
    await act(async () => editor.commands.insertContent([
      { type: 'text', text: '使用' }, node(beauty), { type: 'text', text: ' 和 ' }, node(animation),
    ]));
    const label = '美颜 磨皮提亮（smooth 0.6，brighten 0.45）';
    expect(editor.getText()).toBe(`使用${label} 和 字幕动画 逐字高亮（word-highlight）`);
    expect(editor.getHTML()).toContain(label);
    expect(editor.getHTML()).not.toContain('file:');
    expect(host.textContent).toBe('使用磨皮提亮 和 逐字高亮');
    expect(host.querySelectorAll('.chat-panel__preset-ref-chip')).toHaveLength(2);
    expect(chip().querySelector('img').getAttribute('src')).toBe(beauty.imageUrl);
    const saved = editor.getJSON();
    await act(async () => editor.commands.clearContent());
    await act(async () => editor.commands.setContent(saved));
    expect(host.textContent).toBe('使用磨皮提亮 和 逐字高亮');
    expect(editor.getText()).toContain(label);
  });

  it.each([beauty, animation, font])('previews and deletes $category as one unit', async (item) => {
    await act(async () => editor.commands.insertContent(node(item)));
    expect(editor.state.doc.firstChild.firstChild.isAtom).toBe(true);
    const before = editor.getJSON();
    vi.useFakeTimers();
    await act(async () => chip().dispatchEvent(new MouseEvent('mouseover', { bubbles: true })));
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(popup().textContent).toContain(item.name);
    if (item.category === 'font') {
      expect(popup().textContent).toContain('字样 Aa');
      expect(chip().textContent).toBe('Aa粉圆');
    } else {
      expect(popup().querySelector('img').getAttribute('src')).toBe(item.imageUrl || item.gifUrl);
    }
    expect(editor.getJSON()).toEqual(before);
    await act(async () => editor.commands.deleteRange({ from: 1, to: 2 }));
    expect(chip()).toBeNull();
    expect(popup()).toBeNull();
    expect(editor.getText()).toBe('');
  });
});
