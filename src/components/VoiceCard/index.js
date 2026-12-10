import React from 'react';
import { Check } from 'lucide-react';
import './index.css';
import VoiceCircularVisualizer from '../VoiceCircularVisualizer';
import VoiceDetail from '../VoiceDetail';

const PREVIEW_GRADIENT_COLORS = ['#fc88af', '#3bffaf', '#3f9dff'];

const getVoiceCardCompareShape = (props = {}) => ({
  rowKey: String(props?.rowKey || '').trim(),
  globalVoiceId: String(props?.item?.global_voice_id || '').trim(),
  title: String(props?.item?.title || '').trim(),
  personaTags: String(props?.item?.voice_persona_tags || '').trim(),
  avatarUrl: String(props?.item?.avatar_url || '').trim(),
  previewUrl: String(props?.item?.try_listen_url || '').trim(),
  provider: String(props?.item?.price_provider || props?.item?.providers || props?.item?.provider || '').trim(),
  priceText: String(props?.item?.price_text || props?.item?.price || '').trim(),
  priceModel: String(props?.item?.price_model || '').trim(),
  showPrice: props?.showPrice !== false,
  favorited: Boolean(props?.item?.favorited),
  isSelected: Boolean(props?.isSelected),
  isPlaying: Boolean(props?.isPlaying),
  favoriteLoading: Boolean(props?.favoriteLoading),
  highlightMember: Boolean(props?.highlightMember),
  showDelete: Boolean(props?.showDelete),
  deleteDisabled: Boolean(props?.deleteDisabled),
});

const VoiceCard = ({
  item,
  isSelected = false,
  isPlaying = false,
  favoriteLoading = false,
  highlightMember = false,
  showDelete = false,
  deleteDisabled = false,
  showPrice = true,
  onPreviewToggle,
  onPreviewEnd,
  onDelete,
  onToggleFavorite,
}) => {
  const title = item?.title || item?.global_voice_id || '未命名音色';
  const previewUrl = item?.try_listen_url;
  const [previewLoading, setPreviewLoading] = React.useState(false);

  const previewEndRef = React.useRef({ onPreviewEnd, voiceId: item?.global_voice_id });
  previewEndRef.current = { onPreviewEnd, voiceId: item?.global_voice_id };

  React.useEffect(() => {
    setPreviewLoading(Boolean(isPlaying && previewUrl));
  }, [isPlaying, previewUrl]);

  const handlePreviewPlaying = React.useCallback(() => setPreviewLoading(false), []);
  const handlePreviewFinished = React.useCallback(() => {
    setPreviewLoading(false);
    const { onPreviewEnd: notifyEnd, voiceId } = previewEndRef.current;
    notifyEnd?.(voiceId);
  }, []);

  const stopPreviewEvent = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const handlePreviewClick = (event) => {
    stopPreviewEvent(event);

    if (!previewUrl) return;
    onPreviewToggle?.(item);
  };

  const previewActionLabel = isPlaying ? '暂停试听' : '试听';

  return (
    <div className={`voice-card ${isSelected ? 'voice-card--selected' : ''}`}>
      <button
        type="button"
        className="voice-card__avatar-wrap"
        aria-label={`${previewActionLabel}${title}`}
        title={previewActionLabel}
        disabled={!previewUrl}
        onMouseDown={stopPreviewEvent}
        onClick={handlePreviewClick}
      >
        {isPlaying && previewUrl ? (
          <div className="voice-card__wave-line">
            <VoiceCircularVisualizer
              audioUrl={previewUrl}
              width={40}
              height={40}
              backgroundColor="rgba(0, 0, 0, 0)"
              gradientColors={PREVIEW_GRADIENT_COLORS}
              barWidth={1}
              fftSize={128}
              smoothingTimeConstant={0.65}
              animationSpeed={1}
              onPlaying={handlePreviewPlaying}
              onAudioEnd={handlePreviewFinished}
              onError={handlePreviewFinished}
            />
          </div>
        ) : null}
        {item?.avatar_url ? (
          <img className="voice-card__avatar" src={item.avatar_url} alt="" aria-hidden="true" />
        ) : (
          <div className="voice-card__avatar voice-card__avatar--placeholder">
            {String(title).slice(0, 1)}
          </div>
        )}
        {previewUrl ? (
          <span
            className={`voice-card__preview ${isPlaying ? 'voice-card__preview--active' : ''}`}
            aria-hidden="true"
          >
            {isPlaying ? (
              previewLoading ? (
                <span className="voice-card__preview-spinner" aria-hidden="true" />
              ) : (
                <span className="voice-card__preview-pause" aria-hidden="true" />
              )
            ) : (
              <span className="voice-card__preview-icon" aria-hidden="true" />
            )}
          </span>
        ) : null}
      </button>
      <VoiceDetail
        title={title}
        tags={item?.voice_persona_tags}
        provider={item?.price_provider || item?.providers || item?.provider}
        globalVoiceId={item?.global_voice_id}
        priceText={item?.price_text || item?.price}
        priceModel={item?.price_model}
        showPrice={showPrice}
        highlightMember={highlightMember}
        showDelete={showDelete}
        deleteDisabled={deleteDisabled}
        favorited={Boolean(item?.favorited)}
        favoriteDisabled={favoriteLoading}
        onDelete={typeof onDelete === 'function' ? () => onDelete(item) : undefined}
        onToggleFavorite={
          typeof onToggleFavorite === 'function' ? () => onToggleFavorite(item) : undefined
        }
      />
      {isSelected ? <Check className="voice-card__check" size={14} strokeWidth={2.5} aria-hidden="true" /> : null}
    </div>
  );
};
const areVoiceCardPropsEqual = (prevProps, nextProps) => {
  const prevShape = getVoiceCardCompareShape(prevProps);
  const nextShape = getVoiceCardCompareShape(nextProps);

  return Object.keys(prevShape).every((key) => prevShape[key] === nextShape[key]);
};

export default React.memo(VoiceCard, areVoiceCardPropsEqual);
