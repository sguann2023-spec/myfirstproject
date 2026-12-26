import React, { act } from 'react';
import { render, screen, fireEvent } from './markdown-links.test-utils';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { isMarkdownArtifactId, parseMarkdownArtifactLink } from '../../../shared/markdownArtifactLinks';
import { resolveMarkdownFilePath, markdownImageSrc, markdownUrlTransform } from '../../../shared/markdownFileLinks';
import { ChatTaskContext } from '../ChatShell/ChatTaskContext';
import Markdown from './Markdown/Markdown';
vi.mock('./Markdown/CodeBlock', () => ({ default: () => null }));

const artifactId = '42c57262-3641-4a02-9d58-523bd03181c0';
const artifactHref = `artifact://${artifactId}`;

describe('legacy artifact links', () => {
  afterEach(() => vi.restoreAllMocks());

  it('validates the complete UUID without coercing or normalizing it', () => {
    expect(isMarkdownArtifactId(artifactId)).toBe(true);
    expect(parseMarkdownArtifactLink(`artifact://${artifactId.toUpperCase()}`)).toBe(artifactId.toUpperCase());
    for (const invalid of [null, 0, {}, [artifactId], ` ${artifactId}`, `${artifactId}\n`, `{${artifactId}}`, artifactId.replace(/-/g, '')]) {
      expect(isMarkdownArtifactId(invalid)).toBe(false);
      expect(parseMarkdownArtifactLink(invalid)).toBeNull();
    }
    for (const invalid of [` ${artifactHref}`, `${artifactHref}\t`, `${artifactHref}\n`]) {
      expect(parseMarkdownArtifactLink(invalid)).toBeNull();
      expect(markdownUrlTransform(invalid, 'href')).toBe('');
    }
    expect(markdownUrlTransform(artifactHref, 'href')).toBe(artifactHref);
    expect(markdownUrlTransform(artifactHref, 'src')).toBe('');
    expect(markdownUrlTransform(artifactHref, 'href', { tagName: 'use' })).toBe('');
  });

  it('opens an artifact from real Markdown by click and Enter without a navigable href', () => {
    const openArtifactById = vi.fn();
    const openFilePath = vi.fn();
    const openWebUrl = vi.fn();
    const onClick = vi.fn();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<ChatTaskContext.Provider value={{ openArtifactById, openFilePath, openWebUrl }}>
      <div onClick={onClick}><Markdown content={`[artifact](${artifactHref})`} /></div>
    </ChatTaskContext.Provider>);
    const link = screen.getByText('artifact');
    expect(link.getAttribute('role')).toBe('link');
    expect(link.hasAttribute('href')).toBe(false);
    link.focus();
    expect(document.activeElement).toBe(link);
    fireEvent.click(link);
    expect(openArtifactById).toHaveBeenCalledWith(artifactId);
    expect(openArtifactById).toHaveBeenCalledTimes(1);
    act(() => link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(openArtifactById.mock.calls).toEqual([[artifactId], [artifactId]]);
    for (const fallback of [openFilePath, openWebUrl, onClick, open]) expect(fallback).not.toHaveBeenCalled();
  });

  it('does not pass an artifact URI to a custom legacy anchor renderer', () => {
    const { container } = render(<Markdown content={`[artifact](${artifactHref}) [local](./test.md)`}
      components={{ a: ({ href, children }) => <a href={href}>{children}</a> }} />);
    expect(container.querySelectorAll('a[href]')).toHaveLength(1);
    expect(screen.getByText('local').getAttribute('href')).toBe('./test.md');
    expect(screen.getByText('artifact').hasAttribute('href')).toBe(false);
  });

  it('marks artifacts unavailable without a provider', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<Markdown content={`[artifact](${artifactHref})`} />);
    const link = screen.getByText('artifact');
    expect(link.getAttribute('aria-disabled')).toBe('true');
    expect(link.hasAttribute('href')).toBe(false);
    expect(link.hasAttribute('tabindex')).toBe(false);
    fireEvent.click(link);
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    `Artifact://${artifactId}`, `artifact:/${artifactId}`, `artifact:///${artifactId}`, `artifact:${artifactId}`,
    `artifact://${artifactId}/`, `${artifactHref}?x=1`, `${artifactHref}#x`, `${artifactHref}%0A`, `${artifactHref}:80`,
    `artifact://user@${artifactId}`, `artifact://%34${artifactId.slice(1)}`, `artifact://{${artifactId}}`,
    `artifact://not-a-uuid`, `artifact%3A//${artifactId}`, `art%09ifact://${artifactId}`, `artifact%20://${artifactId}`, `%20${artifactHref}`,
    'javascript:alert(1)', 'data:text/html,test'
  ])('does not route unsafe Markdown destination %s', (href) => {
    const openArtifactById = vi.fn();
    const openFilePath = vi.fn();
    const openWebUrl = vi.fn();
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<ChatTaskContext.Provider value={{ openArtifactById, openFilePath, openWebUrl }}>
      <Markdown content={`[unsafe](<${href}>)`} />
    </ChatTaskContext.Provider>);
    const link = screen.getByText('unsafe');
    expect(link.hasAttribute('href')).toBe(false);
    fireEvent.click(link);
    for (const fallback of [openArtifactById, openFilePath, openWebUrl, open]) expect(fallback).not.toHaveBeenCalled();
  });
});

