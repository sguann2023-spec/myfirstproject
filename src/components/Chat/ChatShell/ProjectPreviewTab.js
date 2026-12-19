import React from 'react';
import { loggerService } from '@logger';
import ProjectPreviewTracks from './ProjectPreviewTracks';
import './ProjectPreviewTab.css';

const logger = loggerService.withContext('ChatShell/ProjectPreviewTab');

// 预览页跑在 webview guest 里：guest 有独立 webContents，主进程截图/录屏抓到的只有画面本身。
// 播放条和轨道放在 guest 外面，人工操作不会被录进成片。
const guestSrc = (token) => {
  const base = window.location.href.split(/[?#]/)[0];
  return `${base}?view=vectcut-project-preview&token=${encodeURIComponent(token)}`;
};

const RATIOS = [
  { label: '16:9', width: 1920, height: 1080 },
  { label: '9:16', width: 1080, height: 1920 },
  { label: '1:1', width: 1080, height: 1080 },
  { label: '4:3', width: 1440, height: 1080 },
  { label: '3:4', width: 1080, height: 1440 },
  { label: '21:9', width: 2520, height: 1080 }
];

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const clock = (value) => {
  const ms = Math.max(0, Math.round((Number(value) || 0) * 1000));
  const minutes = String(Math.floor(ms / 60000)).padStart(2, '0');
  const seconds = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  return `${minutes}:${seconds}.${String(ms % 1000).padStart(3, '0')}`;
};

const PlayIcon = ({ playing, size = 24 }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
    {playing
      ? <path d="M4.5 3h2.6v10H4.5zM8.9 3h2.6v10H8.9z" fill="currentColor" />
      : <path d="M5 3.2v9.6l8-4.8z" fill="currentColor" />}
  </svg>
);

const METER_ROWS = 5;
const EXPORT_RING_RADIUS = 15;
const EXPORT_RING_LENGTH = 2 * Math.PI * EXPORT_RING_RADIUS;
// 自下而上点亮：返回每格是否点亮，levels 为 [左, 右] 声道电平（0~1）。
const litSegments = (level) => {
  const lit = Math.round(Math.min(1, Math.max(0, Number(level) || 0)) * METER_ROWS);
  return Array.from({ length: METER_ROWS }, (_, row) => METER_ROWS - row <= lit);
};

const ProjectPreviewTab = ({ token }) => {
  const webviewRef = React.useRef(null);
  const [error, setError] = React.useState('');
  const [attached, setAttached] = React.useState(false);
  const [state, setState] = React.useState(null);
  const [data, setData] = React.useState({ key: null, project: null, media: null });
  const [volume, setVolume] = React.useState(1);
  const [exporting, setExporting] = React.useState(false);
  const [exportProgress, setExportProgress] = React.useState(null);
  const [exportNote, setExportNote] = React.useState('');
  const lastVolumeRef = React.useRef(1);
  const lastVolumeChangeRef = React.useRef(0);
  const src = React.useMemo(() => guestSrc(token), [token]);

  React.useEffect(() => {
    const webview = webviewRef.current;
    if (!webview || !token) return undefined;
    const attach = async () => {
      try {
        const webContentsId = Number(webview.getWebContentsId?.());
        if (!webContentsId) throw new Error('预览页面尚未就绪');
        await window.ipc.invoke('vectcut-project:preview-attach', { token, webContentsId });
        setError('');
        setAttached(true);
      } catch (attachError) {
        logger.warn('[ProjectPreviewTab] failed to attach preview guest', {
          error: attachError?.message || String(attachError || '')
        });
        setError(attachError?.message || '剪辑工程预览加载失败');
      }
    };
    const failLoad = (event) => {
      logger.warn('[ProjectPreviewTab] preview guest failed to load', { code: event?.errorCode, description: event?.errorDescription });
      setError(event?.errorDescription || '剪辑工程预览加载失败');
    };
    webview.addEventListener('dom-ready', attach);
    webview.addEventListener('did-fail-load', failLoad);
    return () => {
      webview.removeEventListener('dom-ready', attach);
      webview.removeEventListener('did-fail-load', failLoad);
    };
  }, [token]);

  React.useEffect(() => {
    // 工程数据来自主进程读文件，不依赖 guest attach：attach 慢或失败时轨道和时长也要先显示出来。
    if (!token) return undefined;
    let active = true;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const next = await window.ipc.invoke('vectcut-project:preview-status', { token });
        if (!active) return;
        setState(next.state);
        // 频谱表旁静音状态跟真实预览音量同步；刚点过静音的 600ms 内不跟轮询抢，避免回跳。
        if (Date.now() - lastVolumeChangeRef.current > 600) setVolume(Number(next.state?.volume ?? 1));
        // 工程数据按 revision 缓存：每轮都换新对象会让轨道反复重建、光标被复位。
        // guest 冷启动时素材地址还是空的，等它就绪（地址数量变化）再换一次。
        const key = `${next.revision}:${Object.keys(next.media || {}).length}`;
        setData((previous) =>
          previous.key === key ? previous : { key, project: next.project, media: next.media }
        );
      } catch {
        // guest 还在冷启动时状态拿不到，下一轮再试。
      } finally {
        busy = false;
      }
    };
    poll();
    const timer = setInterval(poll, 200);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [token]);

  const control = React.useCallback(
    async (type, args = {}) => {
      try {
        await window.ipc.invoke('vectcut-project:preview-control', { token, type, ...args });
        setError('');
      } catch (controlError) {
        setError(controlError?.message || '预览操作失败');
      }
    },
    [token]
  );

  const changeVolume = React.useCallback((value) => {
    lastVolumeChangeRef.current = Date.now();
    setVolume(value);
    control('volume', { volume: value });
  }, [control]);

  const toggleMute = React.useCallback(() => {
    if (volume > 0) {
      lastVolumeRef.current = volume;
      changeVolume(0);
    } else {
      changeVolume(lastVolumeRef.current || 1);
    }
  }, [volume, changeVolume]);

  React.useEffect(() => {
    // 导出在主进程离屏渲染，进度按百分比推回来；同一标签页只认自己的凭证。
    const bridge = window.electron?.ipcRenderer;
    if (!bridge?.on || !token) return undefined;
    const handler = (_event, payload = {}) => {
      if (String(payload?.token || '') !== token) return;
      setExportProgress(Number(payload?.progress) || 0);
    };
    const unsubscribe = bridge.on('vectcut-project:preview-export-progress', handler);
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe();
      else bridge.removeListener?.('vectcut-project:preview-export-progress', handler);
    };
  }, [token]);

  const runExport = React.useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    setExportProgress(0);
    setExportNote('');
    try {
      const result = await window.ipc.invoke('vectcut-project:preview-export', { token });
      setExportNote(`已导出：${result?.file || ''}`);
    } catch (exportError) {
      setExportNote(`导出失败：${exportError?.message || String(exportError || '')}`);
    } finally {
      setExporting(false);
      setExportProgress(null);
    }
  }, [exporting, token]);

  if (!token) return <div className="chat-project-preview__error">缺少剪辑工程预览凭证</div>;

  const ready = Boolean(state?.ready);
  const duration = Number(state?.duration) || 0;
  const cursor = Number(state?.cursor) || 0;
  const playing = Boolean(state?.playing);
  const rate = Number(state?.rate) || 1;
  const exportPercent = Math.max(0, Math.min(100, Math.round(Number(exportProgress) || 0)));
  const canvas = data.project?.canvas_config;
  const ratio = RATIOS.find((item) => item.width === canvas?.width && item.height === canvas?.height);
  const ratioLabel = ratio?.label
    || (canvas ? `${canvas.width / gcd(canvas.width, canvas.height)}:${canvas.height / gcd(canvas.width, canvas.height)}` : '');

  return (
    <div className="chat-project-preview-tab">
      <div className="chat-project-preview">
        <webview ref={webviewRef} className="chat-project-preview__webview" src={src} />
        {!attached && !error ? <div className="chat-project-preview__hint">预览加载中…</div> : null}
        {error ? <div className="chat-project-preview__error">{error}</div> : null}
        <button
          type="button"
          className="chat-project-preview__export"
          disabled={exporting}
          title={exporting ? `正在导出 ${exportPercent}%` : exportNote || '导出成片到工作区 exports/'}
          onClick={runExport}
        >
          {exporting ? (
            <span className="chat-project-preview__export-progress">
              <svg className="chat-project-preview__export-ring" viewBox="0 0 36 36" aria-hidden="true">
                <circle className="chat-project-preview__export-ring-track" cx="18" cy="18" r={EXPORT_RING_RADIUS} />
                <circle
                  className="chat-project-preview__export-ring-value"
                  cx="18"
                  cy="18"
                  r={EXPORT_RING_RADIUS}
                  strokeDasharray={EXPORT_RING_LENGTH}
                  strokeDashoffset={EXPORT_RING_LENGTH * (1 - exportPercent / 100)}
                />
              </svg>
              正在导出 {exportPercent}%
            </span>
          ) : '导出'}
        </button>
        {exportNote ? <div className="chat-project-preview__note">{exportNote}</div> : null}
      </div>
      <div className="chat-project-preview__bar">
        <div className="chat-project-preview__controls">
          <span className="chat-project-preview__time">
            <span className="chat-project-preview__time-current">{clock(cursor)}</span> / {clock(duration)}
          </span>
          <button
            type="button"
            className="chat-project-preview__play"
            disabled={!ready}
            aria-label={playing ? '暂停' : '播放'}
            onClick={() => control(playing ? 'pause' : 'play')}
          >
            {ready ? <PlayIcon playing={playing} /> : <span className="chat-project-preview__spinner" aria-label="加载中" />}
          </button>
          <div className="chat-project-preview__right">
            <button
              type="button"
              className="chat-project-preview__meter"
              aria-label={volume > 0 ? '静音' : '取消静音'}
              title={volume > 0 ? '静音' : '取消静音'}
              onClick={toggleMute}
            >
              {[0, 1].map((channel) => (
                <span key={channel} className="chat-project-preview__meter-column">
                  {litSegments((Array.isArray(state?.levels) ? state.levels : [])[channel]).map((on, row) => (
                    <span
                      key={row}
                      className={on ? 'chat-project-preview__meter-seg is-on' : 'chat-project-preview__meter-seg'}
                    />
                  ))}
                </span>
              ))}
            </button>
            <span className="chat-project-preview__rate">{rate}x</span>
            <span className="chat-project-preview__ratio">{ratioLabel}</span>
          </div>
        </div>
      </div>
      <ProjectPreviewTracks project={data.project} media={data.media} cursor={cursor} />
    </div>
  );
};

export default ProjectPreviewTab;