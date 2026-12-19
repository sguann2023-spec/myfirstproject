import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';

const { invoke, tracks } = vi.hoisted(() => ({ invoke: vi.fn(), tracks: vi.fn() }));
vi.mock('@logger', () => ({ loggerService: { withContext: () => ({ warn: vi.fn(), info: vi.fn(), error: vi.fn() }) } }));
vi.mock('./ProjectPreviewTracks', () => ({
  default: (props) => {
    tracks(props);
    return <div data-testid="tracks" data-rows={(props.project?.tracks || []).length} />;
  }
}));

import ProjectPreviewTab from './ProjectPreviewTab';

let container, root;
const project = { id: 'p', duration: 4_000_000, canvas_config: { width: 1080, height: 1920 }, tracks: [{ id: 't', type: 'video', segments: [] }], materials: { videos: [], audios: [], texts: [] } };
const status = (state = {}) => ({
  project,
  revision: 1,
  media: { 'asset-v': 'http://127.0.0.1:9/asset-v.mp4' },
  state: { ready: true, cursor: 1, playing: false, rate: 1, duration: 4, ...state }
});

const flush = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  invoke.mockReset();
  tracks.mockClear();
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return { projectFile: '/tmp/p.json' };
    if (channel === 'vectcut-project:preview-status') return status();
    return {};
  });
  window.ipc = { invoke };
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete window.ipc;
});

const mount = async () => {
  await act(async () => root.render(<ProjectPreviewTab token="tok" />));
  const webview = container.querySelector('webview');
  webview.getWebContentsId = () => 7;
  await act(async () => webview.dispatchEvent(new Event('dom-ready')));
  await flush();
  return webview;
};

it('guest 地址带 view 参数，attach 前显示加载提示', async () => {
  await act(async () => root.render(<ProjectPreviewTab token="tok" />));
  const webview = container.querySelector('webview');
  expect(webview.getAttribute('src')).toContain('view=vectcut-project-preview');
  expect(webview.getAttribute('src')).toContain('token=tok');
  expect(container.textContent).toContain('预览加载中…');
  expect(container.querySelector('.chat-project-preview__bar')).not.toBeNull();
});

it('attach 后轮询状态，播放条可用并把工程与素材地址交给轨道', async () => {
  await mount();
  expect(invoke).toHaveBeenCalledWith('vectcut-project:preview-attach', { token: 'tok', webContentsId: 7 });
  expect(invoke).toHaveBeenCalledWith('vectcut-project:preview-status', { token: 'tok' });
  expect(container.textContent).not.toContain('预览加载中…');
  const play = container.querySelector('.chat-project-preview__play');
  expect(play.disabled).toBe(false);
  expect(play.getAttribute('aria-label')).toBe('播放');
  expect(container.querySelector('.chat-project-preview__time').textContent).toBe('00:01.000 / 00:04.000');
  const last = tracks.mock.calls.at(-1)[0];
  expect(last.project).toBe(project);
  expect(last.media['asset-v']).toContain('http://127.0.0.1');
  expect(last.cursor).toBe(1);
});

it('播放/暂停走预览指令，时间戳带毫秒', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status({ cursor: 1.52 });
    return {};
  });
  await mount();
  expect(container.querySelector('.chat-project-preview__time').textContent).toBe('00:01.520 / 00:04.000');
  await act(async () => container.querySelector('.chat-project-preview__play').click());
  expect(invoke).toHaveBeenCalledWith('vectcut-project:preview-control', { token: 'tok', type: 'play' });
});

it('轨道不接人类 seek 回调，播放中按钮变成暂停', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status({ playing: true, cursor: 2 });
    return {};
  });
  await mount();
  expect(container.querySelector('.chat-project-preview__play').getAttribute('aria-label')).toBe('暂停');
  expect(tracks.mock.calls.at(-1)[0].onSeek).toBeUndefined();
});

it('同一 revision 的轮询不重建轨道数据，光标才不会被复位', async () => {
  await mount();
  const first = tracks.mock.calls.at(-1)[0];
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 260));
  });
  const later = tracks.mock.calls.at(-1)[0];
  expect(later.project).toBe(first.project);
  expect(later.media).toBe(first.media);
});

it('guest 未就绪时播放条禁用', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status({ ready: false });
    return {};
  });
  await mount();
  expect(container.querySelector('.chat-project-preview__play').disabled).toBe(true);
});

it('attach 没成功也先显示轨道和时长：工程数据来自主进程，不依赖 guest', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') throw new Error('预览页面未就绪');
    if (channel === 'vectcut-project:preview-status') return status();
    return {};
  });
  await act(async () => root.render(<ProjectPreviewTab token="tok" />));
  const webview = container.querySelector('webview');
  webview.getWebContentsId = () => 7;
  await act(async () => webview.dispatchEvent(new Event('dom-ready')));
  await flush();
  expect(container.querySelector('.chat-project-preview__time').textContent).toBe('00:01.000 / 00:04.000');
  expect(tracks.mock.calls.at(-1)[0].project).toBe(project);
});

