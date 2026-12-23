import React from 'react';
import { useAppSelector } from '@renderer/store';
import VideoAudioReviewCard, { selectVideoAudioReview } from './VideoAudioReviewCard';
import { DIRECT_REQUEST_METADATA_FIELDS } from '../../../shared/directRequestMetadata';
import { DynamicVirtualList } from '@renderer/components/VirtualList';
import './MessagePane.css';
import MessageGroup from './MessageGroup/MessageGroup';
import WelcomePage from './WelcomePage';

const DEFAULT_GROUP_ESTIMATED_HEIGHT = 180;

const buildGroupKey = (group, index) => `group-${group.role}-${group.messages[0]?.id || index}`;

const buildLastMessageSignature = (messages = []) => {
  if (!Array.isArray(messages) || messages.length === 0) return '';

  const message = messages[messages.length - 1] || {};
  return JSON.stringify({
    id: message.id || '',
    role: message.role || '',
    content: message.content || '',
    createdAt: message.createdAt || '',
    updatedAt: message.updatedAt || '',
    error: message.error?.message || '',
    imageAttachmentCount: Array.isArray(message.imageAttachments) ? message.imageAttachments.length : 0
  });
};

const MeasuredMessageGroup = React.memo(
  ({
    index,
    group,
    onResize,
    hasConnectedExternalAgent,
    onCopyAssistantMessage,
    onRetryAssistantMessage,
    sending,
    formatMessageTime,
    model,
    modelOptions,
    formatModelDisplayName,
    loadingMessageId,
    userName,
    userAvatar,
    messageEndRef,
    isLast
  }) => {
    const groupRef = React.useRef(null);

    React.useLayoutEffect(() => {
      const element = groupRef.current;
      if (!element) return undefined;

      const reportHeight = () => {
        const nextHeight = Math.ceil(element.getBoundingClientRect().height);
        if (nextHeight > 0) {
          onResize(index, nextHeight);
        }
      };

      reportHeight();

      if (typeof ResizeObserver === 'undefined') {
        return undefined;
      }

      const observer = new ResizeObserver(() => {
        reportHeight();
      });

      observer.observe(element);
      return () => observer.disconnect();
    }, [group, index, onResize]);

    React.useEffect(() => {
      if (!messageEndRef || !('current' in messageEndRef) || !isLast) {
        return undefined;
      }

      messageEndRef.current = groupRef.current;
      return () => {
        if (messageEndRef.current === groupRef.current) {
          messageEndRef.current = null;
        }
      };
    }, [isLast, messageEndRef]);

    return (
      <div ref={groupRef}>
        <MessageGroup
          role={group.role}
          messages={group.messages}
          hasConnectedExternalAgent={hasConnectedExternalAgent}
          onCopyAssistantMessage={onCopyAssistantMessage}
          onRetryAssistantMessage={onRetryAssistantMessage}
          actionsDisabled={sending}
          formatMessageTime={formatMessageTime}
          model={model}
          modelOptions={modelOptions}
          formatModelDisplayName={formatModelDisplayName}
          loadingMessageId={loadingMessageId}
          userName={userName}
          userAvatar={userAvatar}
        />
      </div>
    );
  }
);

