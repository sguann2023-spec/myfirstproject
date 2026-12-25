import React from 'react';
import { Image } from 'antd';
import { Semaphore } from 'async-mutex';
import { Eye, ImageIcon } from 'lucide-react';
import { Provider, useSelector } from 'react-redux';
import { useTranslation } from 'react-i18next';
import '@renderer/assets/styles/index.css';
import MessageBlockRenderer from '@renderer/pages/home/Messages/Blocks';
import { MessageBlockStatus, MessageBlockType } from '@renderer/types/newMessage';
import appStore from '../../../../renderer/src/store';
import { upsertManyBlocks } from '../../../../renderer/src/store/messageBlock';
import Markdown from '../Markdown/Markdown';
import './MessageContent.css';
import { shouldSuppressCancelledTurnError } from '../../../../shared/chatError';
import { toMediaSrc } from '../../../../shared/mediaSrc.js';
import { formatProcessedDuration } from '@shared/processedDuration';
const isCancelledTurn = (message) => Boolean(message?.aborted)
  || ['cancelled', 'aborted', 'interrupted'].includes(String(message?.status || '').toLowerCase());
const visibleTurnError = (message) => shouldSuppressCancelledTurnError(message?.error, isCancelledTurn(message))
  ? null : message?.error;

const IMAGE_TILE_SIZE = 120;
const IMAGE_THUMBNAIL_SIZE = IMAGE_TILE_SIZE * 2;
const thumbnailSlots = new Semaphore(2);
const thumbnailCache = new WeakMap();