it('电平表左右两列自下而上点亮，点击静音再点恢复原音量', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status({ levels: [0.2, 1] });
    return {};
  });
  await mount();
  const columns = [...container.querySelectorAll('.chat-project-preview__meter-column')];
  expect(columns).toHaveLength(2);
  const lit = (column) => [...column.querySelectorAll('.chat-project-preview__meter-seg')].map((seg) => seg.classList.contains('is-on'));
  expect(lit(columns[0])).toEqual([false, false, false, false, true]);
  expect(lit(columns[1])).toEqual([true, true, true, true, true]);

  const meter = container.querySelector('.chat-project-preview__meter');
  expect(meter.getAttribute('aria-label')).toBe('静音');
  await act(async () => meter.click());
  expect(invoke).toHaveBeenCalledWith('vectcut-project:preview-control', { token: 'tok', type: 'volume', volume: 0 });
  expect(meter.getAttribute('aria-label')).toBe('取消静音');
  await act(async () => meter.click());
  expect(invoke).toHaveBeenCalledWith('vectcut-project:preview-control', { token: 'tok', type: 'volume', volume: 1 });
});

it('右上角导出按钮：点击走导出指令，成功后显示输出路径', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status();
    if (channel === 'vectcut-project:preview-export') return { file: '/ws/exports/p-1.mp4', bytes: 10 };
    return {};
  });
  await mount();
  const button = container.querySelector('.chat-project-preview__export');
  expect(button.textContent).toBe('导出');
  await act(async () => button.click());
  expect(invoke).toHaveBeenCalledWith('vectcut-project:preview-export', { token: 'tok' });
  expect(container.querySelector('.chat-project-preview__note').textContent).toContain('/ws/exports/p-1.mp4');
  expect(button.disabled).toBe(false);
});

it('导出失败时显示原因，按钮恢复可点', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status();
    if (channel === 'vectcut-project:preview-export') throw new Error('输出文件已存在，拒绝覆盖');
    return {};
  });
  await mount();
  const button = container.querySelector('.chat-project-preview__export');
  await act(async () => button.click());
  expect(container.querySelector('.chat-project-preview__note').textContent).toContain('导出失败');
  expect(container.querySelector('.chat-project-preview__note').textContent).toContain('拒绝覆盖');
  expect(button.disabled).toBe(false);
});

it('导出中按钮换成圆环进度，收到进度推送后更新百分比', async () => {
  const listeners = {};
  window.electron = {
    ipcRenderer: {
      on: (channel, handler) => {
        listeners[channel] = handler;
        return () => { delete listeners[channel]; };
      }
    }
  };
  let finishExport;
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status();
    if (channel === 'vectcut-project:preview-export') {
      return new Promise((resolve) => { finishExport = () => resolve({ file: '/ws/exports/p-1.mp4', bytes: 10 }); });
    }
    return {};
  });
  await mount();
  const button = container.querySelector('.chat-project-preview__export');
  await act(async () => { button.click(); });
  expect(button.textContent).toContain('正在导出 0%');
  expect(container.querySelector('.chat-project-preview__export-ring-value')).not.toBeNull();
  await act(async () => { listeners['vectcut-project:preview-export-progress']({}, { token: 'tok', progress: 42 }); });
  expect(button.textContent).toContain('正在导出 42%');
  await act(async () => { finishExport(); });
  expect(container.querySelector('.chat-project-preview__note').textContent).toContain('/ws/exports/p-1.mp4');
  expect(button.textContent).toBe('导出');
  delete window.electron;
});

it('倍速和比例只展示当前值，没有调整入口', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status({ rate: 2 });
    return {};
  });
  await mount();
  expect(container.querySelector('.chat-project-preview__rate').textContent).toBe('2x');
  expect(container.querySelector('.chat-project-preview__ratio').textContent).toBe('9:16');
  expect(container.querySelector('.chat-project-preview__bar select')).toBeNull();
  expect(container.querySelector('.chat-project-preview__progress')).toBeNull();
});

it('guest 未就绪时播放按钮显示 loading', async () => {
  invoke.mockImplementation(async (channel) => {
    if (channel === 'vectcut-project:preview-attach') return {};
    if (channel === 'vectcut-project:preview-status') return status({ ready: false });
    return {};
  });
  await mount();
  expect(container.querySelector('.chat-project-preview__spinner')).not.toBeNull();
  expect(container.querySelector('.chat-project-preview__play').disabled).toBe(true);
});