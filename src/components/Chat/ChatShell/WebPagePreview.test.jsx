import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TextSelection } from '@tiptap/pm/state';
import { EditorView } from '@tiptap/pm/view';
import { memoryText, plainParagraphs } from '../Composer/presetText';
import WebPagePreview from './WebPagePreview';
import NewPreviewTab from './NewPreviewTab';
import InlinePreviewPane from './InlinePreviewPane';
import writePenIcon from './write-pen.svg';
import { IpcChannel } from '@shared/IpcChannel';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import zhCN from '../../../renderer/src/i18n/locales/zh-cn.json';

i18next.use(initReactI18next).init({ lng: 'zh-CN', resources: { 'zh-CN': { translation: zhCN } }, interpolation: { escapeValue: false } });

vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ info: vi.fn(), warn: vi.fn() }) } }));
vi.mock('@renderer/utils/download', () => ({ download: vi.fn() }));
const presetStore = vi.hoisted(() => ({ get: vi.fn(() => ''), onDidChange: vi.fn(() => () => {}) }));
vi.mock('../../../shared/electronStore', () => ({ electronStore: presetStore }));
vi.mock('./ImageContextMenu', () => ({ default: () => null }));
vi.mock('./WorkspacePreview', () => ({ default: ({ controller }) => <div data-testid="workspace-pane">{controller?.currentWorkspacePath}</div> }));
vi.mock('./SessionTokenStats', () => ({ default: ({ messages = [] }) => <div data-testid="stats-pane">{messages.length} messages</div> }));
vi.mock('./TextFilePreview', () => ({ default: () => <div data-testid="file-pane" /> }));
vi.mock('./ArtifactPreview', () => ({ default: ({ drafts = [] }) => <div data-testid="artifact-pane">{drafts.length} drafts</div> }));

const initialPreview = { key: 'quick-skill:tuangou-one-image-draft', url: 'https://www.douyin.com/video/123', title: 'Original video' };
let container;
let root;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('requestAnimationFrame', (callback) => { callback(); return 0; });
  Element.prototype.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

const renderPreview = async (preview, strict = false) => {
  const element = <WebPagePreview preview={preview} />;
  await act(async () => root.render(strict ? <React.StrictMode>{element}</React.StrictMode> : element));
};
const tabs = () => container.querySelectorAll('.chat-web-preview__tab');
const address = () => container.querySelector('.chat-web-preview__address').value;

const openEntry = async (key) => act(async () => container.querySelector(`[data-preview-entry="${key}"] button`).click());
const addTab = async () => act(async () => container.querySelector('.chat-web-preview__tab-add').click());

