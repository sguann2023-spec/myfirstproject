import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Player } from '@remotion/player';
import { Internals } from 'remotion';
import { ProjectVideo, projectTransitionWindows, segmentFrameWindow, segmentPictureAlpha } from '../../main/mcpServers/vectcut-project/remotion';
import './ProjectPreviewPage.css';

const ipc = () => window.electron?.ipcRenderer || window.require?.('electron')?.ipcRenderer;
const invoke = (channel, ...args) => {
  const bridge = ipc();
  return bridge ? bridge.invoke(channel, ...args) : Promise.reject(new Error('请在桌面客户端打开剪辑工程预览'));
};

const RECORDER_TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
const recorderMimeType = () => RECORDER_TYPES.find(type => MediaRecorder.isTypeSupported(type)) || '';
const SETTLE_TIMEOUT_MS = 8000;

const nextPaint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

// premountFor 提前挂载的下一段是 opacity 0 的隐藏层：截图/录屏不能等它们呈现，否则永远等不到。
const isHidden = (el) => {
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.opacity === '0' || style.display === 'none' || style.visibility === 'hidden') return true;
  }
  return false;
};

// readyState>=2 只说明能解码，不代表那一帧已经真正呈现；用 rVFC 记录实际呈现时刻，
// 截图要求 seek 之后有过新呈现，才不会抓到视频层还没画出来的黑底。
const trackPresented = (el) => {
  if (el.__vectcutPresentedStarted || !('requestVideoFrameCallback' in el)) return;
  el.__vectcutPresentedStarted = true;
  const step = (_now, metadata) => {
    el.__vectcutPresentedTime = metadata.mediaTime;
    el.__vectcutPresentedAt = performance.now();
    el.requestVideoFrameCallback(step);
  };
  el.requestVideoFrameCallback(step);
};
const PRESENTATION_GRACE_MS = 180;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const beforeDeadline = (promise, deadline, signal, reason) => new Promise((resolve, reject) => {
  if (signal.aborted) { reject(signal.reason); return; }
  const remaining = deadline - performance.now();
  if (remaining <= 0) { reject(new Error(reason)); return; }
  const finish = (fn, value) => {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    fn(value);
  };
  const abort = () => finish(reject, signal.reason);
  const timer = setTimeout(() => finish(reject, new Error(reason)), remaining);
  signal.addEventListener('abort', abort, { once: true });
  promise.then(value => finish(resolve, value), error => finish(reject, error));
});

// 成功和失败都留现场：失败时只有主进程一句报错不够定位，视频层状态必须随报错一起留下。
const recordSettleDebug = (entry) => {
  const debug = (window.__vectcutSettleDebug ??= []);
  debug.push({ ...entry, visibility: document.visibilityState });
  if (debug.length > 8) debug.shift();
};

// 一个窗口只有一个 Player。录屏要拿到 Remotion 的总增益节点：所有视频原声和音轨都汇到这里，
// 从这里分流才是设备音量之前的电平，否则录出来的响度会跟着系统扬声器音量走。
let sharedAudio = null;
// 电平表只分析不回放：analyser 不接 destination，不影响录屏混音。
let sharedLevels = [0, 0];
const SILENCE_DB = -60;
const toLevel = (rms) => {
  if (!(rms > 0)) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) - SILENCE_DB) / -SILENCE_DB));
};
const audioLevels = () => sharedLevels.map((level) => Math.round(level * 100) / 100);
const AudioBridge = () => {
  const context = useContext(Internals.SharedAudioContext);
  useEffect(() => {
    sharedAudio = context;
    if (!context?.audioContext || !context?.gainNode) return undefined;
    const splitter = context.audioContext.createChannelSplitter(2);
    const analysers = [0, 1].map((channel) => {
      const analyser = context.audioContext.createAnalyser();
      analyser.fftSize = 1024;
      splitter.connect(analyser, channel);
      return analyser;
    });
    const buffers = analysers.map((analyser) => new Float32Array(analyser.fftSize));
    context.gainNode.connect(splitter);
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      analysers.forEach((analyser, channel) => {
        analyser.getFloatTimeDomainData(buffers[channel]);
        let sum = 0;
        for (const sample of buffers[channel]) sum += sample * sample;
        // 瞬时上冲、缓慢回落：语句间的短停顿不会让电平表立刻归零。
        sharedLevels[channel] = Math.max(toLevel(Math.sqrt(sum / buffers[channel].length)), sharedLevels[channel] * 0.88);
      });
      // 单声道素材经 splitter 后右声道恒为静音，镜像左声道才不会只亮一列。
      if (sharedLevels[1] === 0) sharedLevels[1] = sharedLevels[0];
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      context.gainNode.disconnect(splitter);
      analysers.forEach((analyser) => splitter.disconnect(analyser));
      sharedLevels = [0, 0];
    };
  }, [context]);
  return null;
};
const PreviewComposition = (props) => <><AudioBridge /><ProjectVideo {...props} /></>;

