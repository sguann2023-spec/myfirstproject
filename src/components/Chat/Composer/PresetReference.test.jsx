import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PresetReference } from './PresetReference';
import { toReferenceItem } from './referenceCatalog';
import { PresetText } from './presetText';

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
  editor = new Editor({
    extensions: [StarterKit, PresetReference, PresetText.configure({ t: key => key.split('.').pop() })],
  });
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
    expect(editor.getHTML()).toContain('[[preset:beauty|smooth-brighten]]');
    expect(editor.getHTML()).toContain('[[preset:caption|word-highlight]]');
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

  it('copies portable IDs and restores just the catalog matches without converting previews into attachments', async () => {
    const resolvePresets = vi.fn(async () => [font, beauty, animation]);
    vi.stubGlobal('api', { reference: { resolvePresets } });
    await act(async () => editor.commands.insertContent([node(beauty), node(font), node(animation), node(font)]));
    await act(async () => editor.commands.selectAll());
    const copied = editor.view.serializeForClipboard(editor.state.selection.content());
    const text = '[[preset:beauty|smooth-brighten]][[preset:font|huninn]][[preset:caption|word-highlight]][[preset:font|huninn]]';
    expect(copied.text).toBe(text);
    expect(copied.dom.innerHTML).not.toContain('file:');
    await act(async () => editor.commands.clearContent());
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: type => type === 'text/plain' ? text : copied.dom.innerHTML } });
    await act(async () => editor.view.dom.dispatchEvent(paste));
    expect(resolvePresets).toHaveBeenCalledWith([
      { category: 'beauty', id: 'smooth-brighten' }, { category: 'font', id: 'huninn' }, { category: 'caption', id: 'word-highlight' },
    ]);
    expect(host.querySelectorAll('.chat-panel__preset-ref-chip')).toHaveLength(4);
    expect(editor.getText()).toBe('beauty 磨皮提亮（smooth 0.6，brighten 0.45）font 粉圆（huninn）caption 逐字高亮（word-highlight）font 粉圆（huninn）');
    expect(editor.state.selection.from).toBe(5);
  });

  it('undoes a hydrated paste in one step and restores it on redo', async () => {
    vi.stubGlobal('api', { reference: { resolvePresets: async () => [font] } });
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: kind => kind === 'text/plain' ? '用 [[preset:font|huninn]]' : '' } });
    await act(async () => editor.view.dom.dispatchEvent(paste));
    expect(chip()).not.toBeNull();
    await act(async () => editor.commands.undo());
    expect(editor.getText()).toBe('');
    await act(async () => editor.commands.redo());
    expect(chip()).not.toBeNull();
    expect(editor.getText()).toBe('用 font 粉圆（huninn）');
  });

  it('does not replace a newer draft when an old lookup finishes late', async () => {
    let finish;
    const resolvePresets = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    vi.stubGlobal('api', { reference: { resolvePresets } });
    await act(async () => editor.commands.insertContent('[[preset:font|huninn]]'));
    await act(async () => editor.commands.setContent('新草稿'));
    await act(async () => finish([font]));
    expect(editor.getText()).toBe('新草稿');
    expect(chip()).toBeNull();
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