describe('local markdown paths', () => {
  it.each([
    ['./中文%20文件%23%3F.pdf', '/work', '/work/中文 文件#?.pdf'],
    ['/tmp/中文 空格#?.png', '', '/tmp/中文 空格#?.png'],
    ['file:///tmp/中文%20文件%23%3F.mp4', '', '/tmp/中文 文件#?.mp4'],
    ['file:///tmp/a#b?.png', '', '/tmp/a#b?.png'],
    ['../other/./a.txt', '/work/current', '/work/other/a.txt'],
    ['C:\\work\\a.txt', '', 'C:/work/a.txt'],
    ['file:///C:/work/a.txt', '', 'C:/work/a.txt'],
    ['file://localhost/tmp/a', '', '/tmp/a']
  ])('resolves %s', (href, workspace, expected) => expect(resolveMarkdownFilePath(href, workspace)).toBe(expected));
  it.each(['sandbox:/mnt/data/a', 'file://server/tmp/a', '//server/a', '/tmp/%00a', '/tmp/%ZZ', 'javascript:alert(1)', 'https://example.com'])('rejects %s', href => expect(() => resolveMarkdownFilePath(href, '/work')).toThrow());
  it('requires session workspace for relative paths', () => expect(() => resolveMarkdownFilePath('a.txt')).toThrow(/工作空间/));
  it.each(['javascript:alert(1)', 'vbscript:msgbox(1)', 'data:text/html,test'])('keeps sanitizer for %s', href => expect(markdownUrlTransform(href, 'href')).toBe(''));
  it('does not allow file or sandbox image sources', () => {
    expect(markdownUrlTransform('file:///tmp/a.png', 'src')).toBe('');
    expect(markdownUrlTransform('sandbox:/mnt/a.png', 'src')).toBe('');
  });
  it.each([
    ['artifact/a.png', '/session/work', 'file:///session/work/artifact/a.png'],
    ['/tmp/中文 a#b?.png', '', 'file:///tmp/%E4%B8%AD%E6%96%87%20a%23b%3F.png'],
    ['C:\\work\\a.png', '', 'file:///C:/work/a.png'],
    ['https://example.com/a.png', '/work', 'https://example.com/a.png'],
    ['data:image/png;base64,AAA', '/work', 'data:image/png;base64,AAA'],
    ['artifact/a.png', '', 'artifact/a.png'],
    ['sandbox:/mnt/a.png', '/work', 'sandbox:/mnt/a.png']
  ])('resolves image source %s', (src, workspace, expected) => expect(markdownImageSrc(src, workspace)).toBe(expected));
  it('legacy renderer passes real sanitized links into preview callback', () => {
    const load = vi.fn();
    const openFilePath = href => load(resolveMarkdownFilePath(href, '/session/work'));
    render(<ChatTaskContext.Provider value={{ openFilePath }}><Markdown content={'[local](./中文%20文件%23%3F.pdf)'} /></ChatTaskContext.Provider>);
    fireEvent.click(screen.getByText('local'));
    expect(load).toHaveBeenCalledWith('/session/work/中文 文件#?.pdf');
  });
  it('wires shell callback to current session workspace and existing loader', () => {
    const source = readFileSync('src/components/Chat/ChatShell/ChatShell.js', 'utf8');
    const callback = source.match(/const openFilePath = React.useCallback\(async \(href\) => \{([\s\S]*?)\n  \}, \[currentWorkspacePath, loadFilePreviewByPath\]\)/)[1];
    const load = vi.fn(); const warning = vi.fn();
    const run = new Function('href', 'resolveMarkdownFilePath', 'currentWorkspacePath', 'loadFilePreviewByPath', 'message', `return (async () => {${callback}})()`);
    expect(source).toContain('openFilePath,\n            openAttachmentPreview');
    expect(source).toContain('getSelectedWorkspacePath(runtimeSession)');
    const urlBody = source.match(/const createFilePreviewUrl = \(filePath = ''\) => \{([\s\S]*?)\n\};/)[1];
    const createUrl = new Function('filePath', 'normalizePath', urlBody);
    expect(createUrl('/tmp/中文 a#b?.png', value => value)).toBe('file:///tmp/%E4%B8%AD%E6%96%87%20a%23b%3F.png');
    expect(createUrl('C:/work/a#b.png', value => value)).toBe('file:///C:/work/a%23b.png');
    expect(readFileSync('src/renderer/src/pages/home/Markdown/Markdown.tsx', 'utf8')).toContain('urlTransform={markdownUrlTransform}');
    return (async () => {
      await run('./a.pdf', resolveMarkdownFilePath, '/session/work', load, { warning });
      expect(load).toHaveBeenCalledWith('/session/work/a.pdf');
      await run('sandbox:/mnt/a.pdf', resolveMarkdownFilePath, '/session/work', load, { warning });
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('sandbox'));
      expect(load).toHaveBeenCalledTimes(1);
    })();
  });
});