const MessagePane = ({
  messages,
  chatSessionId,
  sending,
  historyLoading = false,
  hasConnectedExternalAgent = false,
  onCopyAssistantMessage,
  onRetryAssistantMessage,
  messageEndRef,
  onQuickPrompt,
  quickPrompts,
  emptyWelcomeText,
  formatMessageTime,
  model,
  modelOptions,
  formatModelDisplayName,
  userName,
  userAvatar,
  currentWorkspacePath,
  runtimeSessionId,
  onSelectSkill,
  onOpenWebPreview,
  onOpenSkillStore,
  childrensBookQuickPromptRef,
  beginnerGuideQuickSkillsViewportRef,
}) => {
  const virtualListRef = React.useRef(null);
  const groupSizeMapRef = React.useRef(new Map());
  const autoScrollEnabledRef = React.useRef(true);
  const autoScrollFrameRef = React.useRef(null);
  const sessionBottomFrameRef = React.useRef(null);
  const sessionBottomSyncRef = React.useRef(false);
  // True between a group-resize correction and the follow-up scroll frame: the
  // virtualizer moves scrollTop synchronously for such corrections, and that
  // upward move must not read as the user opting out of auto-scroll.
  const layoutSyncFrameRef = React.useRef(false);
  const previousScrollStateRef = React.useRef({
    count: 0,
    signature: ''
  });
  const reviewFooterRef = React.useRef(null);
  const reviewRequestId = useAppSelector(state => selectVideoAudioReview(state.userQuestions, runtimeSessionId)?.requestId);
  const visibleMessages = messages;
  const hasMessages = visibleMessages.length > 0;
  const hasScrollContent = hasMessages || !!reviewRequestId;
  const scrollSessionId = chatSessionId ?? runtimeSessionId;

  const getScrollElement = React.useCallback(() => virtualListRef.current?.scrollElement?.() || null, []);

  const isNearBottom = React.useCallback((element) => {
    if (!element) return true;
    const distanceToBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
    return distanceToBottom <= 48;
  }, []);

  const scrollToBottom = React.useCallback((force = false, repeatAfterLayout = false) => {
    const element = getScrollElement();
    if (!element) return;
    // Message and resize updates must not replace the session's second pass.
    const shouldRepeat = repeatAfterLayout || sessionBottomSyncRef.current;

    if (autoScrollFrameRef.current) {
      window.cancelAnimationFrame(autoScrollFrameRef.current);
    }
    if (shouldRepeat && sessionBottomFrameRef.current) {
      window.cancelAnimationFrame(sessionBottomFrameRef.current);
      sessionBottomFrameRef.current = null;
    }

    const applyScroll = () => {
      if ((!force && !autoScrollEnabledRef.current) || element !== getScrollElement()) return false;
      // Use the rendered height, including the scroller's padding.
      element.scrollTo({
        top: Math.max(element.scrollHeight - element.clientHeight, 0),
        behavior: 'auto'
      });
      return true;
    };

    autoScrollFrameRef.current = window.requestAnimationFrame(() => {
      autoScrollFrameRef.current = null;
      // The correction's scroll event always precedes this frame, so any
      // pending resize correction has been accounted for by now.
      layoutSyncFrameRef.current = false;
      if (!applyScroll() || !shouldRepeat) {
        sessionBottomSyncRef.current = false;
        return;
      }

      // The virtual list recalculates its total height after the first paint. A
      // second pass prevents a restored session from stopping at the bottom of
      // the previous session's (or the estimated) layout.
      sessionBottomFrameRef.current = window.requestAnimationFrame(() => {
        sessionBottomFrameRef.current = null;
        applyScroll();
        sessionBottomSyncRef.current = false;
      });
    });
  }, [getScrollElement]);

  const loadingMessageId = React.useMemo(() => {
    if (!sending || visibleMessages.length === 0) return null;

    for (let i = visibleMessages.length - 1; i >= 0; i -= 1) {
      const message = visibleMessages[i];
      const role = message?.role;
      if (role === 'assistant') {
        return message.id;
      }
      if (role === 'user') {
        break;
      }
    }

    return null;
  }, [sending, visibleMessages]);

  const groupedMessages = React.useMemo(() => {
    const groups = [];
    visibleMessages.forEach((message) => {
      const role = message.role === 'user' ? 'user' : 'assistant';
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup.role === role) {
        lastGroup.messages.push(message);
      } else {
        groups.push({ role, messages: [message] });
      }
    });

    return groups.map((group, index) => ({
      ...group,
      key: buildGroupKey(group, index)
    }));
  }, [visibleMessages]);

  React.useLayoutEffect(() => {
    autoScrollEnabledRef.current = true;
    sessionBottomSyncRef.current = hasScrollContent;
    layoutSyncFrameRef.current = false;

    // Measurements are indexed, so carrying them across conversations can
    // make the new session's virtual height look like the old session's.
    groupSizeMapRef.current.clear();
    virtualListRef.current?.measure?.();

    if (hasScrollContent) scrollToBottom(true, true);
  }, [hasScrollContent, scrollSessionId, scrollToBottom]);

  React.useLayoutEffect(() => {
    const footer = reviewFooterRef.current;
    if (autoScrollEnabledRef.current) scrollToBottom();
    if (!footer || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      if (autoScrollEnabledRef.current) scrollToBottom();
    });
    observer.observe(footer);
    return () => observer.disconnect();
  }, [reviewRequestId, scrollToBottom]);

  React.useEffect(() => {
    const element = getScrollElement();
    if (!element) return undefined;
    let previousScrollTop = element.scrollTop;

    const handleScroll = (event) => {
      const target = event.currentTarget;
      // Content growth and programmatic downward scrolling are not an opt-out.
      if (target.scrollTop < previousScrollTop) {
        if (layoutSyncFrameRef.current) {
          // Virtualizer size corrections shift scrollTop synchronously; their
          // scroll event arrives while the content height is still stale, so
          // the distance below can look larger than it really is. The pending
          // follow-up scroll settles the position.
          layoutSyncFrameRef.current = false;
        } else if (!sessionBottomSyncRef.current && !isNearBottom(target)) {
          // Session replacement can clamp the old scroll offset while the
          // virtual list is still measuring. Do not treat that as user intent.
          // Removing the loading indicator can clamp it for the same reason.
          autoScrollEnabledRef.current = false;
        }
      } else if (isNearBottom(target)) {
        autoScrollEnabledRef.current = true;
      }
      previousScrollTop = target.scrollTop;
    };

    const handleWheelCapture = (event) => {
      if (event.deltaY < 0) {
        autoScrollEnabledRef.current = false;
        sessionBottomSyncRef.current = false;
        layoutSyncFrameRef.current = false;
        if (autoScrollFrameRef.current) {
          window.cancelAnimationFrame(autoScrollFrameRef.current);
          autoScrollFrameRef.current = null;
        }
        if (sessionBottomFrameRef.current) {
          window.cancelAnimationFrame(sessionBottomFrameRef.current);
          sessionBottomFrameRef.current = null;
        }
      }
    };

    element.addEventListener('scroll', handleScroll, { passive: true });
    element.addEventListener('wheel', handleWheelCapture, { capture: true, passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (autoScrollEnabledRef.current) scrollToBottom();
    });
    observer?.observe(element);

    return () => {
      element.removeEventListener('scroll', handleScroll);
      element.removeEventListener('wheel', handleWheelCapture, true);
      observer?.disconnect();
    };
  }, [getScrollElement, hasScrollContent, isNearBottom, scrollToBottom]);

  React.useEffect(() => {
    const nextCount = Array.isArray(visibleMessages) ? visibleMessages.length : 0;
    const nextSignature = buildLastMessageSignature(visibleMessages);
    const previousState = previousScrollStateRef.current;
    const hasNewMessage = nextCount > previousState.count;
    const hasLastMessageChanged = nextSignature !== previousState.signature;
    const hasNewUserMessage = hasNewMessage
      && visibleMessages.slice(previousState.count).some((message) => message.role === 'user');

    if (hasNewUserMessage) autoScrollEnabledRef.current = true;
    if (autoScrollEnabledRef.current && (hasNewMessage || hasLastMessageChanged)) {
      scrollToBottom();
    }

    previousScrollStateRef.current = {
      count: nextCount,
      signature: nextSignature
    };
  }, [scrollToBottom, visibleMessages]);

  React.useEffect(() => () => {
    if (autoScrollFrameRef.current) {
      window.cancelAnimationFrame(autoScrollFrameRef.current);
    }
    if (sessionBottomFrameRef.current) {
      window.cancelAnimationFrame(sessionBottomFrameRef.current);
    }
  }, []);

  React.useEffect(() => {
    virtualListRef.current?.measure?.();
  }, [groupedMessages.length]);

  const handleGroupResize = React.useCallback((index, size) => {
    const previousSize = groupSizeMapRef.current.get(index);
    if (previousSize === size) return;

    groupSizeMapRef.current.set(index, size);
    // resizeItem may correct the scroll offset synchronously (items above the
    // viewport changing size, e.g. a streaming group collapsing). Its scroll
    // event must not be mistaken for the user scrolling away from the bottom.
    if (autoScrollEnabledRef.current) {
      layoutSyncFrameRef.current = true;
    }
    virtualListRef.current?.resizeItem?.(index, size);

    if (autoScrollEnabledRef.current) {
      scrollToBottom();
    }
  }, [scrollToBottom]);

  const estimateGroupSize = React.useCallback(
    (index) => groupSizeMapRef.current.get(index) || DEFAULT_GROUP_ESTIMATED_HEIGHT,
    []
  );

  // While auto-scroll is following the bottom, size corrections must not move
  // the scroll offset: the virtualizer's transient shift reads as an upward
  // user scroll and can silently stop following mid-stream. The follow-up
  // scrollToBottom on every measured resize keeps the bottom pinned instead.
  // When not following, keep tanstack's default anchoring for items above the
  // viewport so a reading user's position stays stable.
  const shouldAdjustScrollPositionOnItemSizeChange = React.useCallback((item, delta, instance) => (
    !autoScrollEnabledRef.current
    && item.start < instance.getScrollOffset() + instance.scrollAdjustments
  ), []);

  return (
    <div className="chat-panel__message-pane">
      {!hasScrollContent && (historyLoading || sending) ? (
        <div className="chat-panel__messages">
          <div className="chat-panel__history-loading" role="status" aria-live="polite">
            <div className="chat-panel__history-loading-spinner" />
            <div className="chat-panel__history-loading-title">
              {historyLoading ? '正在加载对话记录' : '对话正在进行中'}
            </div>
            <div className="chat-panel__history-loading-subtitle">
              {historyLoading ? '请稍候...' : '正在等待消息，请稍候...'}
            </div>
          </div>
        </div>
      ) : !hasScrollContent ? (
        <div className={`chat-panel__messages${messages.length === 0 ? ' chat-panel__messages--welcome' : ''}`}>
          {messages.length === 0 ? (
            <WelcomePage
              emptyWelcomeText={emptyWelcomeText}
              quickPrompts={quickPrompts}
              onQuickPrompt={onQuickPrompt}
              currentWorkspacePath={currentWorkspacePath}
              runtimeSessionId={runtimeSessionId}
              onSelectSkill={onSelectSkill}
              onOpenWebPreview={onOpenWebPreview}
              onOpenSkillStore={onOpenSkillStore}
              childrensBookQuickPromptRef={childrensBookQuickPromptRef}
              beginnerGuideQuickSkillsViewportRef={beginnerGuideQuickSkillsViewportRef}
            />
          ) : (
            <div className="chat-panel__empty">没有匹配的消息</div>
          )}
        </div>
      ) : (
        <DynamicVirtualList
          ref={virtualListRef}
          className="chat-panel__messages"
          list={groupedMessages}
          estimateSize={estimateGroupSize}
          overscan={4}
          shouldAdjustScrollPositionOnItemSizeChange={shouldAdjustScrollPositionOnItemSizeChange}
          footer={reviewRequestId ? (
            <div ref={reviewFooterRef}>
              <VideoAudioReviewCard sessionId={runtimeSessionId} />
            </div>
          ) : null}
          scrollerStyle={{
            padding: '42px 14px 12px'
          }}>
          {(group, index) => (
            <MeasuredMessageGroup
              key={group.key}
              index={index}
              group={group}
              onResize={handleGroupResize}
              hasConnectedExternalAgent={hasConnectedExternalAgent}
              onCopyAssistantMessage={onCopyAssistantMessage}
              onRetryAssistantMessage={onRetryAssistantMessage}
              sending={sending}
              formatMessageTime={formatMessageTime}
              model={model}
              modelOptions={modelOptions}
              formatModelDisplayName={formatModelDisplayName}
              loadingMessageId={loadingMessageId}
              userName={userName}
              userAvatar={userAvatar}
              messageEndRef={messageEndRef}
              isLast={index === groupedMessages.length - 1}
            />
          )}
        </DynamicVirtualList>
      )}
    </div>
  );
};

