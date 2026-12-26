import React from 'react';
import { Popover } from 'antd';
import { toMediaSrc } from '../../../shared/mediaSrc';
import { guessFileTypeFromName } from './referenceFiles';

export function isReferenceImage(file) {
  const type = file.fileType || file.type;
  return /^image\//i.test(!type || type === 'application/octet-stream' ? guessFileTypeFromName(file.name) : type);
}

export function ReferenceImage({ file, className = '' }) {
  const urls = [...new Set([
    file.localPreviewUrl, file.previewUrl, file.localThumbUrl, file.thumbnailUrl, file.url,
    toMediaSrc(file.sourcePath),
  ].filter(Boolean))];
  const [index, setIndex] = React.useState(0);
  const name = file.name || '文件';
  return (
    <div className={`chat-panel__file-ref-preview ${className}`.trim()}>
      <div className="chat-panel__file-ref-preview-title">{name}</div>
      {urls[index] ? (
        <img className="chat-panel__file-ref-preview-image" src={urls[index]} alt={name}
          style={{ objectFit: 'contain', maxHeight: 'min(420px, 50vh)', minHeight: 48 }}
          onError={() => setIndex(index + 1)} />
      ) : <div className="chat-panel__file-ref-preview--empty">暂无预览</div>}
    </div>
  );
}

// Keep the button/chip mounted and only create a Popover after the pointer settles.
export default function FileReferenceImagePreview({ children, file, renderPreview, placement = 'right', zIndex }) {
  const [state, setState] = React.useState('idle');
  const hovered = state !== 'idle';
  React.useEffect(() => {
    if (!hovered) return;
    const hide = () => setState('idle');
    const timer = window.setTimeout(() => setState('open'), 180);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, [hovered]);

  return React.cloneElement(children, {
    style: { ...children.props.style, position: 'relative' },
    onMouseEnter: () => setState('pending'),
    onMouseLeave: () => setState('idle'),
  }, children.props.children, state === 'open' && (
    <Popover
      open trigger={[]} arrow={false} placement={placement} zIndex={zIndex}
      getPopupContainer={() => document.body}
      classNames={{ root: 'chat-panel__file-ref-preview-popover' }}
      styles={{ root: { pointerEvents: 'none' } }}
      content={renderPreview(file)}
    >
      <span aria-hidden="true" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} />
    </Popover>
  ));
}