/** Wait for the committed composition and its visible source frames, not preloaded or hidden clips. */
const waitSettled = async (player, frame, { epoch, videoIds, transitionPictures, signal, withAudio }) => {
  const deadline = performance.now() + SETTLE_TIMEOUT_MS;
  let reason = '预览目标帧未就绪';
  let alignedSince = null;
  let snapshot = [];
  const debug = error => recordSettleDebug({ reason: error?.message, frame, videoIds, epoch, playerFrame: player.getCurrentFrame(), media: snapshot });
  try {
    for (;;) {
      signal.throwIfAborted();
      const now = performance.now();
      const container = player.getContainerNode();
      const frameCommitted = () => container?.querySelector('[data-vectcut-preview-frame]')?.dataset.vectcutPreviewFrame === String(frame);
      const pictures = new Set([...(container?.querySelectorAll('[data-vectcut-transition-picture]') ?? [])]
        .map(el => el.dataset.vectcutTransitionPicture));
      const videos = [...(container?.querySelectorAll('video') ?? [])].filter(el => !isHidden(el));
      const sources = videos.map(el => {
        trackPresented(el);
        const marker = el.closest('[data-vectcut-expected-media-seconds]');
        const expected = marker ? Math.min(Number(marker.dataset.vectcutExpectedMediaSeconds), el.duration || Infinity) : null;
        const inPosition = expected === null || Math.abs(el.currentTime - expected) <= 0.012;
        // A video frame contains the source time up to its next PTS; allow one source frame
        // plus a little jitter here, but never accept a callback for a different seek position.
        const presented = (el.__vectcutPresentedAt ?? -1) > epoch
          && (expected === null || Math.abs(el.__vectcutPresentedTime - expected) < 0.055);
        return { el, id: marker?.dataset.vectcutVideoId, expected, inPosition, presented };
      });
      const scopedAudio = withAudio ? [...(container?.querySelectorAll('audio') ?? [])].filter(el => !isHidden(el)) : [];
      const media = [...videos, ...scopedAudio];
      snapshot = sources.map(({ el, id, expected }) => ({
        id, expected, currentTime: el.currentTime, mediaTime: el.__vectcutPresentedTime ?? null,
        seeking: el.seeking, readyState: el.readyState, networkState: el.networkState, error: el.error?.code,
        seekable: Array.from({ length: el.seekable.length }, (_, i) => [el.seekable.start(i), el.seekable.end(i)])
      })).concat(scopedAudio.map(el => ({ type: 'audio', currentTime: el.currentTime, seeking: el.seeking, readyState: el.readyState, error: el.error?.code })));
      const code = window.__vectcutCodeLoads || [];
      const captions = window.__vectcutCaptionLoads || [];
      const font = window.__vectcutProjectFontGate;
      if (media.some(el => el.error)) throw new Error('预览素材解码失败');
      if (document.visibilityState !== 'visible') throw new Error('预览窗口被遮挡，画面停帧');
      if (player.getCurrentFrame() !== frame || !frameCommitted()) reason = '预览播放器未到达目标帧';
      else if (!transitionPictures.every(id => pictures.has(id))) reason = '转场画面未挂载';
      else if (!videoIds.every(id => sources.some(source => source.id === id))) reason = '预览视频层未挂载';
      else if (media.some(el => el.seeking)) reason = '预览素材 seek 超时';
      else if (media.some(el => el.readyState < 2)) reason = '预览素材解码超时';
      else if (!font?.done || document.fonts.status === 'loading') reason = '预览字体加载超时';
      else if (!captions.every(entry => entry.done)) reason = '字幕动画字体加载超时';
      else if (!code.every(entry => entry.done)) reason = '预览代码图层加载超时';
      else if (!sources.every(source => source.inPosition)) reason = '预览素材未到达目标帧';
      else {
        alignedSince ??= now;
        if (sources.every(source => source.presented) || now - alignedSince >= PRESENTATION_GRACE_MS) {
          await beforeDeadline(Promise.all([...code, ...captions, font].map(entry => entry.promise)), deadline, signal, '预览图层加载超时');
          await beforeDeadline(nextPaint(), deadline, signal, '预览绘制超时');
          if (document.visibilityState !== 'visible') throw new Error('预览窗口被遮挡，画面停帧');
          if (player.getCurrentFrame() !== frame || !frameCommitted() || sources.some(({ el, expected }) => !el.isConnected || el.seeking
            || el.readyState < 2 || (expected !== null && Math.abs(el.currentTime - expected) > 0.012))) {
            throw new Error('预览目标帧在绘制时发生变化');
          }
          debug();
          return;
        }
        reason = '预览视频帧未呈现';
      }
      if (reason !== '预览视频帧未呈现') alignedSince = null;
      if (now >= deadline) throw new Error(reason);
      await sleep(Math.min(35, deadline - now));
    }
  } catch (error) {
    debug(error);
    const detail = snapshot.filter(el => el.seeking || el.readyState < 2 || el.error).slice(0, 4);
    if (detail.length && !signal.aborted) {
      const state = detail.map(el => `${el.id || el.type || 'video'}: ${el.currentTime.toFixed(3)}/${el.expected?.toFixed(3) ?? '?'}s, ready=${el.readyState}, seeking=${el.seeking}`).join('; ');
      throw new Error(`${error.message}（工程帧 ${frame}；${state}）`);
    }
    throw error;
  }
};