const createImageThumbnail = async (src) => {
  const image = new window.Image();
  image.src = src;
  await image.decode();
  const size = Math.min(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(size, IMAGE_THUMBNAIL_SIZE);
  canvas.getContext('2d').drawImage(image,
    (image.naturalWidth - size) / 2, (image.naturalHeight - size) / 2, size, size,
    0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/webp', 0.82);
};

const UserImageAttachmentTile = ({ attachment, src, thumbnailSrc, name, label, onClick }) => {
  const tileRef = React.useRef(null);
  const [generated, setGenerated] = React.useState(null);
  const [failedSrc, setFailedSrc] = React.useState('');
  const needsThumbnail = !thumbnailSrc && /^(data:|blob:|file:)/i.test(src);

  React.useEffect(() => {
    if (!needsThumbnail || thumbnailCache.has(attachment)) return;
    const tile = tileRef.current;
    let active = true;
    let observer;
    const load = () => {
      thumbnailSlots.runExclusive(async () => {
        if (!active) return;
        const thumbnail = thumbnailCache.get(attachment) || await createImageThumbnail(src);
        thumbnailCache.set(attachment, thumbnail);
        if (active) setGenerated({ src, thumbnail });
      }).catch(() => {
        if (active) setGenerated({ src, thumbnail: src });
      });
    };
    if (typeof IntersectionObserver === 'undefined') {
      load();
    } else {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        load();
      }, { rootMargin: '160px' });
      observer.observe(tile);
    }
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [attachment, needsThumbnail, src]);

  const displaySrc = needsThumbnail
    ? (thumbnailCache.get(attachment) || (generated?.src === src ? generated.thumbnail : ''))
    : (thumbnailSrc || src);
  return (
    <button type="button" ref={tileRef} className="chat-message-user-attachment" aria-label={`${label}: ${name}`} onClick={onClick}>
      {displaySrc && failedSrc !== displaySrc ? (
        <img className="chat-message-user-attachment__image" src={displaySrc} alt="" width={IMAGE_TILE_SIZE} height={IMAGE_TILE_SIZE}
          loading="lazy" decoding="async" onError={() => setFailedSrc(displaySrc)} />
      ) : <ImageIcon aria-hidden="true" size={22} />}
      <span className="chat-message-user-attachment__mask" aria-hidden="true"><Eye size={16} />{label}</span>
    </button>
  );
};

const UserImageAttachments = React.memo(({ attachments }) => {
  const { t } = useTranslation();
  const [current, setCurrent] = React.useState(0);
  const [visible, setVisible] = React.useState(false);
  const images = React.useMemo(() => (Array.isArray(attachments) ? attachments : []).flatMap((attachment, index) => {
    if (!String(attachment?.fileType || '').toLowerCase().startsWith('image/')) return [];
    const src = toMediaSrc(attachment.previewUrl || attachment.url || attachment.thumbnailUrl);
    if (!src) return [];
    const thumbnailSrc = attachment.thumbnailUrl === attachment.previewUrl || attachment.thumbnailUrl === attachment.url
      ? '' : toMediaSrc(attachment.thumbnailUrl);
    return [{ attachment, src, thumbnailSrc: thumbnailSrc === src ? '' : thumbnailSrc, name: attachment.name || `图片 ${index + 1}` }];
  }), [attachments]);
  const previewItems = React.useMemo(() => images.map(({ src }) => src), [images]);
  if (images.length === 0) return null;
  const label = t('common.preview', { defaultValue: '预览' });
  return (
    <Image.PreviewGroup items={previewItems} preview={{
      visible,
      current: Math.min(current, images.length - 1),
      onVisibleChange: setVisible,
      onChange: setCurrent,
      destroyOnClose: true,
      imageRender: (image, { current: index }) => React.cloneElement(image, { alt: images[index]?.name }),
    }}>
      <div className="chat-message-user-attachments" aria-label="图片附件">
        {images.map(({ attachment, src, thumbnailSrc, name }, index) => (
          <UserImageAttachmentTile key={attachment.uid || `${name}-${index}`} attachment={attachment} src={src} thumbnailSrc={thumbnailSrc}
            name={name} label={label} onClick={() => { setCurrent(index); setVisible(true); }} />
        ))}
      </div>
    </Image.PreviewGroup>
  );
});

const normalizeBlockType = (value) => {
  const type = String(value || '').toLowerCase();
  switch (type) {
    case 'main_text':
      return MessageBlockType.MAIN_TEXT;
    case 'thinking':
      return MessageBlockType.THINKING;
    case 'translation':
      return MessageBlockType.TRANSLATION;
    case 'code':
      return MessageBlockType.CODE;
    case 'image':
      return MessageBlockType.IMAGE;
    case 'tool':
      return MessageBlockType.TOOL;
    case 'file':
      return MessageBlockType.FILE;
    case 'error':
      return MessageBlockType.ERROR;
    case 'citation':
      return MessageBlockType.CITATION;
    case 'video':
      return MessageBlockType.VIDEO;
    case 'compact':
      return MessageBlockType.COMPACT;
    default:
      return MessageBlockType.UNKNOWN;
  }
};

const normalizeBlockStatus = (value, { isLoading = false, blockType = MessageBlockType.UNKNOWN } = {}) => {
  const status = String(value || '').toLowerCase();
  if (!status) {
    if (blockType === MessageBlockType.ERROR) return MessageBlockStatus.ERROR;
    return isLoading ? MessageBlockStatus.STREAMING : MessageBlockStatus.SUCCESS;
  }
  if (status === 'pending') return MessageBlockStatus.PENDING;
  if (status === 'processing') return MessageBlockStatus.PROCESSING;
  if (status === 'streaming' || status === 'running' || status === 'invoking') return MessageBlockStatus.STREAMING;
  if (['paused', 'cancelled', 'canceled', 'aborted', 'interrupted'].includes(status)) return MessageBlockStatus.PAUSED;
  if (status === 'error' || status === 'failed') return MessageBlockStatus.ERROR;
  return MessageBlockStatus.SUCCESS;
};

const buildAssistantMessageStatus = ({ message, isLoading, entities, blockIds }) => {
  if (visibleTurnError(message)) return 'error';
  if (isCancelledTurn(message) || message?.status === 'paused') return 'paused';
  if (['error', 'failed'].includes(message?.status)) return 'error';
  // A finalized turn must not be reopened by stale blocks or session loading.
  if (message?.status === 'success') return 'success';
  if (isLoading) return 'processing';
  // History can contain an in-flight snapshot after a crash. Without a live
  // stream, it is interrupted, not evidence of successful completion.
  if (['pending', 'processing', 'streaming', 'searching', 'running'].includes(message?.status)) return 'paused';
  const hasActiveBlock = blockIds.some((id) => {
    const status = entities[id]?.status;
    return (
      status === MessageBlockStatus.PENDING
      || status === MessageBlockStatus.PROCESSING
      || status === MessageBlockStatus.STREAMING
    );
  });
  return hasActiveBlock ? 'processing' : 'success';
};

const isActiveBlockStatus = (status) => (
  status === MessageBlockStatus.PENDING
  || status === MessageBlockStatus.PROCESSING
  || status === MessageBlockStatus.STREAMING
);

const InterruptedNotice = ({ visible, startedAt, endedAt }) => {
  if (!visible) return null;
  const processedText = formatProcessedDuration(startedAt, endedAt);
  return (
    <div className="chat-message-interrupted">
      {processedText ? `用户已取消 · 已处理 ${processedText}` : '用户已取消'}
    </div>
  );
};

export const buildAssistantBlockState = ({ message, isLoading }) => {
  const messageId = String(message?.id || `assistant-${Date.now()}`);
  const createdAt = new Date().toISOString();
  const sourceBlocks = Array.isArray(message?.blocks) ? message.blocks : [];
  const entities = {};
  const blockIds = [];

  sourceBlocks.forEach((rawBlock, index) => {
    if (!rawBlock || typeof rawBlock !== 'object') return;
    const id = String(rawBlock?.id || `${messageId}-block-${index}`);
    const type = normalizeBlockType(rawBlock?.type);
    if (type === MessageBlockType.ERROR && shouldSuppressCancelledTurnError(rawBlock.error, isCancelledTurn(message))) return;
    entities[id] = {
      ...rawBlock,
      id,
      messageId: String(rawBlock?.messageId || messageId),
      type,
      status: normalizeBlockStatus(rawBlock?.status, {
        isLoading,
        blockType: type
      }),
      createdAt: String(rawBlock?.createdAt || createdAt),
      updatedAt: rawBlock?.updatedAt ? String(rawBlock.updatedAt) : undefined
    };
    blockIds.push(id);
  });

  if (blockIds.length === 0) {
    const content = String(message?.content || '').trim();
    if (content) {
      const mainId = `${messageId}-main`;
      entities[mainId] = {
        id: mainId,
        messageId,
        type: MessageBlockType.MAIN_TEXT,
        status: MessageBlockStatus.SUCCESS,
        content,
        createdAt
      };
      blockIds.push(mainId);
    }
  }

  const hasErrorBlock = blockIds.some((id) => entities[id]?.type === MessageBlockType.ERROR);
  if (visibleTurnError(message) && !hasErrorBlock) {
    const errorId = `${messageId}-error`;
    entities[errorId] = {
      id: errorId,
      messageId,
      type: MessageBlockType.ERROR,
      status: MessageBlockStatus.ERROR,
      error: message.error,
      createdAt
    };
    blockIds.push(errorId);
  }

  if (isLoading) {
    const loadingId = `${messageId}-placeholder`;
    const loadingLabel = String(message?.retryStatusText || '').trim();
    entities[loadingId] = {
      id: loadingId,
      messageId,
      type: MessageBlockType.UNKNOWN,
      status: MessageBlockStatus.PROCESSING,
      createdAt,
      metadata: loadingLabel
        ? {
          loadingLabel
        }
        : undefined
    };
    blockIds.push(loadingId);
  }

  return {
    entities,
    blockIds
  };
};

const LiveAssistantMessageContent = ({ fallbackMessage, storeAssistantMessageId, isLoading = false }) => {
  const storeMessage = useSelector((state) => state?.messages?.entities?.[storeAssistantMessageId] || null);
  const storeBlockEntities = useSelector((state) => state?.messageBlocks?.entities || {});
  const fallbackAssistantState = React.useMemo(
    () => buildAssistantBlockState({ message: fallbackMessage, isLoading }),
    [fallbackMessage, isLoading]
  );
  const fallbackAssistantStatus = React.useMemo(
    () => buildAssistantMessageStatus({
      message: fallbackMessage,
      isLoading,
      entities: fallbackAssistantState.entities,
      blockIds: fallbackAssistantState.blockIds
    }),
    [fallbackMessage, isLoading, fallbackAssistantState]
  );
  const fallbackAssistantCreatedAt = React.useMemo(
    () => String(fallbackMessage?.createdAt || new Date().toISOString()),
    [fallbackMessage?.id, fallbackMessage?.createdAt]
  );
  const hasActiveStoreBlock = React.useMemo(
    () => (Array.isArray(storeMessage?.blocks) ? storeMessage.blocks : [])
      .some((id) => isActiveBlockStatus(storeBlockEntities[id]?.status)),
    [storeMessage?.blocks, storeBlockEntities]
  );
  const shouldUseTerminalFallback = Boolean(
    storeMessage
    && !isLoading
    && fallbackAssistantStatus !== 'processing'
    && hasActiveStoreBlock
  );
  const hasStaleStoreStatus = !isLoading
    && fallbackAssistantStatus !== 'processing'
    && ['pending', 'processing', 'streaming', 'searching', 'running'].includes(storeMessage?.status);

  React.useEffect(() => {
    const fallbackBlocks = fallbackAssistantState.blockIds
      .map((id) => fallbackAssistantState.entities[id])
      .filter(Boolean);
    if (fallbackBlocks.length === 0) return;
    if (!storeMessage || shouldUseTerminalFallback) {
      appStore.dispatch(upsertManyBlocks(fallbackBlocks));
      return;
    }
    // 有 storeMessage 时，仍需把 UNKNOWN 占位块与 ERROR 兜底块塞进 Redux，避免流失败后 UI 空白
    const extraBlocks = fallbackBlocks.filter(
      (block) => block?.type === MessageBlockType.UNKNOWN || block?.type === MessageBlockType.ERROR
    );
    if (extraBlocks.length > 0) {
      appStore.dispatch(upsertManyBlocks(extraBlocks));
    }
  }, [storeMessage, fallbackAssistantState, shouldUseTerminalFallback]);

  const resolvedMessage = storeMessage
    ? {
      ...storeMessage,
      // Stream setup happens after preparation; keep timing from the original submit.
      createdAt: String(fallbackMessage?.createdAt || storeMessage.createdAt || fallbackAssistantCreatedAt),
      status: isCancelledTurn(fallbackMessage) || isCancelledTurn(storeMessage)
        ? 'success'
        : isLoading || shouldUseTerminalFallback || hasStaleStoreStatus
        ? fallbackAssistantStatus
        : (storeMessage?.status || fallbackAssistantStatus),
      blocks: shouldUseTerminalFallback ? fallbackAssistantState.blockIds : storeMessage?.blocks,
      error: fallbackMessage?.error || storeMessage?.error || null,
      aborted: isCancelledTurn(fallbackMessage) || isCancelledTurn(storeMessage),
      retryStatusText: fallbackMessage?.retryStatusText || storeMessage?.retryStatusText || ''
    }
    : {
      id: String(fallbackMessage?.id || storeAssistantMessageId || ''),
      role: 'assistant',
      assistantId: '',
      topicId: '',
      status: fallbackAssistantStatus,
      blocks: fallbackAssistantState.blockIds,
      error: visibleTurnError(fallbackMessage) || null,
      aborted: isCancelledTurn(fallbackMessage),
      createdAt: fallbackAssistantCreatedAt,
      updatedAt: fallbackMessage?.updatedAt ? String(fallbackMessage.updatedAt) : undefined,
      retryStatusText: fallbackMessage?.retryStatusText || ''
    };
  const blocks = React.useMemo(() => {
    const resolvedBlockIds = Array.isArray(resolvedMessage?.blocks) ? resolvedMessage.blocks : [];
    const cancelled = isCancelledTurn(fallbackMessage) || isCancelledTurn(storeMessage);
    const hasResolvedErrorBlock = resolvedBlockIds.some((id) => {
      const block = storeBlockEntities[id] || fallbackAssistantState.entities[id];
      return block?.type === MessageBlockType.ERROR
        && !shouldSuppressCancelledTurnError(block.error, cancelled);
    });
    const extraFallbackIds = fallbackAssistantState.blockIds.filter((id) => {
      const block = fallbackAssistantState.entities[id];
      if (!block) return false;
      // 补充 UNKNOWN 占位（loading）与 ERROR 兜底块，避免最终失败时 UI 空白
      return block.type === MessageBlockType.UNKNOWN
        || (block.type === MessageBlockType.ERROR && !hasResolvedErrorBlock);
    });
    const merged = [...resolvedBlockIds, ...extraFallbackIds.filter((id) => !resolvedBlockIds.includes(id))];
    // 无论是否 loading，都需要合并 ERROR；UNKNOWN 只在 loading 时保留
    const visible = merged.filter((id) => {
      const block = storeBlockEntities[id] || fallbackAssistantState.entities[id];
      return block?.type !== MessageBlockType.ERROR || !shouldSuppressCancelledTurnError(block.error, cancelled);
    });
    return isLoading
      ? visible
      : visible.filter((id) => {
          const block = fallbackAssistantState.entities[id];
          if (block?.type === MessageBlockType.UNKNOWN) return false;
          return true;
        });
  }, [resolvedMessage?.blocks, fallbackAssistantState, isLoading, fallbackMessage, storeMessage, storeBlockEntities]);

  return (
    <div className="chat-message-content tw-scope chat-tool-layout-fix">
      <MessageBlockRenderer blocks={blocks} message={resolvedMessage} fallbackBlockEntities={fallbackAssistantState.entities} showProcessingElapsed />
      <InterruptedNotice
        visible={!isLoading && resolvedMessage.aborted}
        startedAt={resolvedMessage.createdAt}
        endedAt={resolvedMessage.updatedAt}
      />
    </div>
  );
};

const MessageContent = ({ message, isLoading = false }) => {
  const role = String(message?.role || '').toLowerCase();
  const isAssistant = role === 'assistant';
  const storeAssistantMessageId = String(message?.storeAssistantMessageId || '').trim();
  const canUseLiveRendererStore = isAssistant && Boolean(storeAssistantMessageId);

  const assistantState = React.useMemo(
    () => buildAssistantBlockState({ message, isLoading }),
    [message, isLoading]
  );
  const assistantStatus = React.useMemo(
    () => buildAssistantMessageStatus({
      message,
      isLoading,
      entities: assistantState.entities,
      blockIds: assistantState.blockIds
    }),
    [message, isLoading, assistantState]
  );
  const assistantCreatedAt = React.useMemo(
    () => String(message?.createdAt || new Date().toISOString()),
    [message?.id, message?.createdAt]
  );
  const assistantMessage = React.useMemo(() => ({
    id: String(message?.id || ''),
    role: 'assistant',
    assistantId: '',
    topicId: '',
    createdAt: assistantCreatedAt,
    status: assistantStatus,
    blocks: assistantState.blockIds,
    aborted: isCancelledTurn(message),
    retryStatusText: message?.retryStatusText || ''
  }), [assistantCreatedAt, assistantStatus, message?.id, assistantState.blockIds, message?.retryStatusText, message?.aborted, message?.status]);
  React.useEffect(() => {
    if (!isAssistant || canUseLiveRendererStore || message?.presentationMembers) return;
    const assistantBlocks = assistantState.blockIds
      .map((id) => assistantState.entities[id])
      .filter(Boolean);
    if (assistantBlocks.length === 0) return;
    appStore.dispatch(upsertManyBlocks(assistantBlocks));
  }, [isAssistant, canUseLiveRendererStore, assistantState]);

  if (canUseLiveRendererStore) {
    return (
      <Provider store={appStore}>
        <LiveAssistantMessageContent
          fallbackMessage={message}
          storeAssistantMessageId={storeAssistantMessageId}
          isLoading={isLoading}
        />
      </Provider>
    );
  }

  if (!isAssistant) {
    return (
      <div className="chat-message-content">
        <div className="chat-message-user-text">
          {String(message?.content || '')}
        </div>
        {message?.imageAttachments?.length > 0 && <UserImageAttachments attachments={message.imageAttachments} />}
      </div>
    );
  }

  return (
    <Provider store={appStore}>
      <div className="chat-message-content tw-scope chat-tool-layout-fix">
        <MessageBlockRenderer blocks={assistantState.blockIds} message={assistantMessage} fallbackBlockEntities={assistantState.entities} showProcessingElapsed />
        <InterruptedNotice
          visible={!isLoading && isCancelledTurn(message)}
          startedAt={message?.createdAt}
          endedAt={message?.updatedAt}
        />
      </div>
    </Provider>
  );
};

export default React.memo(MessageContent);
