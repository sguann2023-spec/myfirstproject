import { AudioGenerationToolBody } from '@renderer/pages/home/Messages/Tools/MessageAgentTools/AudioGenerationTool';
import { pinnedAudioToOutput } from '../pinnedAudioMetadata';
import React from 'react';
import { FileChartLine, Clapperboard, LayoutGrid, List } from 'lucide-react';
import MediaPreviewModal from '../MediaPreviewModal';
import { getArtifactFileName } from '../artifactFileTarget';
import { Empty, Image, Tooltip, Typography } from 'antd';
import DraftIcon from '../../../../public/draft_icon.svg';
import { toMediaSrc } from '../../../shared/mediaSrc.js';
import PinnedDraftTrackView from '@renderer/pages/home/Inputbar/components/PinnedDraftTrackView/PinnedDraftTrackView';
import ArtifactContextMenu from './ArtifactContextMenu';
import './ArtifactPreview.css';
import { formatDraftUpdatedAt } from '../pinnedDraftMetadata';

const { Text } = Typography;

const getCreatedAt = ({ createdAt }) => Number.isFinite(createdAt) ? createdAt : 0;
const newestFirst = (items) => [...items].sort((a, b) => getCreatedAt(b) - getCreatedAt(a));

const MediaHeader = ({ title, list, onChange }) => (
  <div className="artifact-preview__media-header">
    <h3 className="artifact-preview__section-title">{title}</h3>
    <div className="artifact-preview__view-switch" role="group" aria-label={`${title}视图`}>
      <button type="button" title="图标视图" aria-label={`${title}图标视图`} aria-pressed={!list} onClick={() => onChange(false)}>
        <LayoutGrid size={16} />
      </button>
      <button type="button" title="列表视图" aria-label={`${title}列表视图`} aria-pressed={list} onClick={() => onChange(true)}>
        <List size={16} />
      </button>
    </div>
  </div>
);

const MediaInfo = ({ item }) => {
  const name = getArtifactFileName(item);
  const time = formatDraftUpdatedAt(item.createdAt);
  return <span className="artifact-preview__item-main">
    <span className="artifact-preview__item-title" title={name}>{name}</span>
    {time && <span className="artifact-preview__item-time">{time}</span>}
  </span>;
};

const VideoItem = ({ video, list, onOpen, onContextMenu }) => {
  const [duration, setDuration] = React.useState(null);
  const src = toMediaSrc(video.videoUrl);
  React.useEffect(() => setDuration(null), [src]);
  const label = Number.isFinite(duration) && duration > 0
    ? `${String(Math.floor(duration / 60)).padStart(2, '0')}:${String(Math.floor(duration % 60)).padStart(2, '0')}` : '--:--';
  return <button type="button" className={list ? 'artifact-preview__item artifact-preview__media-row' : 'artifact-preview__video-item'}
    aria-label={`预览生成视频 ${getArtifactFileName(video)}`} onClick={onOpen} onContextMenu={onContextMenu}>
    <video src={src} muted playsInline preload="metadata"
      onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
      onDurationChange={(event) => setDuration(event.currentTarget.duration)} onError={() => setDuration(null)} />
    {list && <MediaInfo item={video} />}
    <span className="artifact-preview__video-duration">{label}</span>
  </button>;
};

const ImageList = ({ images, openContextMenu }) => {
  const [current, setCurrent] = React.useState(0);
  const [visible, setVisible] = React.useState(false);
  const sources = images.map((image) => toMediaSrc(image.imageUrl));
  return <Image.PreviewGroup items={sources} preview={{
    visible, current: Math.min(current, images.length - 1), onVisibleChange: setVisible, onChange: setCurrent
  }}>
    <div className="artifact-preview__list">
      {images.map((image, index) => (
        <button key={image.id} type="button" className="artifact-preview__item artifact-preview__media-row"
          onClick={() => { setCurrent(index); setVisible(true); }} onContextMenu={openContextMenu(image)}>
          <img src={sources[index]} alt="" />
          <MediaInfo item={image} />
        </button>
      ))}
    </div>
  </Image.PreviewGroup>;
};

// 与原 PinnedArtifactPannel 展开列表保持一致的状态归一与标题回退逻辑
const getDraftTitle = (draft, index, sessionActive) => {
  if (draft.status === 'in_progress' && sessionActive && draft.activeTitle) {
    return draft.activeTitle;
  }

  return draft.title || draft.name || draft.draftTitle || draft.draftId || draft.id || `草稿 ${index + 1}`;
};

const DraftCover = ({ cover }) => {
  const src = toMediaSrc(cover);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [src]);

  const isPlaceholder = !src || failed;
  return (
    <div className={`artifact-preview__cover ${isPlaceholder ? 'is-placeholder' : ''}`.trim()}>
      <img src={isPlaceholder ? DraftIcon : src} alt="" onError={() => setFailed(true)} />
    </div>
  );
};

