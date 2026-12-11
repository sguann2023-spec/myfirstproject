import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { activateWeChatSession, createWeChatDeliveryNotifier } from './weChatDesktopActions';
import { getWeChatSessionBinding } from './weChatSessionDiscovery';
import { completeAfterDrain, ownsChatCompletion } from './chatStreamLifecycle';

const home = fs.readFileSync(new URL('./HomePage.jsx', import.meta.url), 'utf8');
const completed = { type: 'complete', sessionId: 'runtime', requestId: 'req', error: { code: 'WECHAT_DELIVERY_FAILED', message: 'WeChat delivery failed; Agent completed' } };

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

describe('WeChat activation bridge', () => {
  it.each(['../../preload/index.ts', '../../preload.js'])('passes activation and runtime id through %s', async (path) => {
    const preload = fs.readFileSync(new URL(path, import.meta.url), 'utf8');
    const declaration = preload.match(/updateSession: ([^\n]+),\n/)[1];
    const invoke = vi.fn().mockResolvedValue({ ok: true });
    const updateSession = vm.runInNewContext(ts.transpileModule(`const update = ${declaration}; update;`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, { ipcRenderer: { invoke }, IpcChannel: { CherryChatStream_SessionUpdate: 'update' }, channels: { SessionUpdate: 'update' } });
    await activateWeChatSession({ updateSession }, 'runtime');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('update', { sessionId: 'runtime', activateWechat: true });
  });

  it('reports unavailable bridges, unsuccessful responses and rejected calls', async () => {
    await expect(activateWeChatSession({}, 'runtime')).rejects.toThrow();
    await expect(activateWeChatSession({ updateSession: vi.fn() }, '')).rejects.toThrow();
    await expect(activateWeChatSession({ updateSession: async () => ({ ok: false, error: 'not bound' }) }, 'runtime')).rejects.toThrow('not bound');
    await expect(activateWeChatSession({ updateSession: async () => { throw new Error('offline'); } }, 'runtime')).rejects.toThrow('offline');
  });
});

function setupActivation(session = { id: 'local', runtimeSessionId: 'runtime', configuration: { wechat_channel: { channelId: 'channel', chatId: 'chat' } } }) {
  const bridge = { updateSession: vi.fn().mockResolvedValue({ ok: true }) };
  const toast = { warning: vi.fn(), success: vi.fn() };
  const lock = { current: false };
  const setLoading = vi.fn();
  const ensure = vi.fn().mockResolvedValue('created-runtime');
  const start = home.indexOf('  const handleActivateWeChatSession =');
  const end = home.indexOf('\n  useEffect(', start);
  const activate = vm.runInNewContext(`${home.slice(start, end)}; handleActivateWeChatSession`, {
    activeChatSession: session, getWeChatSessionBinding, weChatActivatingRef: lock,
    setWeChatActivating: setLoading, ensureAgentSessionForChat: ensure, activateWeChatSession,
    window: { electronAPI: { cherryChatStream: bridge }, toast },
  });
  return { activate, bridge, toast, lock, setLoading, ensure };
}

describe('HomePage activation action', () => {
  it('activates an existing runtime without creating another session', async () => {
    const c = setupActivation();
    await c.activate();
    expect(c.bridge.updateSession).toHaveBeenCalledWith({ sessionId: 'runtime', activateWechat: true });
    expect(c.ensure).not.toHaveBeenCalled();
    expect(c.toast.success).toHaveBeenCalledTimes(1);
    expect(c.setLoading.mock.calls).toEqual([[true], [false]]);
  });

  it('ensures a bound new chat before activation and blocks duplicate submissions', async () => {
    const c = setupActivation({ id: 'new', configuration: { wechat_channel: { channelId: 'channel', chatId: 'chat' } } });
    let resolve;
    c.bridge.updateSession.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const first = c.activate();
    await Promise.resolve();
    await c.activate();
    expect(c.ensure).toHaveBeenCalledExactlyOnceWith('new');
    expect(c.bridge.updateSession).toHaveBeenCalledExactlyOnceWith({ sessionId: 'created-runtime', activateWechat: true });
    resolve({ ok: true });
    await first;
    expect(c.lock.current).toBe(false);
  });

  it('warns on failure, releases the lock and permits retry', async () => {
    const c = setupActivation();
    c.bridge.updateSession.mockResolvedValueOnce({ ok: false, error: 'not bound' });
    await c.activate();
    expect(c.toast.warning).toHaveBeenCalledWith('not bound');
    expect(c.toast.success).not.toHaveBeenCalled();
    expect(c.lock.current).toBe(false);
    await c.activate();
    expect(c.toast.success).toHaveBeenCalledTimes(1);
  });

  it('does nothing for an unbound space', async () => {
    const c = setupActivation({ id: 'ordinary' });
    await c.activate();
    expect(c.ensure).not.toHaveBeenCalled();
    expect(c.bridge.updateSession).not.toHaveBeenCalled();
    expect(c.setLoading).not.toHaveBeenCalled();
  });
});

describe('HomePage complete delivery failure stays successful', () => {
  it.each([true, false])('keeps success with pending=%s and deduplicates the warning', async (hasPending) => {
    let listener;
    let sessions = [{ id: 'local', messages: [{ id: 'assistant', status: 'processing', content: 'Answer' }] }];
    const pending = { chatId: 'local', assistantMessageId: 'assistant', streamController: { complete: vi.fn(), finished: Promise.resolve() } };
    const warn = vi.fn();
    const fulfilled = vi.fn(), finished = vi.fn(), finishQueue = vi.fn();
    const context = {
      window: { electronAPI: { cherryChatStream: { onChunk: (callback) => { listener = callback; } } } },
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
    const start = home.indexOf('    const offChunk = window.electronAPI.cherryChatStream.onChunk(');
    const end = home.indexOf('    // Restore background turns', start);
    vm.runInNewContext(home.slice(start, end), context);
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
    let listener;
    const warn = vi.fn();
    const getPending = vi.fn(() => { throw new Error('delivery must not look up pending'); });
    const setState = vi.fn(() => { throw new Error('delivery must not change task state'); });
    const start = home.indexOf('    const offChunk = window.electronAPI.cherryChatStream.onChunk(');
    const end = home.indexOf('    // Restore background turns', start);
    vm.runInNewContext(home.slice(start, end), {
      window: { electronAPI: { cherryChatStream: { onChunk: (callback) => { listener = callback; } } } },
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
