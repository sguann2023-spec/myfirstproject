import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import ArtifactPreview from './ArtifactPreview';
import { formatDraftUpdatedAt } from '../pinnedDraftMetadata';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const previewCss = readFileSync(resolve(process.cwd(), 'src/components/Chat/ChatShell/ArtifactPreview.css'), 'utf8');
import PinnedArtifactPannel from '@renderer/pages/home/Inputbar/components/PinnedArtifactPannel/PinnedArtifactPannel';
const { player } = vi.hoisted(() => ({ player: vi.fn() }));
vi.mock('@renderer/pages/home/Messages/Tools/MessageAgentTools/AudioGenerationTool', () => ({ AudioGenerationToolBody: (props) => { player(props); return <div data-testid="record-player" />; } }));
vi.mock('@renderer/pages/home/Inputbar/components/PinnedDraftTrackView/PinnedDraftTrackView', () => ({ default: () => <div /> }));
let container, root;
const audio = { id: 'a', runtimeSessionId: 'r', audioUrl: 'test.mp3', createdAt: 1, status: 'completed' };
beforeEach(() => { globalThis.IS_REACT_ACT_ENVIRONMENT = true; container = document.createElement('div'); document.body.append(container); root = createRoot(container); player.mockClear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
it('shows an Ant Design empty state inviting the first video when all artifacts are empty', async () => {
  await act(async () => root.render(<ArtifactPreview />));
  expect(container.querySelector('.ant-empty')).not.toBeNull();
  expect(container.querySelector('.ant-empty-image svg')).not.toBeNull();
  expect(container.querySelector('.ant-empty-description').textContent).toBe('快来和我对话，生成第一个视频吧！');
  expect(container.querySelector('h3')).toBeNull();
  expect(container.textContent).not.toContain('暂无草稿');
  await act(async () => root.render(<ArtifactPreview documents={[{ id: 'doc', name: 'test.md' }]} />));
  expect(container.querySelector('.ant-empty')).toBeNull();
  expect(container.textContent).toContain('test.md');
  await act(async () => root.render(<ArtifactPreview />));
  expect(container.querySelector('.ant-empty')).not.toBeNull();
});

it('renders real audio-only section, no empty draft section, and adapts player output', async () => {
  await act(async () => root.render(<ArtifactPreview audios={[audio]} />));
  expect(container.querySelector('section[aria-label="音频"]')).not.toBeNull();
  expect(container.textContent).not.toContain('草稿');
  expect(player.mock.calls[0][0]).toEqual({ output: { status: 'completed', audio_url: 'test.mp3' }, title: undefined, isRunning: false, compact: true });
});
it('passes the full speech copy as the artifact player title without adding a summary', async () => {
  const text = '这是一段很长的配音文案，'.repeat(30);
  await act(async () => root.render(<ArtifactPreview audios={[{ ...audio, text }]} />));
  expect(player.mock.calls[0][0]).toEqual({
    output: { status: 'completed', audio_url: 'test.mp3' },
    title: text, isRunning: false, compact: true
  });
});
it('shows audio after drafts and passes only actual billing and duration', async () => {
  const billing = { total_consumed_points: 2 };
  await act(async () => root.render(<ArtifactPreview drafts={[{ id: 'd', title: 'My draft', status: 'completed' }]} audios={[{ ...audio, billing, durationSeconds: 12 }]} />));
  expect([...container.querySelectorAll('h3')].map((el) => el.textContent)).toEqual(['草稿', '音频']);
  expect(container.textContent).toContain('My draft');
  expect(player.mock.calls[0][0].output).toEqual({ status: 'completed', audio_url: 'test.mp3', billing, duration_seconds: 12 });
});
it('offers only a preview action for edit projects, never an export', async () => {
  const open = vi.fn();
  const project = { id: 'p1', projectId: 'demo', name: '我的剪辑工程', createdAt: 1 };
  await act(async () => root.render(<ArtifactPreview projects={[project]} onOpenProjectPreview={open} />));
  const section = container.querySelector('section[aria-label="剪辑工程"]');
  expect(section).not.toBeNull();
  expect(section.querySelector('h3').textContent).toBe('剪辑工程');
  expect(section.textContent).toContain('我的剪辑工程');
  expect(section.querySelector('.artifact-preview__export')).toBeNull();
  expect(section.textContent).not.toContain('导出');
  const button = section.querySelector('button.artifact-preview__open');
  expect(button.textContent).toBe('打开');
  await act(async () => button.click());
  expect(open).toHaveBeenCalledWith(project);
  expect(container.querySelector('.artifact-preview__track')).toBeNull();
});
it('renders audio-only pinned panel and supports keyboard activation', async () => {
  const onClick = vi.fn();
  await act(async () => root.render(<PinnedArtifactPannel audios={[audio]} onClick={onClick} />));
  const button = container.querySelector('[role="button"]');
  expect(button.getAttribute('aria-label')).toBe('查看生成的 1 音频');
  expect(button.textContent).toContain('生成 1 音频');
  await act(async () => button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(onClick).toHaveBeenCalledOnce();
  await act(async () => root.render(<PinnedArtifactPannel drafts={[{ id: 'd' }]} audios={[audio]} />));
  expect(container.textContent).toContain('生成 1 草稿 1 音频');
  await act(async () => root.render(<PinnedArtifactPannel drafts={[{ id: 'd' }]} />));
  expect(container.textContent).toContain('生成 1 草稿');
  expect(container.textContent).not.toContain('音频');
  await act(async () => root.render(<PinnedArtifactPannel />));
  expect(container.textContent).toBe('');
});

const image = { id: 't', taskId: 't', runtimeSessionId: 'r', imageUrl: 'https://example.com/a.png', createdAt: 1, status: 'completed' };
it('renders real image-only grid and opens group preview only on click', async () => {
  await act(async () => root.render(<ArtifactPreview images={[image, { ...image, id: 'b', imageUrl: 'https://example.com/b.png' }]} />));
  expect(container.textContent).not.toContain('草稿');
  const grid = container.querySelector('.artifact-preview__image-grid');
  expect(grid.querySelectorAll('.ant-image img')).toHaveLength(2);
  expect([...grid.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([image.imageUrl, 'https://example.com/b.png']);
  expect(document.querySelector('.ant-image-preview')).toBeNull();
  await act(async () => grid.querySelector('.ant-image').dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(document.querySelector('.ant-image-preview')).not.toBeNull();
  expect(document.querySelector('.ant-image-preview-switch-right')).not.toBeNull();
});
it('switches the two media views independently and keeps preview and context actions on image rows', async () => {
  const newer = { ...image, id: 'newer', imageUrl: 'https://example.com/new%20image.png?v=2', createdAt: 2 };
  const onSaveAs = vi.fn();
  await act(async () => root.render(<ArtifactPreview images={[image, newer]} videos={[{ id: 'v', videoUrl: 'v.mp4' }]} onSaveAs={onSaveAs} />));
  const button = (name) => container.querySelector(`button[aria-label="${name}"]`);
  expect(button('图片图标视图').getAttribute('aria-pressed')).toBe('true');
  await act(async () => button('图片列表视图').click());
  expect(button('图片列表视图').getAttribute('aria-pressed')).toBe('true');
  expect(button('视频图标视图').getAttribute('aria-pressed')).toBe('true');
  expect(container.querySelector('.artifact-preview__video-grid video')).not.toBeNull();
  const rows = container.querySelectorAll('section[aria-label="图片"] .artifact-preview__media-row');
  expect([...rows].map((row) => row.querySelector('.artifact-preview__item-title').textContent)).toEqual(['new image.png', 'a.png']);
  expect(rows[0].querySelector('img').src).toBe(newer.imageUrl);
  expect(rows[0].querySelector('.artifact-preview__item-time').textContent).toBe(formatDraftUpdatedAt(newer.createdAt));
  await act(async () => rows[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })));
  await act(async () => document.querySelector('.artifact-context-menu [role="menuitem"]').click());
  expect(onSaveAs).toHaveBeenCalledWith(newer);
  expect(document.querySelector('.ant-image-preview')).toBeNull();
  await act(async () => rows[1].querySelector('.artifact-preview__item-title').click());
  expect(document.querySelector('.ant-image-preview-img').src).toBe(image.imageUrl);
  await act(async () => document.querySelector('.ant-image-preview-switch-left').click());
  expect(document.querySelector('.ant-image-preview-img').src).toBe(newer.imageUrl);
  await act(async () => document.querySelector('.ant-image-preview-close').click());
  await act(async () => button('图片图标视图').click());
  expect(container.querySelectorAll('.artifact-preview__image-grid img')).toHaveLength(2);
});

it('shows the latest additions first within each section without changing the source order', async () => {
  const artifacts = [
    { id: 'old', createdAt: 1 },
    { id: 'new', createdAt: 3 },
    { id: 'unknown' },
    { id: 'middle', createdAt: 2 },
    { id: 'same-time', createdAt: 3 }
  ];
  const group = (fields) => Object.freeze(artifacts.map((item) => ({ ...item, ...fields(item.id) })));
  await act(async () => root.render(<ArtifactPreview
    drafts={group((title) => ({ title }))}
    projects={group((name) => ({ name }))}
    videos={group((id) => ({ videoUrl: `https://example.com/${id}.mp4` }))}
    images={group((id) => ({ imageUrl: `https://example.com/${id}.png` }))}
    audios={group((id) => ({ audioUrl: `${id}.mp3`, text: id }))}
    documents={group((name) => ({ name }))}
  />));

  const expected = ['new', 'same-time', 'middle', 'old', 'unknown'];
  const select = (selector, read = (el) => el.textContent) => [...container.querySelectorAll(selector)].map(read);
  expect(select('h3')).toEqual(['草稿', '剪辑工程', '视频', '图片', '音频', '文档']);
  expect(select('.artifact-preview__body > .artifact-preview__list .artifact-preview__item-title')).toEqual(expected);
  expect(select('section[aria-label="剪辑工程"] .artifact-preview__item-title')).toEqual(expected);
  expect(select('.artifact-preview__video-grid video', (el) => el.src)).toEqual(expected.map((id) => `https://example.com/${id}.mp4`));
  expect(select('.artifact-preview__image-grid img', (el) => el.src)).toEqual(expected.map((id) => `https://example.com/${id}.png`));
  expect(player.mock.calls.map(([props]) => props.title)).toEqual(expected);
  expect(select('section[aria-label="文档"] .artifact-preview__item-title')).toEqual(expected);
});

it('orders sections as drafts, images, audio', async () => {
  await act(async () => root.render(<ArtifactPreview drafts={[{ id: 'd', status: 'completed' }]} images={[image]} audios={[audio]} />));
  expect([...container.querySelectorAll('h3')].map((el) => el.textContent)).toEqual(['草稿', '图片', '音频']);
});
it('counts image-only and mixed artifacts, omitting zero counts', async () => {
  const onClick = vi.fn();
  await act(async () => root.render(<PinnedArtifactPannel images={[image]} onClick={onClick} />));
  const button = container.querySelector('[role="button"]');
  expect(button.getAttribute('aria-label')).toBe('查看生成的 1 图片');
  expect(button.textContent).toContain('生成 1 图片');
  expect(button.textContent).not.toMatch(/草稿|音频/);
  await act(async () => button.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(onClick).toHaveBeenCalledOnce();
  await act(async () => root.render(<PinnedArtifactPannel drafts={[{ id: 'd' }]} images={[image, { ...image, id: 'b' }]} audios={[audio]} />));
  expect(container.textContent).toContain('生成 1 草稿 2 图片 1 音频');
});

it('renders document source entry after media and opens only on click', async () => {
  const item = { id: 'doc', filePath: '/workspace/test.html', createdAt: 1700000000000 };
  const open = vi.fn();
  await act(async () => root.render(<ArtifactPreview audios={[audio]} documents={[item]} onOpenDocument={open} />));
  expect([...container.querySelectorAll('h3')].map((el) => el.textContent)).toEqual(['音频', '文档']);
  expect(container.textContent).toContain('test.html');
  const section = container.querySelector('section[aria-label="文档"]');
  const row = section.querySelector('.artifact-preview__list > .artifact-preview__card > .artifact-preview__item');
  expect(row).not.toBeNull();
  expect(row.children[0].className).toBe('artifact-preview__cover is-placeholder');
  expect(row.children[0].querySelector('svg.lucide-file-chart-line')).not.toBeNull();
  const main = row.querySelector('.artifact-preview__item-main');
  expect(main.querySelector('.artifact-preview__item-title').getAttribute('title')).toBe('test.html');
  expect(main.querySelector('.artifact-preview__item-time').textContent).toBe(formatDraftUpdatedAt(item.createdAt));
  expect(row.querySelector('button.artifact-preview__export').textContent).toBe('打开');
  expect(previewCss).toMatch(/\.artifact-preview__cover\s*\{[^}]*width: 48px;[^}]*height: 48px;[^}]*border-radius: 12px;[^}]*background: #f0f0f0;/);
  expect(previewCss).toMatch(/\.artifact-preview__item-title\s*\{[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
  expect(previewCss).toMatch(/\.artifact-preview__list\s*\{[^}]*padding: 0 16px 16px;/);
  expect(previewCss).toMatch(/\.artifact-preview__export,\s*\.artifact-preview__open\s*\{[^}]*border-radius: 999px;/);
  expect(container.querySelector('iframe')).toBeNull();
  expect(open).not.toHaveBeenCalled();
  await act(async () => container.querySelector('section[aria-label="文档"] button').click());
  expect(open).toHaveBeenCalledWith(item);
  await act(async () => root.render(<PinnedArtifactPannel documents={[item]} />));
  expect(container.textContent).toContain('1 文档');
});
