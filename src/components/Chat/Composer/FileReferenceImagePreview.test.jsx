import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FileReferenceImagePreview, { isReferenceImage, ReferenceImage } from './FileReferenceImagePreview';
import { createLocalReferenceFile } from './referenceFiles';

const local = { name: 'image.png', localPreviewUrl: 'blob:local', previewUrl: 'blob:local', localThumbUrl: 'blob:thumb' };
const workspace = createLocalReferenceFile({ rootPath: '/work space', node: { name: 'cover.png', path: 'cover.png' } });
const image = () => document.querySelector('.chat-panel__file-ref-preview-image');
const mouse = (target, type) => act(async () => target.dispatchEvent(new MouseEvent(type, { bubbles: true })));
const settle = () => act(async () => vi.advanceTimersByTimeAsync(250));

describe('# image previews', () => {
  let container;
  let root;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('mounts a single preview outside the list on hover and preserves the button, selection and focus', async () => {
    const preview = vi.fn(file => <ReferenceImage file={file} />);
    const select = vi.fn(event => event.preventDefault());
    await act(async () => root.render(<>
      <input />
      <FileReferenceImagePreview file={local} renderPreview={preview}>
        <button className="active" onMouseDown={select}>image.png</button>
      </FileReferenceImagePreview>
      <FileReferenceImagePreview file={workspace} renderPreview={preview} placement="top">
        <span>cover.png</span>
      </FileReferenceImagePreview>
    </>));
    const [editor, button, token] = container.children;
    editor.focus();
    await mouse(token, 'mouseover');
    await mouse(token, 'mouseout');
    await settle();
    expect(preview).not.toHaveBeenCalled();
    await mouse(button, 'mouseover');
    await settle();
    expect(container.contains(image())).toBe(false);
    expect(image().getAttribute('src')).toBe('blob:local');
    expect(document.querySelector('.chat-panel__file-ref-preview-title').textContent).toBe('image.png');
    expect(container.querySelector('button.active')).toBe(button);
    expect(document.activeElement).toBe(editor);
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(select).toHaveBeenCalledOnce();
    await mouse(button, 'mouseout');
    expect(image()).toBeNull();
    await mouse(token, 'mouseover');
    await settle();
    expect(image().getAttribute('src')).toBe('file:///work%20space/cover.png');
    await act(async () => container.dispatchEvent(new Event('scroll')));
    expect(image()).toBeNull();
  });

  it('infers missing types, excludes directories and falls back after a stale blob without retrying duplicates', async () => {
    expect(isReferenceImage(local)).toBe(true);
    expect(isReferenceImage(workspace)).toBe(true);
    expect(isReferenceImage({ ...local, fileType: 'inode/directory' })).toBe(false);
    expect(isReferenceImage({ ...local, fileType: 'video/mp4' })).toBe(false);
    await act(async () => root.render(<ReferenceImage file={{ ...local, sourcePath: '/my image.png' }} />));
    await act(async () => image().dispatchEvent(new Event('error')));
    expect(image().getAttribute('src')).toBe('blob:thumb');
    await act(async () => image().dispatchEvent(new Event('error')));
    expect(image().getAttribute('src')).toBe('file:///my%20image.png');
    await act(async () => image().dispatchEvent(new Event('error')));
    expect(container.textContent).toContain('暂无预览');
  });
});
