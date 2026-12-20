import React from 'react';
import { Timeline, TimelineEngine } from '@renderer/components/PreviewTimeline/ReactTimelineEditor';
import {
  buildTimelineRows,
  formatTimelineTick,
  TrackActionRender
} from '@renderer/pages/home/Inputbar/components/PinnedDraftTrackView/PinnedDraftTrackView';
import './ProjectPreviewTracks.css';

// 轨道复用草稿预览那套 Timeline：工程 JSON 的 tracks/materials 结构一致（文字 content 已是草稿那种 {text} 载荷），
// 只需把素材路径换成预览用的本地 HTTP 地址，缩略图和波形才取得到。
const toTrackScript = (project, media) => {
  if (!project) return null;
  const withMedia = (list, type) =>
    (Array.isArray(list) ? list : []).map((item) => ({
      ...item,
      ...(type ? { type } : {}),
      path: media?.[`asset-${item.id}`] || item.path
    }));
  // 代码图层在轨道面板上按「特效」行展示：行构建器只认 effect/sticker 等类型，名字取图层名。
  const codes = Array.isArray(project.materials?.codes) ? project.materials.codes : [];
  // 字幕动画图层同样按「特效」行展示，一条轨道一段，名字带上模板，轨道面板才看得到它。
  const captions = Array.isArray(project.materials?.captions) ? project.materials.captions : [];
  // 文字动画图层也是现场绘制的代码图层，轨道面板必须留一行，否则画面有字却只有一条轨道。
  const textAnimations = Array.isArray(project.materials?.textAnimations) ? project.materials.textAnimations : [];
  return {
    ...project,
    tracks: (Array.isArray(project.tracks) ? project.tracks : []).map((track) =>
      track.type === 'code' || track.type === 'caption' || track.type === 'text-animation'
        ? { ...track, type: 'effect' }
        : track
    ),
    materials: {
      ...project.materials,
      videos: withMedia(project.materials?.videos),
      audios: withMedia(project.materials?.audios, 'audio'),
      video_effects: [
        ...codes.map((item) => ({ id: item.id, name: item.name || '代码动效' })),
        ...captions.map((item) => ({ id: item.id, name: item.name || '字幕动画' })),
        ...textAnimations.map((item) => ({ id: item.id, name: item.name || '文字动画' }))
      ]
    }
  };
};

const NO_EFFECTS = {};
const GESTURES = ['gesturestart', 'gesturechange', 'gestureend'];

// 轨道对人只读：播放/seek 只走上面的进度条，AI 仍通过 MCP 控制预览。
const ProjectPreviewTracks = ({ project, media, cursor }) => {
  const engineRef = React.useRef(null);
  if (!engineRef.current) engineRef.current = new TimelineEngine();
  const surfaceRef = React.useRef(null);

  const rows = React.useMemo(() => buildTimelineRows(toTrackScript(project, media) || {}, null), [project, media]);
  const maxEnd = React.useMemo(
    () => rows.reduce((end, row) => Math.max(end, ...row.actions.map((action) => Number(action.end) || 0)), 0),
    [rows]
  );

  React.useEffect(() => {
    // isTick 才会触发 setTimeByTick，Timeline 的光标只认这条事件。
    engineRef.current.setTime(Math.max(0, Number(cursor) || 0), true);
  }, [cursor]);

  React.useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return undefined;
    // 捏合缩放只改刻度不改光标（光标按传入 scale 定位），缩放后两者会错位，所以这里直接拦掉。
    const block = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const wheel = (event) => {
      if (event.ctrlKey) block(event);
    };
    surface.addEventListener('wheel', wheel, { capture: true, passive: false });
    for (const name of GESTURES) surface.addEventListener(name, block, { capture: true, passive: false });
    return () => {
      surface.removeEventListener('wheel', wheel, { capture: true });
      for (const name of GESTURES) surface.removeEventListener(name, block, { capture: true });
    };
  }, []);

  // 短片用 1 秒刻度，长稿沿用草稿预览的 5 秒刻度，避免几秒的工程拉出半分钟空刻度。
  const scale = maxEnd > 30 ? 5 : 1;
  const scaleWidth = maxEnd > 30 ? 160 : 100;

  return (
    <div className="chat-project-tracks" ref={surfaceRef}>
      {rows.length ? (
        <div className="pinned-draft-track-view__surface chat-project-tracks__surface">
          <Timeline
            style={{ width: '100%', height: '100%' }}
            editorData={rows}
            effects={NO_EFFECTS}
            engine={engineRef.current}
            disableDrag
            autoScroll={false}
            startLeft={0}
            scale={scale}
            scaleWidth={scaleWidth}
            scaleSplitCount={4}
            minScaleCount={1}
            maxTimeSec={maxEnd > 0 ? maxEnd * 1.3 : undefined}
            getScaleRender={(tick) => <span className="pinned-draft-track-view__scale-label">{formatTimelineTick(Number(tick || 0))}</span>}
            getActionRender={(action, row) => (
              <div
                className="pinned-draft-track-view__action"
                title={`${row.name}\n${action.meterial_name}\n${formatTimelineTick(action.start)} - ${formatTimelineTick(action.end)}`}
              >
                <TrackActionRender action={action} />
              </div>
            )}
            onClickTimeArea={() => false}
          />
        </div>
      ) : (
        <div className="chat-project-tracks__empty">暂无轨道</div>
      )}
    </div>
  );
};

export default ProjectPreviewTracks;