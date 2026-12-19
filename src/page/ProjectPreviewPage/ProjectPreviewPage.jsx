import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Player } from '@remotion/player';
import { Internals } from 'remotion';
import { ProjectVideo, segmentFrameWindow } from '../../main/mcpServers/vectcut-project/remotion';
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
const videoPresented = (el, epoch) => !('requestVideoFrameCallback' in el)
  || (el.__vectcutPresentedAt ?? -1) > epoch;

// 成功和失败都留现场：失败时只有主进程一句报错不够定位，视频层状态必须随报错一起留下。
const recordSettleDebug = ({ videos = [], ...entry }) => {
  const debug = (window.__vectcutSettleDebug ??= []);
  debug.push({
    ...entry,
    visibility: document.visibilityState,
    videos: videos.map(el => ({
      currentTime: el.currentTime,
      readyState: el.readyState,
      seeking: el.seeking,
      mediaTime: el.__vectcutPresentedTime ?? null,
      presentedAt: el.__vectcutPresentedAt ?? null
    }))
  });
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

/** 等 Player 的帧号、字体、媒体元素和代码图层都真的到位，截图才不会拍到黑帧或上一次 seek 的画面。 */
const waitSettled = async (player, frame, { epoch, expectedVideos, frameTime }) => {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  await document.fonts.ready;
  let videos = [];
  for (;;) {
    const media = [...(player.getContainerNode()?.querySelectorAll('video, audio') ?? [])].filter(el => !isHidden(el));
    const seeking = media.some(el => el.seeking);
    const loaded = media.every(el => el.readyState >= 2);
    media.forEach(el => { if (el.tagName === 'VIDEO') trackPresented(el); });
    videos = media.filter(el => el.tagName === 'VIDEO');
    // 空数组的 every 恒真：视频元素还没挂载时必须继续等，否则截到没有视频层的黑底。
    const presented = videos.length >= expectedVideos && videos.every(el => videoPresented(el, epoch));
    // seek 的呈现可能早于 rVFC 注册：paused 视频之后不再产新帧，回调永远不来。
    // currentTime 已停在目标帧且解码就绪时，短暂等待后承认呈现，不让截图干等 8 秒。
    const positioned = videos.length >= expectedVideos && videos.every(el => Math.abs(el.currentTime - frameTime) < 0.06);
    const missedPresentation = !presented && positioned && (epoch === -1 || performance.now() - epoch > 250);
    const codeReady = (window.__vectcutCodeLoads || []).every(entry => entry.done);
    const captionReady = (window.__vectcutCaptionLoads || []).every(entry => entry.done);
    const fontsReady = !!window.__vectcutProjectFontGate?.done;
    if (!seeking && loaded && (presented || missedPresentation) && codeReady && captionReady && fontsReady && player.getCurrentFrame() === frame) break;
    if (Date.now() > deadline) {
      const fail = (reason) => {
        recordSettleDebug({ reason, frame, expectedVideos, epoch, playerFrame: player.getCurrentFrame(), videos });
        throw new Error(reason);
      };
      if (seeking) fail('预览素材 seek 超时');
      if (!fontsReady) fail('预览字体加载超时');
      if (!captionReady) fail('字幕动画字体加载超时');
      if (videos.length < expectedVideos) fail('预览视频层未挂载');
      if (!presented) {
        // 整窗被遮挡时合成器停帧，rVFC 永远不回调；报遮挡让主进程把窗口救到前台再重试。
        if (document.visibilityState !== 'visible') fail('预览窗口被遮挡，画面停帧');
        // mediaTime 已对齐说明帧其实呈现过（遮挡刚发生），放行而不是干等报错。
        // rVFC 注册晚于 seek 呈现时 paused 视频不再有新帧：currentTime 已停在目标帧也算到位。
        const aligned = videos.every(el => Math.abs((el.__vectcutPresentedTime ?? -1) - el.currentTime) < 0.06
          || Math.abs(el.currentTime - frameTime) < 0.06);
        if (!aligned) fail('预览视频帧未呈现');
      }
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  await Promise.all([
    ...(window.__vectcutCodeLoads || []).map(entry => entry.promise),
    ...(window.__vectcutCaptionLoads || []).map(entry => entry.promise),
    window.__vectcutProjectFontGate?.promise
  ]);
  await nextPaint();
  recordSettleDebug({ frame, expectedVideos, videos });
};

const ProjectPreviewPage = () => {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [playbackRate, setPlaybackRate] = useState(1);
  const [monitorVolume, setMonitorVolume] = useState(1);
  const playerRef = useRef(null);
  const recordingRef = useRef(null);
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
        setPreview(next);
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

  // project.json 由 MCP 毫秒级改写，窗口按 mtime 轮询跟进，不做人工刷新入口。
  useEffect(() => {
    let active = true;
    const timer = setInterval(() => {
      invoke('vectcut-project:preview-revision').then(revision => {
        if (active && preview && revision !== preview.revision) return load();
        return undefined;
      }).catch(() => undefined);
    }, 400);
    return () => { active = false; clearInterval(timer); };
  }, [preview, load]);

  const frameAt = useCallback((time) => Math.min(durationInFrames - 1, Math.max(0, Math.round(time * fps))), [durationInFrames, fps]);

  // 该时刻应挂载的视频层数量：waitSettled 用它堵住「视频元素还没挂载、空检查恒真」的黑帧窗口。
  // 必须按合成实际画的那一帧的窗口数，否则拼接处会多等一层不存在的视频，或少等一层真在加载的视频。
  const expectedVideosAt = useCallback((time) => {
    if (!props) return 0;
    const frame = frameAt(time);
    const videoIds = new Set(props.project.materials.videos.filter(item => item.type === 'video').map(item => item.id));
    return props.project.tracks.reduce((count, track) => count + track.segments.filter(segment => {
      if (!videoIds.has(segment.material_id) || !props.assets[segment.material_id]) return false;
      const { from, durationInFrames } = segmentFrameWindow(segment, fps);
      return frame >= from && frame < from + durationInFrames;
    }).length, 0);
  }, [props, frameAt, fps]);

  const settleAt = useCallback(async (time) => {
    const player = playerRef.current;
    if (!player) throw new Error('预览播放器尚未就绪');
    player.pause();
    const frame = frameAt(time);
    // 同帧 seek 不会触发新的呈现回调，epoch 取 -1 承认既有呈现；真实 seek 才要求其后有新帧呈现。
    const epoch = player.getCurrentFrame() === frame ? -1 : performance.now();
    player.seekTo(frame);
    await waitSettled(player, frame, { epoch, expectedVideos: expectedVideosAt(time), frameTime: time });
    return frame;
  }, [frameAt, expectedVideosAt]);

  const playUntil = useCallback((to, timeoutMs) => new Promise((resolve, reject) => {
    const player = playerRef.current;
    const target = frameAt(to);
    const cleanup = () => {
      clearTimeout(timer);
      player.removeEventListener('frameupdate', onFrame);
      player.removeEventListener('ended', onEnded);
    };
    const onFrame = ({ detail }) => {
      if (detail.frame < target) return;
      cleanup();
      player.pause();
      resolve();
    };
    const onEnded = () => { cleanup(); resolve(); };
    const timer = setTimeout(() => {
      cleanup();
      player.pause();
      reject(new Error('预览播放超时'));
    }, timeoutMs);
    player.addEventListener('frameupdate', onFrame);
    player.addEventListener('ended', onEnded);
    player.play();
  }), [frameAt]);

  const record = useCallback(async ({ from, to, fps: recordFps, rate: recordRate }) => {
    if (recordingRef.current) throw new Error('已有录屏在进行中');
    const audioContext = sharedAudio?.audioContext;
    const masterGain = sharedAudio?.gainNode;
    if (!audioContext || !masterGain) throw new Error('预览音频尚未就绪，无法录到声音');
    // 录屏倍速由指令给定（默认 1×），人工预览选中的倍速不参与；录完恢复原值。
    const previousRate = rateRef.current;
    const previousVolume = volumeRef.current;
    const rate = applyRate(recordRate ?? 1);
    applyVolume(1);
    await nextPaint();
    await settleAt(from);
    // 主进程把 getDisplayMedia 锁定到本窗口这一帧，录不到桌面，也不带标题栏。
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: recordFps }, audio: false });
    const mixdown = audioContext.createMediaStreamDestination();
    masterGain.connect(mixdown);
    for (const track of mixdown.stream.getAudioTracks()) stream.addTrack(track);
    const mimeType = recorderMimeType();
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recordingRef.current = recorder;
    try {
      recorder.start(200);
      await playUntil(to, Math.max(10_000, ((to - from) * 1000) / rate + 15_000));
      // 末尾多留一帧的时间，避免最后一帧还没进编码器就停止。
      await new Promise(resolve => setTimeout(resolve, 120));
      recorder.stop();
      await stopped;
      const blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: blob.type };
    } finally {
      if (recorder.state !== 'inactive') recorder.stop();
      recordingRef.current = null;
      masterGain.disconnect(mixdown);
      stream.getTracks().forEach(track => track.stop());
      applyRate(previousRate);
      applyVolume(previousVolume);
    }
  }, [playUntil, settleAt, applyRate, applyVolume]);

  // 指令监听只注册一次：重复注册会让上一次 props 为空的旧监听先回 ready:false，主进程永远等不到就绪。
  const commandContext = useRef(null);
  commandContext.current = { settleAt, record, fps, duration, props, applyRate, applyVolume };

  useEffect(() => {
    const bridge = ipc();
    if (!bridge) return undefined;
    // 热更新/刷新重挂载本页后，主进程在途指令等不到回执；上报重置让它立即中断并重试。
    bridge.send('vectcut-project:preview-reset');
    const handler = async (_event, message) => {
      const { settleAt: seek, record: capture, fps: rate, duration: total, props: loaded, applyRate: setRate, applyVolume: setVolume } = commandContext.current;
      const reply = (payload) => bridge.send('vectcut-project:preview-reply', { id: message.id, ...payload });
      try {
        const player = playerRef.current;
        let result;
        if (message.type === 'seek') result = { frame: await seek(message.time) };
        else if (message.type === 'record') result = await capture(message);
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
    return () => bridge.removeListener('vectcut-project:preview-command', handler);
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