describe('launcher item interactions', () => {
  it.each(['workspace', 'browser', 'artifacts', 'stats'])('uses the same action for the %s row and its open button without double firing', async (key) => {
    const onOpen = vi.fn();
    await act(async () => root.render(<NewPreviewTab onOpenWorkspace={onOpen} onOpenBrowser={onOpen} onOpenArtifacts={onOpen} onOpenStats={onOpen} />));
    const entry = container.querySelector(`[data-preview-entry="${key}"]`);
    expect(entry.classList.contains('artifact-preview__item')).toBe(true);
    expect(entry.querySelector('button').classList.contains('artifact-preview__export')).toBe(true);
    await act(async () => entry.click());
    expect(onOpen).toHaveBeenCalledTimes(1);
    onOpen.mockClear();
    await act(async () => entry.querySelector('button').click());
    expect(onOpen).toHaveBeenCalledTimes(1);
    onOpen.mockClear();
    await act(async () => entry.querySelector('h2').click());
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it.each(['Enter', ' '])('supports keyboard activation with %s', async (key) => {
    const onOpen = vi.fn();
    await act(async () => root.render(<NewPreviewTab onOpenBrowser={onOpen} />));
    const entry = container.querySelector('[data-preview-entry="browser"]');
    await act(async () => entry.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    expect(onOpen).toHaveBeenCalledTimes(1);
    onOpen.mockClear();
    await act(async () => entry.querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('does not activate unavailable or busy rows', async () => {
    const onOpen = vi.fn();
    await act(async () => root.render(<NewPreviewTab onOpenWorkspace={onOpen} workspaceBusy />));
    for (const key of ['workspace', 'browser', 'artifacts', 'stats']) {
      const entry = container.querySelector(`[data-preview-entry="${key}"]`);
      expect(entry.getAttribute('aria-disabled')).toBe('true');
      expect(entry.tabIndex).toBe(-1);
      await act(async () => entry.click());
      await act(async () => entry.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    }
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe('workspace editing memory on the launcher', () => {
  const memoryCard = () => container.querySelector('.chat-editing-memory');
  const dialog = () => document.querySelector('.chat-editing-memory-dialog');
  const scope = { agentId: 'agent-a', sessionId: 'runtime-a', workspacePath: '/workspace-a' };
  const render = (editingMemoryScope = null, props = {}) => act(async () => root.render(
    <WebPagePreview preview={{ previewType: 'new-tab' }} sessionId="chat-a" editingMemoryScope={editingMemoryScope}
      renderSkillMembers={() => <h1>我的技能</h1>} {...props} />
  ));
  const timestamp = new Date(2026, 11, 22, 8, 4).toISOString();
  const snapshot = (text = '') => ({ ok: true, snapshot: { updatedAt: text ? timestamp : null, text } });
  const deferred = () => {
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    return { promise, resolve };
  };
  const input = () => dialog().querySelector('[role="textbox"]');
  const readValue = () => memoryText(input().editor.state.doc);
  const setValue = (element, value) => {
    element.editor.chain().setContent({ type: 'doc', content: plainParagraphs(value) }).command(({ tr }) => { tr.setSelection(TextSelection.atEnd(tr.doc)); return true; }).run();
  };
  const saveButton = () => [...dialog().querySelectorAll('.chat-editing-memory-dialog__actions button')].at(-1);
  let getEditingMemory;
  let onEditingMemoryChanged;
  let saveEditingMemory;
  let listeners;
  const invalidate = () => act(async () => { for (const listener of listeners) listener(); });

  beforeEach(() => {
    vi.spyOn(EditorView.prototype, 'coordsAtPos').mockReturnValue({ left: 120, right: 120, top: 84, bottom: 104 });
    listeners = new Set();
    getEditingMemory = vi.fn().mockResolvedValue(snapshot());
    onEditingMemoryChanged = vi.fn((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    });
    saveEditingMemory = vi.fn().mockResolvedValue({ ok: true, changed: true });
    vi.stubGlobal('electronAPI', { cherryChatStream: { getEditingMemory, onEditingMemoryChanged, saveEditingMemory } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the always-clickable feather-pen card after statistics and before skills, without fetching an unbound or hidden scope', async () => {
    await render();
    const stats = container.querySelector('[data-preview-entry="stats"]');
    const skills = container.querySelector('.chat-preview-start__skills');
    expect(stats.compareDocumentPosition(memoryCard()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(memoryCard().compareDocumentPosition(skills) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(memoryCard().querySelector('h2').textContent).toBe('记忆与进化');
    expect(memoryCard().querySelector('img').getAttribute('src')).toBe(writePenIcon);
    expect(memoryCard().getAttribute('role')).toBe('button');
    expect(memoryCard().getAttribute('aria-haspopup')).toBe('dialog');
    expect(memoryCard().querySelector('button')).toBeNull();
    expect(memoryCard().textContent).toContain('绑定工作空间后');
    expect(dialog()).toBeNull();
    await render(scope, { visible: false });
    expect(memoryCard()).toBeNull();
    expect(getEditingMemory).not.toHaveBeenCalled();
    expect(onEditingMemoryChanged).not.toHaveBeenCalled();
  });

  it('shows the loading state while a bound workspace still waits for its runtime session', async () => {
    await render(null, { editingMemoryPending: true });
    expect(memoryCard().textContent).toContain('正在加载记忆');
    expect(getEditingMemory).not.toHaveBeenCalled();
    await render(null, { editingMemoryPending: false });
    expect(memoryCard().textContent).toContain('绑定工作空间后');
  });

  it('shows the empty card before the first save and after the memory is cleared', async () => {
    const initial = deferred();
    getEditingMemory.mockReturnValueOnce(initial.promise);
    await render(scope);
    expect(memoryCard().textContent).toContain('正在加载记忆');
    await act(async () => { initial.resolve(snapshot()); });
    const card = memoryCard();
    expect(card.textContent).toContain('暂无记忆');
    expect(card.querySelector('time')).toBeNull();
    expect(card.querySelector('button')).toBeNull();
    getEditingMemory.mockResolvedValueOnce({ ok: true, snapshot: null });
    await invalidate();
    expect(memoryCard().textContent).toContain('绑定工作空间后');
    getEditingMemory.mockRejectedValueOnce(new Error('/private/store'));
    await invalidate();
    expect(memoryCard().textContent).toContain('暂时无法读取记忆');
    expect(memoryCard().textContent).not.toContain('/private/store');
    getEditingMemory.mockResolvedValueOnce(snapshot('第一条记忆'));
    await invalidate();
    expect(memoryCard()).toBe(card);
    expect(card.textContent).toContain('第一条记忆');
    const empty = snapshot();
    empty.snapshot.updatedAt = timestamp;
    getEditingMemory.mockResolvedValueOnce(empty);
    await invalidate();
    expect(memoryCard()).toBe(card);
    expect(card.textContent).toContain('暂无记忆');
    expect(card.querySelector('time')?.textContent.trim()).toBe('更新于 2026-12-22 08:04');
  });

  it('shows a timestamp and summary, then edits the memory through the dialog opened by clicking the card', async () => {
    const text = `${'保持节奏。'.repeat(26)}最后一句`;
    getEditingMemory.mockResolvedValueOnce(snapshot(text));
    await render(scope);
    expect(getEditingMemory).toHaveBeenCalledExactlyOnceWith('agent-a', 'runtime-a');
    const card = memoryCard();
    const time = card.querySelector('time');
    const summary = card.querySelector('.chat-editing-memory__summary');
    expect(time.dateTime).toBe(timestamp);
    expect(time.textContent.trim()).toBe('更新于 2026-12-22 08:04');
    expect(time.nextElementSibling).toBe(summary);
    expect(summary.textContent).toBe(text);
    expect(card.querySelector('button')).toBeNull();

    expect(dialog()).toBeNull();
    await act(async () => card.click());
    const field = input();
    expect(readValue()).toBe(text);
    expect(saveButton().disabled).toBe(false);
    await act(async () => setValue(field, '  改写后的记忆  '));
    await act(async () => saveButton().click());
    expect(saveEditingMemory).toHaveBeenCalledExactlyOnceWith('agent-a', 'runtime-a', '改写后的记忆');
    expect(dialog()).toBeNull();

    getEditingMemory.mockResolvedValueOnce(snapshot('改写后的记忆'));
    await invalidate();
    expect(card.querySelector('.chat-editing-memory__summary').textContent).toBe('改写后的记忆');
  });

  it('previews legacy AI prose in the card and editor, copies markers, and saves the original wording', async () => {
    const text = '字幕预设测试默认：采用 word-highlight 逐字高亮；字体 Huninn 粉圆（font_id=huninn），白字 #FFFFFF、重点金黄 #F5C451、深色描边 #111827 2px，竖屏 720×1280、30fps、字幕靠下。';
    const resolvePresets = vi.fn(async () => [
      { category: 'font', id: 'huninn', name: 'Huninn 粉圆', font: '/fonts/huninn.ttf' },
      { category: 'caption', id: 'word-highlight', name: '逐字高亮', gif: '/preview/highlight.gif' },
    ]);
    vi.stubGlobal('api', { reference: { resolvePresets } });
    getEditingMemory.mockResolvedValueOnce(snapshot(text));
    await render(scope);
    expect(memoryCard().querySelectorAll('.chat-panel__preset-ref-chip')).toHaveLength(2);
    expect(memoryCard().querySelectorAll('.chat-panel__preset-color')).toHaveLength(3);
    await act(async () => memoryCard().click());
    expect(input().querySelectorAll('.chat-panel__preset-ref-chip')).toHaveLength(2);
    expect(input().querySelectorAll('.chat-panel__preset-color')).toHaveLength(3);
    expect(readValue()).toBe(text);
    expect(dialog().querySelector('.chat-editing-memory-dialog__count').textContent).toBe(`${text.length} / 2000`);
    const editor = input().editor;
    await act(async () => editor.commands.selectAll());
    const copy = editor.view.serializeForClipboard(editor.state.selection.content());
    expect(copy.text).toBe(text.replace('word-highlight 逐字高亮', '[[preset:caption|word-highlight]]').replace('字体 Huninn 粉圆（font_id=huninn）', '[[preset:font|huninn]]'));
    expect(copy.dom.innerHTML).not.toContain('file:');
    await act(async () => saveButton().click());
    expect(saveEditingMemory).toHaveBeenCalledWith('agent-a', 'runtime-a', text);
  });

  it('restores pasted markers across lines and refreshed AI snapshots without loading unknown IDs as images', async () => {
    const hit = { category: 'font', id: 'huninn', name: 'Huninn 粉圆', font: '/fonts/huninn.ttf' };
    const resolvePresets = vi.fn(async refs => refs.some(item => item.id === hit.id) ? [hit] : []);
    vi.stubGlobal('api', { reference: { resolvePresets } });
    await render(scope);
    await act(async () => memoryCard().click());
    const text = '第一行 [[preset:font|huninn]]\n\n旧版 [[preset:caption|unknown]]，保留 #F5C451';
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { getData: kind => kind === 'text/plain' ? text : '' } });
    await act(async () => input().dispatchEvent(paste));
    expect(paste.defaultPrevented).toBe(true);
    expect(input().querySelectorAll('.chat-panel__preset-ref-chip')).toHaveLength(1);
    expect(input().textContent).toContain('[[preset:caption|unknown]]');
    expect(readValue()).toBe(text);
    await act(async () => saveButton().click());
    expect(saveEditingMemory).toHaveBeenCalledWith('agent-a', 'runtime-a', text);
    getEditingMemory.mockResolvedValueOnce(snapshot(text));
    await invalidate();
    await act(async () => memoryCard().click());
    expect(input().querySelectorAll('.chat-panel__preset-ref-chip')).toHaveLength(1);
    expect(readValue()).toBe(text);
    const changed = '新记忆 [[preset:font|huninn]] 40px';
    getEditingMemory.mockResolvedValueOnce(snapshot(changed));
    await invalidate();
    expect(readValue()).toBe(changed);
    expect(memoryCard().textContent).toContain('40px');
    expect(input().querySelector('.chat-panel__preset-ref-chip')).not.toBeNull();
    expect(saveEditingMemory).toHaveBeenCalledOnce();
  });

  it('counts complete markers against the 2000 character limit and never cuts one in half', async () => {
    const text = 'a'.repeat(1995);
    getEditingMemory.mockResolvedValueOnce(snapshot(text));
    await render(scope);
    await act(async () => memoryCard().click());
    await act(async () => input().editor.commands.insertContent('[[preset:font|huninn]]'));
    expect(readValue()).toBe(text);
    expect(dialog().querySelector('.chat-editing-memory-dialog__count').textContent).toBe('1995 / 2000');
  });

  it('opens an editable dialog without content and keeps the draft when saving fails', async () => {
    await render(scope);
    const card = memoryCard();
    expect(card.textContent).toContain('暂无记忆');
    await act(async () => card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(input().getAttribute('aria-placeholder')).toContain('暂无记忆');
    expect(saveButton().disabled).toBe(true);
    await act(async () => setValue(input(), '新的剪辑习惯'));

    saveEditingMemory.mockResolvedValueOnce({ ok: false, error: 'invalid' });
    await act(async () => saveButton().click());
    expect(saveEditingMemory).toHaveBeenCalledExactlyOnceWith('agent-a', 'runtime-a', '新的剪辑习惯');
    expect(dialog().querySelector('.chat-editing-memory-dialog__error').textContent).toBe('内容不符合要求：不能为空或过长，也不能包含链接。');
    expect(readValue()).toBe('新的剪辑习惯');

    saveEditingMemory.mockResolvedValueOnce({ ok: true, changed: true });
    await act(async () => saveButton().click());
    expect(saveEditingMemory).toHaveBeenCalledTimes(2);
    expect(dialog()).toBeNull();
  });

  it('anchors the # panel after the trigger glyph, follows wrapping and hides it when scrolled away', async () => {
    window.api = { file: { listDirectory: vi.fn(async () => []) } };
    try {
      await render(scope);
      await act(async () => memoryCard().click());
      const field = input();
      field.getBoundingClientRect = () => ({ left: 100, top: 80, bottom: 368, height: 288 });
      const coords = vi.mocked(EditorView.prototype.coordsAtPos).mockImplementation(pos => {
        const left = pos === 2 ? 120 : 162;
        const top = (pos === 2 ? 84 : 104) - field.scrollTop;
        return { left, right: left, top, bottom: top + 20 };
      });
      const panel = () => dialog().querySelector('.chat-editing-memory-dialog__reference-panel');
      await act(async () => setValue(field, '#'));
      expect(coords).toHaveBeenCalledWith(2, -1);
      expect(panel().style.left).toBe('120px');
      expect(panel().style.top).toBe('110px');
      await act(async () => setValue(field, '第一行\n第二行#'));
      expect(panel().style.left).toBe('162px');
      expect(panel().style.top).toBe('130px');
      await act(async () => setValue(field, '第一行\n第二行#music'));
      expect(panel().style.left).toBe('162px');
      const scrollTo = (scrollTop) => act(async () => {
        field.scrollTop = scrollTop;
        field.dispatchEvent(new Event('scroll'));
      });
      await scrollTo(20);
      expect(panel().style.top).toBe('110px');
      await scrollTo(60);
      expect(panel()).toBeNull();
      await scrollTo(0);
      expect(panel().style.top).toBe('130px');
    } finally {
      delete window.api;
    }
  });

  it('opens the # reference panel and inserts the selected full path', async () => {
    const listDirectory = vi.fn(async (_root, options) => (
      options?.referenceSearch ? ['music.wav'] : [{ name: 'music.wav', path: 'music.wav', type: 'file' }]
    ));
    window.api = { file: { listDirectory } };
    try {
      await render(scope);
      await act(async () => memoryCard().click());
      const field = input();
      await act(async () => setValue(field, '@skill'));
      expect(document.querySelector('.chat-editing-memory-dialog__reference-panel')).toBeNull();

      await act(async () => setValue(field, '#music'));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      const panel = document.querySelector('.chat-editing-memory-dialog__reference-panel');
      expect(panel).not.toBeNull();
      expect(panel.textContent).toContain('工作空间');
      expect(panel.textContent).toContain('music.wav');

      await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })));
      await act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
      expect(readValue()).toBe('/workspace-a/music.wav ');
      expect(document.querySelector('.chat-editing-memory-dialog__reference-panel')).toBeNull();

      await act(async () => saveButton().click());
      expect(saveEditingMemory).toHaveBeenCalledWith('agent-a', 'runtime-a', '/workspace-a/music.wav');
    } finally {
      delete window.api;
    }
  });

  it('switches the # panel to a preset tab and inserts the preset text', async () => {
    const getCatalog = vi.fn(async () => ({ items: [{ id: 'huninn', name: 'Huninn 粉圆' }], total: 1 }));
    window.api = { file: { listDirectory: vi.fn(async () => []) }, reference: { getCatalog } };
    try {
      await render(scope);
      await act(async () => memoryCard().click());
      const field = input();
      await act(async () => setValue(field, '#'));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      const panel = document.querySelector('.chat-editing-memory-dialog__reference-panel');
      expect(panel).not.toBeNull();
      expect(panel.textContent).toContain('本地文件');

      const textTab = panel.querySelector('[role="tab"][aria-label="文字"]');
      await act(async () => textTab.click());
      const fontTab = panel.querySelector('[role="tab"][aria-label="字体"]');
      expect(fontTab.getAttribute('aria-selected')).toBe('true');
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
      expect(getCatalog).toHaveBeenCalled();
      expect(panel.textContent).not.toContain('本地文件');
      expect(panel.textContent).toContain('Huninn 粉圆');

      const row = panel.querySelector('.chat-panel__reference-preset-item');
      await act(async () => row.click());
      expect(readValue()).toBe('[[preset:font|huninn]] ');
      expect(field.querySelector('.chat-panel__file-ref-label').textContent).toBe('Huninn 粉圆');
      expect(document.querySelector('.chat-editing-memory-dialog__reference-panel')).toBeNull();

      await act(async () => saveButton().click());
      expect(saveEditingMemory).toHaveBeenCalledWith('agent-a', 'runtime-a', '[[preset:font|huninn]]');
    } finally {
      delete window.api;
    }
  });

  it('ignores stale # pages when the query or text category changes', async () => {
    const latePage = deferred();
    const lateSearch = deferred();
    const getCatalog = vi.fn(({ category, query, offset }) => {
      if (offset) return latePage.promise;
      if (category === 'font' && query) return lateSearch.promise;
      return Promise.resolve(category === 'font'
        ? { total: 51, items: Array.from({ length: 50 }, (_, i) => ({ id: `font-${i}`, name: `字体样例 ${i}` })) }
        : { total: 1, items: [{ id: category, name: '花字样例' }] });
    });
    window.api = { file: { listDirectory: vi.fn(async () => []) }, reference: { getCatalog } };
    try {
      await render(scope);
      await act(async () => memoryCard().click());
      const field = input();
      await act(async () => setValue(field, '#'));
      const panel = dialog().querySelector('.chat-editing-memory-dialog__reference-panel');
      const click = async (label) => act(async () => panel.querySelector(`button[aria-label="${label}"]`).click());
      await click('文字');
      await act(async () => panel.querySelector('.chat-panel__reference-load-more').click());
      expect(getCatalog).toHaveBeenLastCalledWith({ category: 'font', query: '', offset: 50 });
      await act(async () => setValue(field, '#样例'));
      expect(getCatalog).toHaveBeenLastCalledWith({ category: 'font', query: '样例', offset: 0 });
      await click('花字');
      await act(async () => lateSearch.resolve({ items: [{ id: 'old', name: '旧结果' }], total: 1 }));
      await act(async () => latePage.resolve({ items: [{ id: 'late', name: '旧页面' }], total: 51 }));
      expect(panel.querySelector('.chat-panel__reference-preset-item.active').textContent).toContain('花字样例');
      expect(panel.textContent).not.toContain('旧');
      expect(panel.querySelector('[aria-label="下一页"]')).toBeNull();
    } finally {
      delete window.api;
    }
  });

  it('appends # MG animations in batches, keeps selection and scroll on retry, and inserts from the appended list', async () => {
    let fail = true;
    const getCatalog = vi.fn(async ({ category, offset }) => {
      const total = category === 'remocn' ? 98 : 0;
      if (offset === 50 && fail) { fail = false; throw new Error('read failed'); }
      return { total, items: Array.from({ length: Math.min(50, total - offset) }, (_, i) => ({ id: `mg-${offset + i}`, name: `MG ${offset + i}` })) };
    });
    window.api = { file: { listDirectory: vi.fn(async () => []) }, reference: { getCatalog } };
    try {
      await render(scope);
      await act(async () => memoryCard().click());
      const field = input();
      await act(async () => setValue(field, '#'));
      const panel = dialog().querySelector('.chat-editing-memory-dialog__reference-panel');
      const click = async (label) => act(async () => panel.querySelector(`button[aria-label="${label}"]`).click());
      const press = async (key) => act(async () => field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
      const rows = () => panel.querySelectorAll('.chat-panel__reference-preset-item');
      await click('文字');
      await click('文字动画');
      expect(getCatalog).toHaveBeenLastCalledWith({ category: 'textAnimation', animation: 'in', query: '', offset: 0 });
      await click('MG动画');
      expect(rows()).toHaveLength(50);
      const list = panel.querySelector('.chat-panel__skill-mention-list');
      const more = () => list.querySelector('.chat-panel__reference-load-more');
      expect(panel.querySelector('[aria-label="下一页"]')).toBeNull();
      expect(more()).toBe(list.lastElementChild);
      await press('ArrowDown');
      list.scrollTop = 1500;
      const first = rows()[0];
      await act(async () => more().click());
      expect(more().textContent).toBe('重试');
      expect(rows()).toHaveLength(50);
      await act(async () => { more().click(); more().click(); });
      expect(getCatalog.mock.calls.filter(([req]) => req.offset === 50)).toHaveLength(2);
      expect(rows()).toHaveLength(98);
      expect(rows()[0]).toBe(first);
      expect(rows()[1].classList.contains('active')).toBe(true);
      expect(rows()[50].textContent).toContain('MG 50');
      expect(more()).toBeNull();
      expect(list.scrollTop).toBe(1500);
      await press('ArrowUp');
      await press('ArrowUp');
      await press('Enter');
      expect(readValue()).toBe('[[preset:remocn|mg-97]] ');
    } finally {
      delete window.api;
    }
  });

  it('leaves arrows and paging keys to the editor when # is open', async () => {
    window.api = { file: { listDirectory: vi.fn(async () => []) } };
    try {
      await render(scope);
      await act(async () => memoryCard().click());
      const field = input();
      await act(async () => setValue(field, '#test'));
      for (const key of ['ArrowLeft', 'ArrowRight', 'PageDown', 'PageUp']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        await act(async () => field.dispatchEvent(event));
        expect(event.defaultPrevented).toBe(false);
      }
      expect(dialog().querySelector('.chat-panel__reference-footer [aria-selected="true"]').getAttribute('aria-label')).toBe('文件');
      expect(readValue()).toBe('#test');
    } finally {
      delete window.api;
    }
  });

  it('explains unavailable states in the dialog without offering edits', async () => {
    await render();
    await act(async () => memoryCard().click());
    expect(dialog().textContent).toContain('绑定工作空间后');
    expect(input()).toBeNull();
    expect(saveEditingMemory).not.toHaveBeenCalled();
  });

  it('drops late results and subscriptions when the workspace or session changes', async () => {
    const oldWorkspace = deferred();
    const oldSession = deferred();
    getEditingMemory.mockReturnValueOnce(oldWorkspace.promise).mockReturnValueOnce(oldSession.promise)
      .mockResolvedValueOnce(snapshot('Current memory'));
    await render(scope);
    const firstListener = [...listeners][0];
    const renamed = { ...scope, workspacePath: '/workspace-renamed' };
    await render(renamed);
    expect(listeners.has(firstListener)).toBe(false);
    await render({ ...renamed, sessionId: 'runtime-b' }, { sessionId: 'chat-b' });
    expect(memoryCard().textContent).toContain('Current memory');
    await act(async () => {
      oldWorkspace.resolve(snapshot('Old workspace'));
      oldSession.resolve(snapshot('Old session'));
    });
    expect(memoryCard().textContent).toContain('Current memory');
    expect(memoryCard().textContent).not.toMatch(/Old workspace|Old session/);
    await render();
    await invalidate();
    expect(listeners.size).toBe(0);
    expect(getEditingMemory.mock.calls).toEqual([['agent-a', 'runtime-a'], ['agent-a', 'runtime-a'], ['agent-a', 'runtime-b']]);
    expect(memoryCard().textContent).toContain('绑定工作空间后');
    expect(memoryCard().textContent).not.toContain('Current memory');
  });

  it('discards a pending read when the pane hides and reloads on reopen even without a notification bridge', async () => {
    const hidden = deferred();
    window.electronAPI.cherryChatStream.onEditingMemoryChanged = undefined;
    getEditingMemory.mockReturnValueOnce(hidden.promise).mockResolvedValueOnce(snapshot('Memory after reopen'));
    await render(scope);
    expect(memoryCard().textContent).toContain('正在加载记忆');
    await render(scope, { visible: false });
    expect(memoryCard()).toBeNull();
    await render(scope);
    expect(memoryCard().textContent).toContain('Memory after reopen');
    await act(async () => { hidden.resolve(snapshot('Late hidden memory')); });
    expect(memoryCard().textContent).toContain('Memory after reopen');
    expect(memoryCard().textContent).not.toContain('Late hidden memory');
    expect(getEditingMemory.mock.calls).toEqual([['agent-a', 'runtime-a'], ['agent-a', 'runtime-a']]);
  });

  it('queues one fresh read and ignores an in-flight snapshot invalidated by a write', async () => {
    const stale = deferred();
    const fresh = deferred();
    getEditingMemory.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
    await render(scope);
    await invalidate();
    await invalidate();
    expect(getEditingMemory).toHaveBeenCalledTimes(1);
    await act(async () => { stale.resolve(snapshot('Stale text')); });
    expect(getEditingMemory).toHaveBeenCalledTimes(2);
    expect(memoryCard().textContent).toContain('正在加载记忆');
    expect(memoryCard().textContent).not.toContain('Stale text');
    await act(async () => { fresh.resolve(snapshot('Fresh text')); });
    expect(memoryCard().textContent).toContain('Fresh text');
  });
});

describe('new preview tab', () => {
  it('opens the four-entry launcher instead of browser controls', async () => {
    await renderPreview(initialPreview);
    await addTab();
    expect(tabs()).toHaveLength(2);
    expect(container.querySelector('.chat-web-preview__header')).toBeNull();
    expect(container.querySelectorAll('.chat-preview-start__entry')).toHaveLength(4);
    expect(container.querySelector('.chat-preview-start').getAttribute('aria-label')).toBe('新标签页');
    expect(container.querySelector('.chat-preview-start').hasAttribute('aria-labelledby')).toBe(false);
    expect(container.querySelector('.chat-preview-start').textContent).not.toContain('新标签页');
    expect(tabs()[1].querySelector('.chat-web-preview__tab-title').textContent).toBe('新标签页');
    expect(tabs()[1].querySelector('.lucide-globe')).toBeNull();
    const launcher = tabs()[1];
    await openEntry('browser');
    expect(tabs()).toHaveLength(3);
    expect(address()).toBe('');
    expect(container.querySelector('.chat-web-preview__address').placeholder).toBe('输入网址后回车');
    await act(async () => launcher.click());
    expect(container.querySelector('.chat-preview-start')).not.toBeNull();
    await openEntry('browser');
    expect(tabs()).toHaveLength(4);
    expect(address()).toBe('');
    expect(container.querySelector('.chat-web-preview__address').placeholder).toBe('输入网址后回车');
  });

  it('shows the optional skills section below the launcher and restores it on tab return', async () => {
    const renderSkillMembers = vi.fn(() => <><h1>我的技能</h1><button>示例技能</button></>);
    await act(async () => root.render(<WebPagePreview preview={{ previewType: 'new-tab' }} renderSkillMembers={renderSkillMembers} />));
    const launcher = tabs()[0];
    const content = container.querySelector('.chat-preview-start__content');
    const skills = content.querySelector('.chat-preview-start__skills');
    expect(content.querySelector('hr')).toBeNull();
    expect(content.querySelector('.chat-preview-start__entries').compareDocumentPosition(skills) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect([...content.querySelectorAll('h1')].map((heading) => heading.textContent)).toEqual(['我的技能']);
    expect(skills.getAttribute('aria-label')).toBe('我的技能');
    expect(launcher.querySelector('.chat-web-preview__tab-title').textContent).toBe('新标签页');
    await openEntry('browser');
    expect(container.querySelector('.chat-preview-start__skills')).toBeNull();
    await act(async () => launcher.click());
    expect(container.querySelector('.chat-preview-start__skills').textContent).toContain('示例技能');
  });

  it('omits skills when the host has no skills renderer', async () => {
    await renderPreview({ previewType: 'new-tab' });
    expect(container.querySelector('.chat-preview-start__skills')).toBeNull();
  });

  it('starts with a launcher when no preview URL is supplied', async () => {
    await renderPreview({ key: 'new-tab' }, true);
    expect(tabs()).toHaveLength(1);
    expect(container.querySelector('.chat-preview-start')).not.toBeNull();
    expect(container.querySelector('.chat-web-preview__address')).toBeNull();
  });

  it('scrolls the tab strip to the new tab opened from a chat link', async () => {
    const render = async (preview) => act(async () => root.render(<WebPagePreview preview={preview} />));
    await render(initialPreview);
    Element.prototype.scrollTo.mockClear();
    await render({
      key: 'chat-link:https://5minai.com/:123-abc',
      url: 'https://5minai.com/',
      title: '5分钟AI商学院',
      previewType: 'web',
      activate: true
    });
    expect(tabs()).toHaveLength(2);
    expect(tabs()[1].classList.contains('is-active')).toBe(true);
    const tabsElement = container.querySelector('.chat-web-preview__tabs');
    expect(Element.prototype.scrollTo.mock.instances).toContain(tabsElement);
    expect(Element.prototype.scrollTo).toHaveBeenLastCalledWith({
      left: tabsElement.scrollWidth,
      behavior: 'smooth'
    });
  });

  it('preserves the launcher and opens a separate artifact tab on every click', async () => {
    const render = async (preview) => act(async () => root.render(<WebPagePreview preview={preview} sessionId="A" />));
    await render(initialPreview);
    await addTab();
    const launcher = tabs()[1];
    await openEntry('artifacts');
    expect(tabs()).toHaveLength(3);
    expect(container.querySelector('[data-testid="artifact-pane"]')).not.toBeNull();
    const artifactTab = tabs()[2];
    await render({ ...artifact, tabId: 'chat-artifact:pinned-drafts:A', key: 'artifact:updated' });
    expect(tabs()).toHaveLength(3);
    expect(tabs()[2]).toBe(artifactTab);
    await act(async () => launcher.click());
    await openEntry('artifacts');
    expect(tabs()).toHaveLength(4);
    expect(tabs()[3].classList.contains('is-active')).toBe(true);
    expect(artifactTab.classList.contains('is-active')).toBe(false);
  });

  it('opens statistics with current messages and removes it on session change', async () => {
    const render = async (sessionId, messages) => act(async () => root.render(
      <WebPagePreview preview={initialPreview} sessionId={sessionId} sessionMessages={messages} />
    ));
    await render('A', [{ id: '1' }]);
    const webTab = tabs()[0];
    await addTab();
    const launcher = tabs()[1];
    await openEntry('stats');
    expect(tabs()).toHaveLength(3);
    expect(container.querySelector('[data-testid="stats-pane"]').textContent).toBe('1 messages');
    expect(container.querySelector('.chat-web-preview__header')).toBeNull();
    await render('A', [{ id: '1' }, { id: '2' }]);
    expect(container.querySelector('[data-testid="stats-pane"]').textContent).toBe('2 messages');
    await act(async () => launcher.click());
    await openEntry('stats');
    expect(tabs()).toHaveLength(4);
    await render('B', []);
    expect(tabs()).toHaveLength(2);
    expect(tabs()[0]).toBe(webTab);
    expect(container.querySelector('[data-testid="stats-pane"]')).toBeNull();
    await addTab();
    await openEntry('stats');
    expect(container.querySelector('[data-testid="stats-pane"]').textContent).toBe('0 messages');
  });

  it.each(['row', 'button'])('opens a new bound workspace tab from the %s without replacing the launcher', async (target) => {
    const controller = { hasLockedWorkspace: true, currentWorkspacePath: '/tmp/project', openWorkspace: vi.fn(), createWorkspace: vi.fn() };
    await act(async () => root.render(<WebPagePreview preview={initialPreview} sessionId="A" workspaceController={controller} />));
    await addTab();
    expect(container.querySelector('[aria-label="新建工作空间"]')).toBeNull();
    const entry = container.querySelector('[data-preview-entry="workspace"]');
    await act(async () => (target === 'row' ? entry : entry.querySelector('button')).click());
    expect(controller.openWorkspace).not.toHaveBeenCalled();
    expect(tabs()).toHaveLength(3);
    expect(tabs()[2].textContent).toContain('project');
    expect(container.querySelector('[data-testid="workspace-pane"]').textContent).toBe('/tmp/project');
    await act(async () => tabs()[1].click());
    expect(container.querySelector('.chat-preview-start')).not.toBeNull();
    await openEntry('workspace');
    expect(tabs()).toHaveLength(4);
    expect(tabs()[3].classList.contains('is-active')).toBe(true);
  });

  it('shows create only when unbound and does not bubble it to open', async () => {
    const controller = { openWorkspace: vi.fn().mockResolvedValue(false), createWorkspace: vi.fn().mockResolvedValue(false) };
    await act(async () => root.render(<WebPagePreview preview={{ previewType: 'new-tab' }} sessionId="A" workspaceController={controller} />));
    await act(async () => container.querySelector('[aria-label="新建工作空间"]').click());
    expect(controller.createWorkspace).toHaveBeenCalledTimes(1);
    expect(controller.openWorkspace).not.toHaveBeenCalled();
    expect(container.querySelector('.chat-preview-start')).not.toBeNull();
    await act(async () => container.querySelector('[aria-label="打开工作空间"]').click());
    expect(controller.openWorkspace).toHaveBeenCalledTimes(1);
  });

  it.each(['open', 'create'])('preserves the launcher and adds a workspace tab only after %s succeeds', async (action) => {
    const controller = { currentWorkspacePath: '/tmp/project', openWorkspace: vi.fn().mockResolvedValue(true), createWorkspace: vi.fn().mockResolvedValue(true) };
    await act(async () => root.render(<WebPagePreview preview={initialPreview} sessionId="A" workspaceController={controller} />));
    await addTab();
    await act(async () => container.querySelector(`[aria-label="${action === 'create' ? '新建' : '打开'}工作空间"]`).click());
    expect(tabs()).toHaveLength(3);
    expect(container.querySelector('[data-testid="workspace-pane"]')).not.toBeNull();
    await act(async () => root.render(<WebPagePreview preview={{ key: 'file:test', previewType: 'file', name: 'test.txt' }} sessionId="A" workspaceController={controller} />));
    expect(tabs()).toHaveLength(4);
    expect(container.querySelector('[data-testid="file-pane"]')).not.toBeNull();
    await act(async () => tabs()[2].click());
    expect(container.querySelector('[data-testid="workspace-pane"]')).not.toBeNull();
    await act(async () => tabs()[1].click());
    expect(container.querySelector('.chat-preview-start')).not.toBeNull();
  });

  it.each(['session', 'close', 'navigate'])('ignores workspace completion after source %s changes', async (change) => {
    let finish;
    const controller = { openWorkspace: vi.fn(() => new Promise((resolve) => { finish = resolve; })) };
    const render = async (sessionId) => act(async () => root.render(<WebPagePreview preview={initialPreview} sessionId={sessionId} workspaceController={controller} />));
    await render('A');
    await addTab();
    await act(async () => container.querySelector('[aria-label="打开工作空间"]').click());
    if (change === 'session') await render('B');
    if (change === 'close') await act(async () => tabs()[1].querySelector('.chat-web-preview__tab-close').click());
    if (change === 'navigate') await openEntry('browser');
    await act(async () => finish(true));
    expect(container.querySelector('[data-testid="workspace-pane"]')).toBeNull();
  });

  it('cleans workspace tabs on session change and excludes them from browser IPC', async () => {
    const invoke = vi.fn().mockResolvedValue(null);
    window.electron = { ipcRenderer: { invoke } };
    const controller = { hasLockedWorkspace: true, currentWorkspacePath: '/tmp/project' };
    try {
      const render = async (sessionId) => act(async () => root.render(<WebPagePreview preview={initialPreview} sessionId={sessionId} workspaceController={controller} />));
      await render('A');
      await addTab();
      await openEntry('workspace');
      const state = invoke.mock.calls.map((call) => call[1]).filter((payload) => payload?.visible === true).at(-1);
      expect(state.tabs).toHaveLength(1);
      expect(state.tabs[0].url).toBe(initialPreview.url);
      await render('B');
      expect(tabs()).toHaveLength(2);
      expect(container.querySelector('[data-testid="workspace-pane"]')).toBeNull();
      expect(address()).toBe(initialPreview.url);
    } finally {
      delete window.electron;
    }
  });

  it('keeps the launcher usable after an open error and disables concurrent operations', async () => {
    const controller = { openWorkspace: vi.fn().mockRejectedValue(new Error('Folder chooser failed')) };
    const render = async () => act(async () => root.render(<WebPagePreview preview={{ previewType: 'new-tab' }} sessionId="A" workspaceController={controller} />));
    await render();
    await act(async () => container.querySelector('[aria-label="打开工作空间"]').click());
    expect(container.querySelector('[role="alert"]').textContent).toBe('Folder chooser failed');
    expect(container.querySelector('[aria-label="打开工作空间"]').disabled).toBe(false);
    controller.busy = true;
    await render();
    expect(container.querySelector('[aria-label="打开工作空间"]').disabled).toBe(true);
    expect(container.querySelector('[aria-label="新建工作空间"]').disabled).toBe(true);
  });

  it('closes a statistics tab and returns to its preserved launcher', async () => {
    await act(async () => root.render(<WebPagePreview preview={initialPreview} sessionId="A" />));
    await addTab();
    const launcher = tabs()[1];
    await openEntry('stats');
    await act(async () => tabs()[2].querySelector('.chat-web-preview__tab-close').click());
    expect(tabs()).toHaveLength(2);
    expect(tabs()[1]).toBe(launcher);
    expect(launcher.classList.contains('is-active')).toBe(true);
    expect(container.querySelector('.chat-preview-start')).not.toBeNull();
    expect(container.querySelector('[data-testid="stats-pane"]')).toBeNull();
  });

  it('disables session-only and file actions without a supporting host', async () => {
    await renderPreview({ previewType: 'new-tab' });
    for (const key of ['workspace', 'artifacts', 'stats']) {
      expect(container.querySelector(`[data-preview-entry="${key}"] button`).disabled).toBe(true);
    }
    expect(container.querySelector('[data-preview-entry="browser"] button').disabled).toBe(false);
  });

  it('never registers launcher or statistics tabs as browser tabs', async () => {
    const invoke = vi.fn().mockResolvedValue(null);
    window.electron = { ipcRenderer: { invoke } };
    try {
      await act(async () => root.render(<WebPagePreview preview={{ key: 'launcher', previewType: 'new-tab' }} sessionId="A" />));
      await openEntry('stats');
      const states = invoke.mock.calls.map((call) => call[1]).filter((payload) => payload?.visible === true);
      expect(states.length).toBeGreaterThan(0);
      expect(states.every((state) => state.tabs.length === 0 && state.activeTabId === null)).toBe(true);
    } finally {
      delete window.electron;
    }
  });
});

describe('preview pane visibility', () => {
  let invoke;
  let commandHandlers;

  beforeEach(() => {
    invoke = vi.fn().mockResolvedValue(null);
    commandHandlers = new Set();
    window.electron = {
      ipcRenderer: {
        invoke,
        on: vi.fn((channel, handler) => {
          if (channel === IpcChannel.BrowserPreview_Command) commandHandlers.add(handler);
        }),
        removeListener: vi.fn((channel, handler) => {
          if (channel === IpcChannel.BrowserPreview_Command) commandHandlers.delete(handler);
        })
      }
    };
  });

  afterEach(() => {
    delete window.electron;
  });

  const states = () => invoke.mock.calls
    .filter(([channel]) => channel === IpcChannel.BrowserPreview_StateSync)
    .map(([, payload]) => payload);
  const getContext = async () => {
    expect(commandHandlers.size).toBe(1);
    await act(async () => [...commandHandlers][0](null, { requestId: 'context', command: 'get_context' }));
    const response = invoke.mock.calls.filter(([channel]) => channel === IpcChannel.BrowserPreview_CommandResult).at(-1)[1];
    expect(response.ok).toBe(true);
    return response.result;
  };

  it.each([false, true])('preserves real tabs and active web content while syncing visibility without dom-ready (StrictMode: %s)', async (strict) => {
    const otherPreview = { key: 'other:web', url: 'https://example.com/other', title: 'Other page' };
    const render = async (preview, visible) => {
      const element = <WebPagePreview preview={preview} visible={visible} />;
      await act(async () => root.render(strict ? <React.StrictMode>{element}</React.StrictMode> : element));
    };
    await render(initialPreview, true);
    const webview = container.querySelector('webview');
    webview.getWebContentsId = vi.fn(() => 42);
    await render(otherPreview, true);
    const originalTabs = [...tabs()];
    const activeTab = tabs()[1];
    expect(states().at(-1)).toMatchObject({ visible: true, ready: true, activeWebContentsId: 42 });
    invoke.mockClear();

    for (const visible of [false, true]) {
      await render(otherPreview, visible);
      expect([...tabs()]).toEqual(originalTabs);
      expect(activeTab.classList.contains('is-active')).toBe(true);
      expect(address()).toBe(otherPreview.url);
      expect(container.querySelector('webview')).toBe(webview);
      expect(webview.src).toBe(otherPreview.url);
      const state = states().at(-1);
      expect(state).toMatchObject({ visible, ready: visible, activeWebContentsId: 42 });
      expect(state.tabs.map(({ url }) => url)).toEqual([initialPreview.url, otherPreview.url]);
      expect(state.tabs.find((tab) => tab.isActive)).toMatchObject({ id: state.activeTabId, url: otherPreview.url });
      const context = await getContext();
      expect(context.state).toEqual(state);
      expect(context.activeUrl).toBe(otherPreview.url);
    }
    expect(states()).toHaveLength(2);
    expect(states().every((state) => state.tabs.length === 2)).toBe(true);
  });

  it('keeps an active file pane mounted across collapse and expand without losing browser tabs', async () => {
    const filePreview = { key: 'file:visibility', previewType: 'file', name: 'notes.txt' };
    const render = async (preview, open) => act(async () => root.render(
      <InlinePreviewPane id="test-preview-pane" open={open} width={420}>
        <WebPagePreview preview={preview} visible={open} />
      </InlinePreviewPane>
    ));
    await render(initialPreview, true);
    await render(filePreview, true);
    const originalTabs = [...tabs()];
    const filePane = container.querySelector('[data-testid="file-pane"]');
    const pane = container.querySelector('#test-preview-pane');

    for (const open of [false, true]) {
      await render(filePreview, open);
      expect(container.querySelector('#test-preview-pane')).toBe(pane);
      expect(pane.getAttribute('aria-hidden')).toBe(String(!open));
      expect(pane.hasAttribute('inert')).toBe(!open);
      expect(Boolean(container.querySelector('[role="separator"]'))).toBe(open);
      expect([...tabs()]).toEqual(originalTabs);
      expect(tabs()[1].classList.contains('is-active')).toBe(true);
      expect(container.querySelector('[data-testid="file-pane"]')).toBe(filePane);
      expect(states().at(-1)).toMatchObject({ visible: open, ready: false });
      expect(states().at(-1).tabs).toHaveLength(1);
    }
  });

  it('starts hidden with browser context retained, shows without dom-ready, and clears only on unmount', async () => {
    await act(async () => root.render(<WebPagePreview preview={initialPreview} visible={false} />));
    const webview = container.querySelector('webview');
    webview.getWebContentsId = vi.fn(() => 7);
    expect(states().at(-1)).toMatchObject({ visible: false, ready: false });
    expect(states().at(-1).tabs).toHaveLength(1);
    expect((await getContext()).state).toMatchObject({ visible: false, ready: false, activeWebContentsId: 7 });

    await renderPreview(initialPreview);
    expect(states().at(-1)).toMatchObject({ visible: true, ready: true, activeWebContentsId: 7 });
    expect((await getContext()).state).toEqual(states().at(-1));
    invoke.mockClear();
    await act(async () => root.render(null));
    expect(states()).toEqual([{ visible: false, ready: false, activeTabId: null, activeWebContentsId: null, tabs: [] }]);
    expect(commandHandlers.size).toBe(0);
  });

  it('does not clear browser IPC state when URL changes rebind the webview listeners', async () => {
    await renderPreview(initialPreview);
    invoke.mockClear();
    await renderPreview({ ...initialPreview, url: 'https://example.com/updated' });
    expect(states().length).toBeGreaterThan(0);
    expect(states().every((state) => state.visible && state.tabs.length === 1)).toBe(true);
  });
});

describe('skill source tabs', () => {
  it('appends each source request, preserves root metadata and excludes source tabs from browser state', async () => {
    const invoke = vi.fn().mockResolvedValue(null);
    window.electron = { ipcRenderer: { invoke } };
    const renderSkillSource = vi.fn((tab) => <div data-testid="skill-source">{tab.title}:{tab.rootPath}</div>);
    const render = async (preview) => act(async () => root.render(<WebPagePreview preview={preview} sessionId="A" renderSkillSource={renderSkillSource} />));
    try {
      await render(initialPreview);
      await addTab();
      const launcher = tabs()[1];
      await render({ key: 'source:1', previewType: 'skill-source', skillKey: 'one', rootPath: '/skills/one', title: '技能一' });
      expect(tabs()).toHaveLength(3);
      expect(container.querySelector('[data-testid="skill-source"]').textContent).toBe('技能一:/skills/one');
      expect(container.querySelector('.chat-web-preview__address')).toBeNull();
      await render({ key: 'source:2', previewType: 'skill-source', skillKey: 'two', rootPath: '/skills/two', title: '技能二' });
      expect(tabs()).toHaveLength(4);
      await act(async () => tabs()[2].click());
      expect(container.querySelector('[data-testid="skill-source"]').textContent).toBe('技能一:/skills/one');
      await render({ key: 'source:3', previewType: 'skill-source', skillKey: 'one', rootPath: '/skills/one', title: '技能一' });
      expect(tabs()).toHaveLength(5);
      const state = invoke.mock.calls.map((call) => call[1]).filter((payload) => payload?.tabs).at(-1);
      expect(state.tabs).toHaveLength(1);
      expect(state.tabs[0].url).toBe(initialPreview.url);
      await act(async () => tabs()[4].querySelector('.chat-web-preview__tab-close').click());
      expect(tabs()).toHaveLength(4);
      await act(async () => launcher.click());
      expect(container.querySelector('.chat-preview-start')).not.toBeNull();
    } finally { delete window.electron; }
  });
});

describe('manual preview tab identity', () => {
  it.each([false, true])('creates only one tab on first mount (StrictMode: %s)', async (strict) => {
    await renderPreview(initialPreview, strict);
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0].classList.contains('is-active')).toBe(true);
    expect(address()).toBe(initialPreview.url);
    await renderPreview({ ...initialPreview }, strict);
    expect(tabs()).toHaveLength(1);
  });

  it('updates the same key without replacing the tab', async () => {
    await renderPreview(initialPreview);
    const originalTab = tabs()[0];
    await renderPreview({ ...initialPreview, url: 'https://m.douyin.com/share/video/456', title: 'Updated video' });
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toBe(originalTab);
    expect(tabs()[0].title).toBe('Updated video');
    expect(address()).toBe('https://m.douyin.com/share/video/456');
  });

  it('opens different keys separately and reactivates the original on repeat', async () => {
    await renderPreview(initialPreview);
    const originalTab = tabs()[0];
    await renderPreview({ key: 'quick-skill:other', url: 'https://example.com/', title: 'Other video' });
    expect(tabs()).toHaveLength(2);
    expect(tabs()[1].classList.contains('is-active')).toBe(true);
    await renderPreview({ ...initialPreview });
    expect(tabs()).toHaveLength(2);
    expect(tabs()[0]).toBe(originalTab);
    expect(originalTab.classList.contains('is-active')).toBe(true);
    expect(address()).toBe(initialPreview.url);
  });

  it('does not activate a background update', async () => {
    await renderPreview(initialPreview);
    await renderPreview({ key: 'quick-skill:other', url: 'https://example.com/', title: 'Other video' });
    await renderPreview({ ...initialPreview, url: 'https://example.com/updated', activate: false });
    expect(tabs()).toHaveLength(2);
    expect(tabs()[1].classList.contains('is-active')).toBe(true);
    expect(address()).toBe('https://example.com/');
  });

  it('preserves explicit controller tab identity', async () => {
    const controlledPreview = { ...initialPreview, key: 'mcp-browser:controlled', tabId: 'controlled' };
    await renderPreview(controlledPreview);
    const originalTab = tabs()[0];
    await renderPreview({ ...controlledPreview, url: 'https://example.com/controlled' });
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toBe(originalTab);
    expect(address()).toBe('https://example.com/controlled');
    await renderPreview(initialPreview);
    expect(tabs()).toHaveLength(1);
  });
});

const artifact = { key: 'chat-artifact:pinned-drafts', previewType: 'artifact', title: '产出' };
describe('artifact preview tabs', () => {
  it.each([false, true])('mounts an artifact once without browser controls (StrictMode: %s)', async (strict) => {
    await renderPreview(artifact, strict);
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0].textContent).toContain('产物');
    expect(container.querySelector('[data-testid="artifact-pane"]')).not.toBeNull();
    expect(container.querySelector('.chat-web-preview__address')).toBeNull();
  });

  it('keeps web, file and artifact tabs together, reuses the key, closes and reopens', async () => {
    await renderPreview(initialPreview);
    const webTab = tabs()[0];
    await renderPreview({ key: 'file:test', previewType: 'file', name: 'test.txt' });
    await renderPreview(artifact);
    expect(tabs()).toHaveLength(3);
    const artifactTab = tabs()[2];
    await renderPreview({ ...artifact });
    expect(tabs()).toHaveLength(3);
    expect(tabs()[2]).toBe(artifactTab);
    await act(async () => webTab.click());
    expect(address()).toBe(initialPreview.url);
    await act(async () => tabs()[1].click());
    expect(container.querySelector('[data-testid="file-pane"]')).not.toBeNull();
    await act(async () => artifactTab.querySelector('.chat-web-preview__tab-close').click());
    expect(tabs()).toHaveLength(2);
    await renderPreview({ ...artifact });
    expect(tabs()).toHaveLength(3);
    expect(container.querySelector('[data-testid="artifact-pane"]')).not.toBeNull();
  });

  it('does not activate artifact background updates and forwards fresh draft data', async () => {
    await renderPreview(initialPreview);
    await renderPreview({ ...artifact, activate: false });
    expect(tabs()).toHaveLength(2);
    expect(address()).toBe(initialPreview.url);
    await act(async () => root.render(<WebPagePreview preview={artifact} artifactProps={{ drafts: [{ id: 'draft-1' }] }} />));
    expect(container.querySelector('[data-testid="artifact-pane"]').textContent).toBe('1 drafts');
    await act(async () => root.render(<WebPagePreview preview={artifact} artifactProps={{ drafts: [{ id: 'draft-1' }, { id: 'draft-2' }] }} />));
    expect(container.querySelector('[data-testid="artifact-pane"]').textContent).toBe('2 drafts');
    expect(tabs()).toHaveLength(2);
  });

  it('sends only web tabs to browser state sync', async () => {
    const invoke = vi.fn().mockResolvedValue(null);
    window.electron = { ipcRenderer: { invoke } };
    try {
      await renderPreview(initialPreview);
      await renderPreview(artifact);
      const state = invoke.mock.calls.map((call) => call[1]).filter((payload) => payload?.visible === true).at(-1);
      expect(state.tabs).toHaveLength(1);
      expect(state.tabs[0].url).toBe(initialPreview.url);
      expect(state.activeTabId).not.toBeNull();
    } finally {
      delete window.electron;
    }
  });
});

describe('session artifact cleanup', () => {
  it('closes the pane without creating a blank tab when A only has an artifact', async () => {
    const onClose = vi.fn();
    const Harness = ({ sessionId }) => {
      const [panePreview, setPanePreview] = React.useState(artifact);
      return panePreview ? (
        <WebPagePreview preview={panePreview} sessionId={sessionId} onClose={() => {
          onClose();
          setPanePreview(null);
        }} />
      ) : null;
    };
    await act(async () => root.render(<Harness sessionId="A" />));
    expect(tabs()).toHaveLength(1);
    await act(async () => root.render(<Harness sessionId="B" />));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(tabs()).toHaveLength(0);
    expect(container.querySelector('.chat-web-preview')).toBeNull();
    await act(async () => root.render(<Harness sessionId="B" />));
    expect(tabs()).toHaveLength(0);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('preserves a manually created blank tab across session cleanup', async () => {
    const onClose = vi.fn();
    const render = async (sessionId) => act(async () => root.render(
      <WebPagePreview preview={artifact} sessionId={sessionId} onClose={onClose} />
    ));
    await render('A');
    await act(async () => container.querySelector('.chat-web-preview__tab-add').click());
    expect(tabs()).toHaveLength(2);
    const manualTab = tabs()[1];
    expect(container.querySelector('.chat-web-preview__address')).toBeNull();
    expect(container.querySelector('.chat-preview-start')).not.toBeNull();
    await render('B');
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toBe(manualTab);
    expect(container.querySelector('.chat-preview-start')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it.each([true, false])('removes active and inactive artifacts while preserving web tabs (active: %s)', async (active) => {
    const onClose = vi.fn();
    const render = async (preview, sessionId) => act(async () => root.render(<WebPagePreview preview={preview} sessionId={sessionId} onClose={onClose} />));
    await render(initialPreview, 'A');
    const webTab = tabs()[0];
    await render({ ...artifact, key: 'artifact:A', tabId: 'artifact:A' }, 'A');
    if (!active) await render(initialPreview, 'A');
    expect(tabs()).toHaveLength(2);
    await render(active ? { ...artifact, key: 'artifact:A', tabId: 'artifact:A' } : initialPreview, 'B');
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0]).toBe(webTab);
    expect(onClose).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="artifact-pane"]')).toBeNull();
    expect(address()).toBe(initialPreview.url);
  });
});

describe('剪辑工程预览标签页', () => {
  const projectPreview = { previewType: 'project', token: 'ticket-1', title: '第二到第五秒', tabId: 'chat-project:ticket-1', key: 'chat-project:ticket-1:1' };

  it('在标签页里用 webview 承载预览页，而不是独立窗口', async () => {
    await renderPreview(projectPreview);
    expect(tabs()).toHaveLength(1);
    expect(tabs()[0].textContent).toContain('第二到第五秒');
    const guest = container.querySelector('.chat-web-preview__project-pane webview');
    expect(guest).not.toBeNull();
    expect(guest.getAttribute('src')).toContain('view=vectcut-project-preview');
    expect(guest.getAttribute('src')).toContain('token=ticket-1');
    expect(container.querySelector('.chat-web-preview__address')).toBeNull();
  });

  it('切到别的标签不销毁 guest，切回来还是同一个', async () => {
    await renderPreview(projectPreview);
    const guest = container.querySelector('.chat-web-preview__project-pane webview');
    await addTab();
    expect(tabs()).toHaveLength(2);
    expect(container.querySelector('.chat-web-preview__project-pane').classList.contains('is-hidden')).toBe(true);
    expect(container.querySelector('.chat-web-preview__project-pane webview')).toBe(guest);
    await act(async () => tabs()[0].click());
    expect(container.querySelector('.chat-web-preview__project-pane').classList.contains('is-hidden')).toBe(false);
  });

  it('同一个工程重复推送只复用一个标签页', async () => {
    await renderPreview(projectPreview);
    await renderPreview({ ...projectPreview, key: 'chat-project:ticket-1:2' });
    expect(tabs()).toHaveLength(1);
    expect(container.querySelectorAll('.chat-web-preview__project-pane')).toHaveLength(1);
  });
});