// 草稿产物预览窗格：展示本轮会话生成的草稿列表，
// 点击条目展开轨道预览，导出按钮入队下载。
const ArtifactPreview = ({
  drafts = [],
  projects = [],
  audios = [],
  images = [],
  videos = [],
  documents = [],
  onOpenDocument,
  onOpenProjectPreview,
  sessionActive = false,
  sessionFulfilled = false,
  onPreviewItem,
  onDownloadItem,
  previewLoadingKey = null,
  previewErrorKey = null,
  previewErrorMessage = '',
  onSaveAs,
  onAddToChat,
  onAddDraftToChat
}) => {
  const [videoList, setVideoList] = React.useState(false);
  const [imageList, setImageList] = React.useState(false);
  const displayImages = React.useMemo(() => newestFirst(images), [images]);
  const displayVideos = React.useMemo(() => newestFirst(videos), [videos]);
  const [previewVideo, setPreviewVideo] = React.useState(null);
  React.useEffect(() => setPreviewVideo(null), [videos]);
  const [previewDraftKey, setPreviewDraftKey] = React.useState(null);
  const [contextMenu, setContextMenu] = React.useState(null);

  const openContextMenu = React.useCallback((item) => (event) => {
    if (!item || (typeof onSaveAs !== 'function' && typeof onAddToChat !== 'function')) return;
    event.preventDefault();
    setContextMenu({ visible: true, x: event.clientX, y: event.clientY, item });
  }, [onSaveAs, onAddToChat]);

  const openDraftContextMenu = React.useCallback((draft) => (event) => {
    if (!draft || (typeof onDownloadItem !== 'function' && typeof onAddDraftToChat !== 'function')) return;
    event.preventDefault();
    setContextMenu({ visible: true, x: event.clientX, y: event.clientY, item: draft, kind: 'draft' });
  }, [onDownloadItem, onAddDraftToChat]);

  const closeContextMenu = React.useCallback(() => setContextMenu(null), []);

  const displayDrafts = React.useMemo(() => newestFirst(drafts.map((draft, index) => {
    const status = draft.status === 'completed' ? 'completed' : 'in_progress';
    const normalizedStatus = sessionFulfilled && !sessionActive ? 'completed' : status;

    return {
      ...draft,
      key: draft.draftId || draft.id || `${draft.title || draft.name || 'draft'}-${index}`,
      title: getDraftTitle({ ...draft, status: normalizedStatus }, index, sessionActive),
      status: normalizedStatus,
      statusTone: normalizedStatus === 'completed' ? 'completed' : 'processing'
    };
  })), [drafts, sessionActive, sessionFulfilled]);

  const openPreviewItem = React.useCallback((draft) => {
    if (!draft) return;
    if (previewDraftKey === draft.key) {
      setPreviewDraftKey(null);
      return;
    }
    setPreviewDraftKey(draft.key);
    onPreviewItem?.(draft);
  }, [onPreviewItem, previewDraftKey]);

  const isEmpty = [drafts, projects, audios, images, videos, documents].every((items) => items.length === 0);

  return (
    <div className="artifact-preview">
      <div className={`artifact-preview__body ${isEmpty ? 'artifact-preview__body--empty' : ''}`.trim()}>
        {isEmpty && <Empty description="快来和我对话，生成第一个视频吧！" />}
        {displayDrafts.length > 0 && <h3 className="artifact-preview__section-title">草稿</h3>}
        {displayDrafts.length > 0 && (
          <div className="artifact-preview__list">
            {displayDrafts.map((draft) => (
              <div className="artifact-preview__card" key={draft.key}>
              <div
                className={`artifact-preview__item artifact-preview__item--${draft.statusTone}`.trim()}
                role="button"
                tabIndex={0}
                aria-expanded={previewDraftKey === draft.key}
                onClick={() => openPreviewItem(draft)}
                onContextMenu={openDraftContextMenu(draft)}
                onKeyDown={(event) => {
                  if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                    openPreviewItem(draft);
                  }
                }}>
                <DraftCover cover={draft.cover} />
                <div className="artifact-preview__item-main">
                  <Text className="artifact-preview__item-title" title={draft.title}>{draft.title}</Text>
                  <div className="artifact-preview__item-time">{formatDraftUpdatedAt(draft.updated_at)}</div>
                </div>
                <Tooltip title="导出到剪映里查看">
                  <button
                    type="button"
                    className="artifact-preview__export"
                    onClick={(event) => {
                      event.stopPropagation();
                      onDownloadItem?.(draft);
                    }}
                    aria-label={`导出草稿 ${draft.title}`}>
                    导出
                  </button>
                </Tooltip>
              </div>
              {previewDraftKey === draft.key && (
                <div className="artifact-preview__track">
                  {previewLoadingKey === draft.key ? (
                    <div className="artifact-preview__state">正在加载轨道预览...</div>
                  ) : previewErrorKey === draft.key ? (
                    <div className="artifact-preview__state artifact-preview__state--error" role="alert">
                      {previewErrorMessage || '轨道预览加载失败'}
                    </div>
                  ) : draft.trackPreview ? (
                    <PinnedDraftTrackView draftTitle={draft.title} preview={draft.trackPreview} />
                  ) : (
                    <div className="artifact-preview__state">暂无可预览轨道</div>
                  )}
                </div>
              )}
              </div>
            ))}
          </div>
        )}
        {projects.length > 0 && <section aria-label="剪辑工程">
          <h3 className="artifact-preview__section-title">剪辑工程</h3>
          <div className="artifact-preview__list">
            {newestFirst(projects).map((project) => {
              const title = project.name || project.projectId || '剪辑工程';
              return <div className="artifact-preview__card" key={project.id}>
                <div className="artifact-preview__item artifact-preview__item--completed">
                  <div className="artifact-preview__cover is-placeholder"><Clapperboard size={24} /></div>
                  <div className="artifact-preview__item-main">
                    <Text className="artifact-preview__item-title" title={title}>{title}</Text>
                    <div className="artifact-preview__item-time">{formatDraftUpdatedAt(project.createdAt)}</div>
                  </div>
                  <button
                    type="button"
                    className="artifact-preview__open"
                    onClick={() => onOpenProjectPreview?.(project)}
                    aria-label={`打开剪辑工程预览 ${title}`}>
                    打开
                  </button>
                </div>
              </div>;
            })}
          </div>
        </section>}
        {videos.length > 0 && <section aria-label="视频">
          <MediaHeader title="视频" list={videoList} onChange={setVideoList} />
          <div className={videoList ? 'artifact-preview__list' : 'artifact-preview__video-grid'}>
            {displayVideos.map((video) => <VideoItem key={`${video.runtimeSessionId}:${video.id}`} video={video}
              list={videoList} onOpen={() => setPreviewVideo(video)} onContextMenu={openContextMenu(video)} />)}
          </div>
        </section>}
        <MediaPreviewModal src={previewVideo ? toMediaSrc(previewVideo.videoUrl) : ''} kind="video" name="生成视频" onClose={() => setPreviewVideo(null)} />
        {images.length > 0 && <section aria-label="图片" className="artifact-preview__image-section">
          <MediaHeader title="图片" list={imageList} onChange={setImageList} />
          {imageList ? <ImageList images={displayImages} openContextMenu={openContextMenu} /> : (
            <Image.PreviewGroup>
              <div className="artifact-preview__image-grid">
                {displayImages.map((image, index) => <Image
                  key={image.id}
                  src={toMediaSrc(image.imageUrl)}
                  alt={`生成图片 ${index + 1}`}
                  onContextMenu={openContextMenu(image)}
                />)}
              </div>
            </Image.PreviewGroup>
          )}
        </section>}
        {audios.length > 0 && <section aria-label="音频" className="artifact-preview__audio-section">
          <h3 className="artifact-preview__section-title">音频</h3>
          <div className="artifact-preview__list">
            {newestFirst(audios).map((audio) => <div className="artifact-preview__card" key={audio.id} onContextMenu={openContextMenu(audio)}>
              <AudioGenerationToolBody output={pinnedAudioToOutput(audio)} title={audio.text} isRunning={false} compact />
            </div>)}
          </div>
        </section>}
        {documents.length > 0 && <section aria-label="文档">
          <h3 className="artifact-preview__section-title">文档</h3>
          <div className="artifact-preview__list">{newestFirst(documents).map((item) => <div className="artifact-preview__card" key={item.id} onContextMenu={openContextMenu(item)}>
            <div className="artifact-preview__item">
              <div className="artifact-preview__cover is-placeholder"><FileChartLine size={28} strokeWidth={1} /></div>
              <div className="artifact-preview__item-main">
                <Text className="artifact-preview__item-title" title={item.name || item.filePath?.split('/').pop()}>{item.name || item.filePath?.split('/').pop()}</Text>
                <div className="artifact-preview__item-time">{formatDraftUpdatedAt(item.createdAt)}</div>
              </div>
              <button type="button" className="artifact-preview__export" onClick={() => onOpenDocument?.(item)}>打开</button>
            </div>
          </div>)}</div>
        </section>}
      </div>
      <ArtifactContextMenu
        state={contextMenu}
        onClose={closeContextMenu}
        onSaveAs={onSaveAs}
        onExport={onDownloadItem}
        onAddToChat={contextMenu?.kind === 'draft' ? onAddDraftToChat : onAddToChat}
      />
    </div>
  );
};

export default ArtifactPreview;
