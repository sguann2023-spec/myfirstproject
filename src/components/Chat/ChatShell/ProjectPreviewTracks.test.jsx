import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';

const { timelineProps, setTime, buildRows } = vi.hoisted(() => ({
  timelineProps: vi.fn(),
  setTime: vi.fn(),
  buildRows: vi.fn()
}));

vi.mock('@renderer/components/PreviewTimeline/ReactTimelineEditor', () => ({
  Timeline: (props) => {
    timelineProps(props);
    return (
      <div data-testid="timeline">
        <div data-testid="ruler" />
      </div>
    );
  },
  TimelineEngine: class {
    setTime = setTime;
  }
}));
vi.mock('@renderer/pages/home/Inputbar/components/PinnedDraftTrackView/PinnedDraftTrackView', () => ({
  buildTimelineRows: (script) => {
    buildRows(script);
    return (script?.tracks || []).map((track) => ({
      id: track.id,
      name: track.type,
      actions: [{ id: 'a', start: 0, end: 3, meterial_name: 'clip' }]
    }));
  },
  formatTimelineTick: (value) => `${Number(value || 0).toFixed(1)}s`,
  TrackActionRender: () => <span>action</span>
}));

import ProjectPreviewTracks from './ProjectPreviewTracks';

let container, root;
const project = {
  id: 'p',
  duration: 3_000_000,
  tracks: [{ id: 't', type: 'video', segments: [] }],
  materials: { videos: [{ id: 'v', path: '/tmp/clip.mp4' }], audios: [], texts: [] }
};
const media = { 'asset-v': 'http://127.0.0.1:9/asset-v.mp4' };

const mount = async (props = {}) => {
  await act(async () => root.render(<ProjectPreviewTracks project={project} media={media} cursor={1} {...props} />));
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  timelineProps.mockClear();
  setTime.mockClear();
  buildRows.mockClear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it('轨道对人只读：禁拖、点刻度不 seek、片段和光标都没有点击回调', async () => {
  await mount();
  const props = timelineProps.mock.calls.at(-1)[0];
  expect(props.disableDrag).toBe(true);
  expect(props.onClickTimeArea(1.5, {})).toBe(false);
  expect(props.onClickAction).toBeUndefined();
  expect(props.onClickActionOnly).toBeUndefined();
  expect(props.onCursorDragEnd).toBeUndefined();
  expect(props.onCursorDrag).toBeUndefined();
});

it('光标只跟着播放走，素材路径换成预览用的本地 HTTP 地址', async () => {
  await mount({ cursor: 2.5 });
  expect(setTime).toHaveBeenCalledWith(2.5, true);
  const script = buildRows.mock.calls.at(-1)[0];
  expect(script.materials.videos[0].path).toBe(media['asset-v']);
});

it('捏合缩放被拦掉，普通滚动保留', async () => {
  await mount();
  const ruler = container.querySelector('[data-testid="ruler"]');
  const target = vi.fn();
  ruler.addEventListener('wheel', target);

  const pinch = new WheelEvent('wheel', { ctrlKey: true, deltaY: -120, bubbles: true, cancelable: true });
  await act(async () => ruler.dispatchEvent(pinch));
  expect(pinch.defaultPrevented).toBe(true);
  expect(target).not.toHaveBeenCalled();

  const scroll = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
  await act(async () => ruler.dispatchEvent(scroll));
  expect(scroll.defaultPrevented).toBe(false);
  expect(target).toHaveBeenCalledTimes(1);

  const gesture = new Event('gesturechange', { bubbles: true, cancelable: true });
  await act(async () => ruler.dispatchEvent(gesture));
  expect(gesture.defaultPrevented).toBe(true);
});

it('代码图层在轨道面板上按特效行展示，名字取图层名', async () => {
  const withCode = {
    ...project,
    tracks: [...project.tracks, { id: 'c', type: 'code', segments: [{ id: 's', material_id: 'code-1', target_timerange: { start: 0, duration: 2_000_000 } }] }],
    materials: { ...project.materials, codes: [{ id: 'code-1', type: 'code', name: 'welcome 动效', code: 'x' }] }
  };
  await act(async () => root.render(<ProjectPreviewTracks project={withCode} media={media} cursor={0} />));
  const script = buildRows.mock.calls.at(-1)[0];
  expect(script.tracks.find((track) => track.id === 'c').type).toBe('effect');
  expect(script.materials.video_effects).toEqual([{ id: 'code-1', name: 'welcome 动效' }]);
});

it('空工程显示暂无轨道', async () => {
  await act(async () => root.render(<ProjectPreviewTracks project={null} media={{}} cursor={0} />));
  expect(container.textContent).toContain('暂无轨道');
  expect(timelineProps).not.toHaveBeenCalled();
});