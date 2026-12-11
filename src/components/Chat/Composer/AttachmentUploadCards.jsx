import React from 'react';
import { Plus } from 'lucide-react';
import { Tooltip } from 'antd';
import MaterialSourceMenu from './MaterialSourceMenu';
import './AttachmentUploadCards.css';

export default function AttachmentUploadCards({ onSelect, onSelectFolder, onDropFiles, disabled = false }) {
  const [dragPurpose, setDragPurpose] = React.useState('');
  const getDropHandlers = (purpose) => ({
    onDragEnter: (event) => {
      if (disabled || !Array.from(event.dataTransfer?.types || []).includes('Files')) return;
      event.preventDefault();
      setDragPurpose(purpose);
    },
    onDragOver: (event) => {
      if (disabled || !Array.from(event.dataTransfer?.types || []).includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragPurpose(purpose);
    },
    onDragLeave: (event) => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setDragPurpose('');
    },
    onDrop: (event) => {
      if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
      event.preventDefault();
      // The input container also accepts drops; do not enqueue this batch twice.
      event.stopPropagation();
      setDragPurpose('');
      const files = Array.from(event.dataTransfer?.files || []).filter(Boolean);
      if (!disabled) onDropFiles?.(files, purpose);
    },
  });

  return (
    <div className="chat-panel__attachment-upload-cards">
      <Tooltip title="添加参考视频，自动模仿视频风格" placement="top">
        <button
          type="button"
          className={`chat-panel__attachment-upload-cards__card chat-panel__attachment-upload-cards__card--reference${!disabled && dragPurpose === 'reference' ? ' chat-panel__attachment-upload-cards__card--drag-active' : ''}`}
          aria-label="上传参考"
          disabled={disabled}
          onClick={() => onSelect?.('reference')}
          {...getDropHandlers('reference')}
        >
          <Plus size={20} strokeWidth={2} color="#9c9d9e" aria-hidden="true" focusable="false" />
          <span>参考</span>
        </button>
      </Tooltip>
      <MaterialSourceMenu onSelectFile={() => onSelect?.('material')} onSelectFolder={onSelectFolder} disabled={disabled}>
        <Tooltip title="添加素材文件或文件夹，开始剪辑" placement="top">
          <button
            type="button"
            className={`chat-panel__attachment-upload-cards__card chat-panel__attachment-upload-cards__card--material${!disabled && dragPurpose === 'material' ? ' chat-panel__attachment-upload-cards__card--drag-active' : ''}`}
            aria-label="上传素材"
            disabled={disabled}
            onClick={onSelectFolder ? undefined : () => onSelect?.('material')}
            {...getDropHandlers('material')}
          >
            <Plus size={20} strokeWidth={2} color="#9c9d9e" aria-hidden="true" focusable="false" />
            <span>素材</span>
          </button>
        </Tooltip>
      </MaterialSourceMenu>
    </div>
  );
}