const areMessagesEqual = (prevMessages = [], nextMessages = []) => {
  if (prevMessages === nextMessages) return true;
  if (!Array.isArray(prevMessages) || !Array.isArray(nextMessages)) return false;
  if (prevMessages.length !== nextMessages.length) return false;
  for (let i = 0; i < prevMessages.length; i += 1) {
    const prev = prevMessages[i] || {};
    const next = nextMessages[i] || {};
    if (
      prev.id !== next.id
      || prev.role !== next.role
      || ['askId', 'turnId', 'topicId', 'assistantId', 'model', 'modelId', 'groupId', 'attachments', 'files'].some(key => prev[key] !== next[key])
      || prev.content !== next.content
      || prev.blocks !== next.blocks
      || prev.imageAttachments !== next.imageAttachments
      || prev.error !== next.error
      || prev.aborted !== next.aborted
      || DIRECT_REQUEST_METADATA_FIELDS.some(key => prev[key] !== next[key])
      || prev.storeAssistantMessageId !== next.storeAssistantMessageId
      || prev.createdAt !== next.createdAt
      || prev.updatedAt !== next.updatedAt
    ) {
      return false;
    }
  }
  return true;
};

const areModelOptionsEqual = (prevOptions = [], nextOptions = []) => {
  if (prevOptions === nextOptions) return true;
  if (!Array.isArray(prevOptions) || !Array.isArray(nextOptions)) return false;
  if (prevOptions.length !== nextOptions.length) return false;
  for (let i = 0; i < prevOptions.length; i += 1) {
    const prev = prevOptions[i];
    const next = nextOptions[i];
    if (typeof prev !== typeof next) return false;
    if (typeof prev === 'string') {
      if (prev !== next) return false;
      continue;
    }
    const prevValue = prev?.value || prev?.name || prev?.id || '';
    const nextValue = next?.value || next?.name || next?.id || '';
    const prevLabel = prev?.label || prev?.name || prev?.value || prev?.id || '';
    const nextLabel = next?.label || next?.name || next?.value || next?.id || '';
    const prevIcon = prev?.icon || prev?.iconUrl || prev?.black_icon || '';
    const nextIcon = next?.icon || next?.iconUrl || next?.black_icon || '';
    if (prevValue !== nextValue || prevLabel !== nextLabel || prevIcon !== nextIcon) {
      return false;
    }
  }
  return true;
};