const ProjectPreviewPage = () => {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [playbackRate, setPlaybackRate] = useState(1);
  const [monitorVolume, setMonitorVolume] = useState(1);
  const playerRef = useRef(null);
  const operationRef = useRef(null);
  const leaseRef = useRef(null);
  const refreshRef = useRef(null);
  const revisionRef = useRef(null);
  const rateRef = useRef(1);
  const volumeRef = useRef(1);

  const applyRate = useCallback((value) => {
    const next = Math.min(4, Math.max(0.25, Number(value) || 1));
    rateRef.current = next;
    setPlaybackRate(next);
    return next;
  }, []);

  // 音量只作用于监听：倍乘进各片段 volume，录屏期间强制 1，录音响度不跟旋钮走。
  const applyVolume = useCallback((value) => {
    const next = Math.min(1, Math.max(0, Number(value) || 0));
    volumeRef.current = next;
    setMonitorVolume(next);
    return next;
  }, []);

  const props = preview?.props;
  const fps = props?.fps ?? 30;
  const durationInFrames = props?.durationInFrames ?? 1;
  const duration = durationInFrames / fps;

  // 居中靠自己量：Player 内部按测量尺寸算 xCorrection，实测会偏右几十像素。
  // 这里按容器 contain 算出精确像素盒交给 Player，外层 flex 居中，偏移不再依赖 Player 的测量。
  const stageRef = useRef(null);
  const [stageBox, setStageBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const update = () => setStageBox({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [props]);
  const stageScale = props ? Math.min(stageBox.width / props.width, stageBox.height / props.height) : 0;

  const load = useCallback(async () => {
    // guest 挂载比宿主完成 attach 更早，这时主进程还没登记本页，需要等登记完成。
    for (let attempt = 0; ; attempt++) {
      try {
        const next = await invoke('vectcut-project:preview-load');
        flushSync(() => setPreview(next));
        revisionRef.current = next.revision;
        return next;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!message.includes('未注册') || attempt >= 120) throw err;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    }
  }, []);

  useEffect(() => {
    load().catch(err => setError(err.message));
  }, [load]);

  // rVFC 必须在视频节点挂载时就注册：settle 时才注册会错过 seek 的那次呈现，
  // paused 视频不再产新帧，呈现回调永远不来，截图误报"帧未呈现"。
  useEffect(() => {
    const track = (node) => {
      if (node.tagName === 'VIDEO') trackPresented(node);
      node.querySelectorAll?.('video').forEach(trackPresented);
    };
    document.querySelectorAll('video').forEach(trackPresented);
    const observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) track(node);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  // Keep the same media URLs until the entire capture (not just seek) is finished.
  useEffect(() => {
    let active = true;
    const timer = setInterval(async () => {
      if (leaseRef.current || operationRef.current || refreshRef.current || !preview) return;
      try {
        const revision = await invoke('vectcut-project:preview-revision');
        if (!active || leaseRef.current || operationRef.current || refreshRef.current || revision === preview.revision) return;
        const refresh = load();
        refreshRef.current = refresh;
        try { await refresh; } finally { refreshRef.current = null; }
      } catch { /* A later poll retries the load. */ }
    }, 400);
    return () => { active = false; clearInterval(timer); };
  }, [preview, load]);

  const frameAt = useCallback((time) => Math.min(durationInFrames - 1, Math.max(0, Math.round(time * fps))), [durationInFrames, fps]);

  const expectedMediaAt = useCallback((frame) => {
    if (!props) return { videoIds: [], transitionPictures: [] };
    const transitions = projectTransitionWindows(props.project, fps, props.assets).filter(({ from, to }) => frame >= from && frame < to);
    const replaced = new Set(transitions.flatMap(({ outgoing, incoming }) => [outgoing.id, incoming.id]));
    const videoMaterials = new Set(props.project.materials.videos.filter(item => item.type === 'video').map(item => item.id));
    const isVideo = segment => videoMaterials.has(segment.material_id) && props.assets[segment.material_id];
    const videoIds = props.project.tracks.flatMap(track => track.segments.filter(segment => {
      if (replaced.has(segment.id) || !isVideo(segment) || segmentPictureAlpha(segment, frame / fps * 1_000_000) === 0) return false;
      const { from, durationInFrames } = segmentFrameWindow(segment, fps);
      return frame >= from && frame < from + durationInFrames;
    }).map(segment => segment.id));
    return { videoIds, transitionPictures: transitions.map(({ incoming }) => incoming.id) };
  }, [props, fps]);

  const settleAt = useCallback(async (time, signal, withAudio = false) => {
    signal.throwIfAborted();
    const player = playerRef.current;
    if (!player) throw new Error('预览播放器尚未就绪');
    player.pause();
    const frame = frameAt(time);
    const epoch = player.getCurrentFrame() === frame ? -1 : performance.now();
    player.seekTo(frame);
    await waitSettled(player, frame, { epoch, ...expectedMediaAt(frame), signal, withAudio });
    return frame;
  }, [frameAt, expectedMediaAt]);

  const playUntil = useCallback((to, timeoutMs, signal) => new Promise((resolve, reject) => {
    const player = playerRef.current;
    const target = frameAt(to);
    const cleanup = () => {
      clearTimeout(timer);
      player.removeEventListener('frameupdate', onFrame);
      player.removeEventListener('ended', onEnded);
      signal.removeEventListener('abort', onAbort);
      player.pause();
    };
    const onFrame = ({ detail }) => { if (detail.frame >= target) { cleanup(); resolve(); } };
    const onEnded = () => { cleanup(); resolve(); };
    const onAbort = () => { cleanup(); reject(signal.reason); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('预览播放超时')); }, timeoutMs);
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    player.addEventListener('frameupdate', onFrame);
    player.addEventListener('ended', onEnded);
    player.play();
  }), [frameAt]);

  const record = useCallback(async ({ from, to, fps: recordFps, rate: recordRate, lease }, signal) => {
    const audioContext = sharedAudio?.audioContext;
    const masterGain = sharedAudio?.gainNode;
    if (!audioContext || !masterGain) throw new Error('预览音频尚未就绪，无法录到声音');
    const previousRate = rateRef.current;
    const previousVolume = volumeRef.current;
    let stream, mixdown, recorder;
    try {
      const rate = applyRate(recordRate ?? 1);
      applyVolume(1);
      await beforeDeadline(nextPaint(), performance.now() + SETTLE_TIMEOUT_MS, signal, '预览绘制超时');
      await settleAt(from, signal, true);
      await beforeDeadline(invoke('vectcut-project:preview-record-source', lease), performance.now() + 4_000, signal, '预览录屏来源确认超时');
      const capture = navigator.mediaDevices.getDisplayMedia({ video: { frameRate: recordFps }, audio: false });
      try {
        stream = await beforeDeadline(capture, performance.now() + 5_000, signal, '预览录屏媒体流超时');
      } catch (error) {
        void capture.then(late => late.getTracks().forEach(track => track.stop()), () => undefined);
        throw error;
      }
      signal.throwIfAborted();
      mixdown = audioContext.createMediaStreamDestination();
      masterGain.connect(mixdown);
      for (const track of mixdown.stream.getAudioTracks()) stream.addTrack(track);
      recorder = new MediaRecorder(stream, { mimeType: recorderMimeType(), videoBitsPerSecond: 8_000_000 });
      const chunks = [];
      recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
      const stopped = new Promise(resolve => { recorder.onstop = resolve; });
      recorder.start(200);
      await playUntil(to, Math.max(10_000, ((to - from) * 1000) / rate + 15_000), signal);
      await sleep(120);
      signal.throwIfAborted();
      recorder.stop();
      await beforeDeadline(stopped, performance.now() + 3_000, signal, '预览录屏结束超时');
      const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
      if (!blob.size) throw new Error('预览录屏没有采集到视频');
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: blob.type };
    } finally {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      if (mixdown) masterGain.disconnect(mixdown);
      stream?.getTracks().forEach(track => track.stop());
      applyRate(previousRate);
      applyVolume(previousVolume);
    }
  }, [playUntil, settleAt, applyRate, applyVolume]);

  // 指令监听只注册一次：重复注册会让上一次 props 为空的旧监听先回 ready:false，主进程永远等不到就绪。
  const commandContext = useRef(null);
  commandContext.current = { settleAt, record, fps, duration, props, applyRate, applyVolume, load };

  useEffect(() => {
    const bridge = ipc();
    if (!bridge) return undefined;
    // 热更新/刷新重挂载本页后，主进程在途指令等不到回执；上报重置让它立即中断并重试。
    bridge.send('vectcut-project:preview-reset');
    const handler = async (_event, message) => {
      const { fps: rate, duration: total, props: loaded, applyRate: setRate, applyVolume: setVolume } = commandContext.current;
      const reply = (payload) => bridge.send('vectcut-project:preview-reply', { id: message.id, ...payload });
      try {
        const player = playerRef.current;
        let result;
        if (message.type === 'cancel') {
          if (operationRef.current?.id === message.operationId) operationRef.current.controller.abort(new Error('预览操作已中止'));
          return;
        }
        if (message.type === 'reserve') {
          if (leaseRef.current) throw new Error('预览正在抓图或录屏');
          leaseRef.current = message.lease;
          try {
            const deadline = performance.now() + SETTLE_TIMEOUT_MS;
            const signal = AbortSignal.timeout(SETTLE_TIMEOUT_MS);
            const refresh = refreshRef.current;
            if (refresh) await beforeDeadline(refresh, deadline, signal, '预览工程加载超时');
            const revision = await beforeDeadline(invoke('vectcut-project:preview-revision'), deadline, signal, '预览工程版本读取超时');
            if (revision !== revisionRef.current) {
              const loadLatest = commandContext.current.load();
              refreshRef.current = loadLatest;
              void loadLatest.finally(() => { if (refreshRef.current === loadLatest) refreshRef.current = null; }).catch(() => undefined);
              await beforeDeadline(loadLatest, deadline, signal, '预览工程加载超时');
            }
          } catch (error) {
            if (leaseRef.current === message.lease) leaseRef.current = null;
            throw error;
          }
          result = {};
        } else if (message.type === 'release') {
          if (leaseRef.current === message.lease) leaseRef.current = null;
          result = {};
        } else if (message.type === 'seek' || message.type === 'record') {
          if (operationRef.current || (leaseRef.current && leaseRef.current !== message.lease)) throw new Error('预览正在抓图或录屏');
          const controller = new AbortController();
          operationRef.current = { id: message.id, controller };
          try {
            const context = commandContext.current;
            result = message.type === 'seek' ? { frame: await context.settleAt(message.time, controller.signal) } : await context.record(message, controller.signal);
          } finally {
            operationRef.current = null;
          }
        } else if (message.type !== 'state' && (operationRef.current || leaseRef.current)) throw new Error('预览正在抓图或录屏');
        else if (message.type === 'play') { player?.play(); result = { playing: true }; }
        else if (message.type === 'pause') { player?.pause(); result = { playing: false }; }
        else if (message.type === 'rate') result = { rate: setRate(message.rate) };
        else if (message.type === 'volume') result = { volume: setVolume(message.volume) };
        else if (message.type === 'state') result = {
          cursor: (player?.getCurrentFrame() ?? 0) / rate,
          playing: player?.isPlaying() ?? false,
          duration: total,
          rate: rateRef.current,
          volume: volumeRef.current,
          levels: audioLevels(),
          visible: document.visibilityState === 'visible',
          ready: !!loaded && !!player
        };
        else throw new Error(`未知的预览指令：${message.type}`);
        reply({ ok: true, result });
      } catch (err) {
        reply({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    };
    bridge.on('vectcut-project:preview-command', handler);
    return () => {
      operationRef.current?.controller.abort(new Error('预览页面已重置'));
      bridge.removeListener('vectcut-project:preview-command', handler);
    };
  }, []);

  if (error) return <div className="project-preview-error">{error}</div>;
  if (!props) return <div className="project-preview-loading">加载剪辑工程…</div>;
  return (
    <div ref={stageRef} className="project-preview-stage">
      {stageScale > 0 ? (
        <Player
          ref={playerRef}
          component={PreviewComposition}
          inputProps={{ ...props, monitorVolume }}
          durationInFrames={durationInFrames}
          compositionWidth={props.width}
          compositionHeight={props.height}
          fps={fps}
          playbackRate={playbackRate}
          style={{ width: props.width * stageScale, height: props.height * stageScale }}
          logLevel="error"
          numberOfSharedAudioTags={24}
          controls={false}
          loop={false}
          autoPlay={false}
          clickToPlay={false}
          doubleClickToFullscreen={false}
          spaceKeyToPlayOrPause={false}
          allowFullscreen={false}
          moveToBeginningWhenEnded={false}
          errorFallback={({ error: playerError }) => <div className="project-preview-error">{playerError.message}</div>}
        />
      ) : null}
    </div>
  );
};

export default ProjectPreviewPage;