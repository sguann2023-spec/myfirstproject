import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { createWeChatDeliveryNotifier } from './weChatDesktopActions';
import { completeAfterDrain, ownsChatCompletion } from './chatStreamLifecycle';

const home = fs.readFileSync(new URL('./HomePage.jsx', import.meta.url), 'utf8');
const completed = { type: 'complete', sessionId: 'runtime', requestId: 'req', error: { code: 'WECHAT_DELIVERY_FAILED', message: 'WeChat delivery failed; Agent completed' } };

const extractStreamHandler = (context) => {
  const start = home.indexOf('    const handleStreamPayload = (payload) => {');
  const end = home.indexOf('    const offChunk = window.electronAPI.cherryChatStream.onChunk(handleStreamPayload);', start);
  return vm.runInNewContext(`${home.slice(start, end)}; handleStreamPayload`, {
    weChatLiveBufferRef: { current: new Map() },
    weChatSessionDiscoveryRef: { current: null },
    ...context,
  });
};

describe('WeChat delivery warnings', () => {
  it('warns once per completed task without throwing or treating Agent as failed', () => {
    const warn = vi.fn();
    const notify = createWeChatDeliveryNotifier(warn);
    notify(completed);
    notify(completed);
    notify({ ...completed, requestId: 'next' });
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith(completed.error.message);
  });

  it('ignores other errors and supplies a non-retry fallback for missing messages', () => {
    const warn = vi.fn();
    const notify = createWeChatDeliveryNotifier(warn);
    notify({ ...completed, type: 'error' });
    notify({ ...completed, error: { code: 'AGENT_FAILED' } });
    notify({ ...completed, error: undefined });
    expect(warn).not.toHaveBeenCalled();
    notify({ ...completed, error: { code: 'WECHAT_DELIVERY_FAILED' } });
    expect(warn.mock.calls[0][0]).toContain('Agent 任务已完成');
  });

  it.each(['complete', 'delivery-error'])('deduplicates both event types by requestId with %s first', (type) => {
    const warn = vi.fn();
    const notify = createWeChatDeliveryNotifier(warn);
    notify({ ...completed, type, requestId: ' req ' });
    notify({ ...completed, type: type === 'complete' ? 'delivery-error' : 'complete', sessionId: 'other-runtime' });
    notify({ ...completed, type: 'delivery-error' });
    expect(warn).toHaveBeenCalledExactlyOnceWith(completed.error.message);
    notify({ ...completed, type: 'delivery-error', requestId: 'next' });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('HomePage complete delivery failure stays successful', () => {
  it.each([true, false])('keeps success with pending=%s and deduplicates the warning', async (hasPending) => {
    let sessions = [{ id: 'local', messages: [{ id: 'assistant', status: 'processing', content: 'Answer' }] }];
    const pending = { chatId: 'local', assistantMessageId: 'assistant', streamController: { complete: vi.fn(), finished: Promise.resolve() } };
    const warn = vi.fn();
    const fulfilled = vi.fn(), finished = vi.fn(), finishQueue = vi.fn();
    const context = {
      chatPendingByRequestIdRef: { current: new Map(hasPending ? [['req', pending]] : []) },
      chatIdByAgentSessionIdRef: { current: new Map([['runtime', 'local']]) },
      weChatDeliveryNotifierRef: { current: createWeChatDeliveryNotifier(warn) },
      activeChatId: 'local', activeChatIdRef: { current: 'local' },
      setChatSessionSending: vi.fn(), setChatSessionInFlight: vi.fn(), setChatSessionFulfilled: fulfilled,
      setChatSending: vi.fn(), recordTaskFinished: finished, finishQueuedRequest: finishQueue,
      chatHistoryHydrateSettledRef: { current: new Set() }, hydratePersistedChatSessionFromHistory: vi.fn(),
      chatSnapshotThrottleByRequestIdRef: { current: new Map() }, chatDeferredSessionChangeHydrateRef: { current: new Map() },
      completeAfterDrain, ownsChatCompletion, getAssistantSnapshotFromStore: () => null,
      normalizeStructuredBlocksForPersistence: (blocks) => blocks, buildAssistantDisplayContentFromBlocks: () => '',
      normalizeMessageModelMeta: () => null, resolveMessageModelId: () => 'model',
      chatModel: 'model', chatModelMeta: {}, chatModelMetaRef: { current: {} }, chatModelOptionsRef: { current: [] },
      finalizeLatestTodoWriteInStore: vi.fn(), sortChatSessions: (value) => value,
      setChatSessions: (update) => { sessions = update(sessions); }, logger: { warn: vi.fn(), error: vi.fn() },
    };
    const listener = extractStreamHandler(context);
    listener(completed);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
    const messageBeforeDelivery = sessions[0].messages[0];
    const callsBeforeDelivery = [fulfilled.mock.calls.length, finished.mock.calls.length, finishQueue.mock.calls.length];
    listener({ ...completed, type: 'delivery-error' });
    expect(sessions[0].messages[0]).toBe(messageBeforeDelivery);
    expect([fulfilled.mock.calls.length, finished.mock.calls.length, finishQueue.mock.calls.length]).toEqual(callsBeforeDelivery);
    listener(completed);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(fulfilled).toHaveBeenCalledWith('local', true, expect.any(String));
    expect(finished).toHaveBeenCalledWith('local', 'success', 'req');
    expect(fulfilled.mock.calls.every(([, success]) => success)).toBe(true);
    expect(context.logger.error).not.toHaveBeenCalled();
    if (hasPending) {
      expect(sessions[0].messages[0]).toMatchObject({ status: 'success', error: null, content: 'Answer' });
      expect(finishQueue).toHaveBeenCalledWith('req', 'complete');
    }
  });
});

describe('HomePage non-terminal delivery-error early handling', () => {
  it.each([true, false])('handles delivery-error before pending lookup with mapped=%s', (mapped) => {
    const warn = vi.fn();
    const getPending = vi.fn(() => { throw new Error('delivery must not look up pending'); });
    const setState = vi.fn(() => { throw new Error('delivery must not change task state'); });
    const listener = extractStreamHandler({
      chatPendingByRequestIdRef: { current: { get: getPending } },
      chatIdByAgentSessionIdRef: { current: new Map(mapped ? [['runtime', 'local']] : []) },
      weChatDeliveryNotifierRef: { current: createWeChatDeliveryNotifier(warn) },
      setChatSessions: setState, setChatSessionSending: setState, setChatSessionInFlight: setState,
      setChatSessionFulfilled: setState, recordTaskFinished: setState, finishQueuedRequest: setState,
    });
    listener({ ...completed, type: 'delivery-error' });
    listener({ ...completed, type: 'delivery-error' });
    listener({ ...completed, type: 'delivery-error', error: { code: 'OTHER' } });
    expect(warn).toHaveBeenCalledExactlyOnceWith(completed.error.message);
    expect(getPending).not.toHaveBeenCalled();
    expect(setState).not.toHaveBeenCalled();
  });
});