export default React.memo(MessagePane, (prevProps, nextProps) => (
  areMessagesEqual(prevProps.messages, nextProps.messages)
  && prevProps.sending === nextProps.sending
  && prevProps.historyLoading === nextProps.historyLoading
  && prevProps.hasConnectedExternalAgent === nextProps.hasConnectedExternalAgent
  && prevProps.onCopyAssistantMessage === nextProps.onCopyAssistantMessage
  && prevProps.onRetryAssistantMessage === nextProps.onRetryAssistantMessage
  && prevProps.messageEndRef === nextProps.messageEndRef
  && prevProps.onQuickPrompt === nextProps.onQuickPrompt
  && prevProps.quickPrompts === nextProps.quickPrompts
  && prevProps.emptyWelcomeText === nextProps.emptyWelcomeText
  && prevProps.formatMessageTime === nextProps.formatMessageTime
  && prevProps.model === nextProps.model
  && areModelOptionsEqual(prevProps.modelOptions, nextProps.modelOptions)
  && prevProps.formatModelDisplayName === nextProps.formatModelDisplayName
  && prevProps.userName === nextProps.userName
  && prevProps.userAvatar === nextProps.userAvatar
  && prevProps.currentWorkspacePath === nextProps.currentWorkspacePath
  && prevProps.chatSessionId === nextProps.chatSessionId
  && prevProps.runtimeSessionId === nextProps.runtimeSessionId
  && prevProps.onSelectSkill === nextProps.onSelectSkill
));
