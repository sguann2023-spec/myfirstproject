import fs from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { createWeChatSessionDiscovery, mergeBackendWeChatSession } from './weChatSessionDiscovery';
import { applyBackendModelPreferences } from './sessionModelSync';

const home = fs.readFileSync(new URL('./HomePage.jsx', import.meta.url), 'utf8');
const backend = (id = 'wechat-1') => ({ id, agent_id: 'custom-wechat-agent', name: 'Alice', configuration: { selected_workspace_path: '/work/wechatclaw' } });
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

function setupDiscovery(sessions = [], listed = []) {
  let state = sessions;
  let listener;
  const refs = {
    chatSessionsRef: { current: sessions },
    chatAgentSessionIdByChatIdRef: { current: new Map(sessions.map((session) => [session.id, session.runtimeSessionId])) },
    chatIdByAgentSessionIdRef: { current: new Map(sessions.map((session) => [session.runtimeSessionId, session.id])) },
    chatPendingByRequestIdRef: { current: new Map() },
    queueCompletionRef: { current: new Map() },
    chatDeferredSessionChangeHydrateRef: { current: new Map() },
    chatHistoryHydrateSettledRef: { current: new Set() },
    weChatSessionDiscoveryRef: { current: null },
    chatModelOptionsRef: { current: [] },
    modelPreferenceSyncPendingRef: { current: new Set() },
    deleteChatSessionsByIdsRef: { current: null },
  };
  const bridge = {
    listSessions: vi.fn().mockResolvedValue({ ok: true, sessions: listed }),
    getSession: vi.fn().mockImplementation(async (id) => ({ ok: true, session: backend(id) })),
    createSession: vi.fn(),
  };
  const hydrate = vi.fn();
  const finished = vi.fn();
  const unsubscribe = vi.fn();
  const setInFlight = vi.fn();
  const setSending = vi.fn();
  const dropEphemeral = vi.fn();
  const deleteChats = vi.fn();
  refs.deleteChatSessionsByIdsRef.current = deleteChats;
  const start = home.indexOf('    const api = window?.electronAPI?.agentSessionStream;');
  const end = home.indexOf('\n  }, [canUseAgentRuntime, hydratePersistedChatSessionFromHistory]);', start);
  const cleanup = vm.runInNewContext(`(() => { ${home.slice(start, end)} })()`, {
    ...refs,
    window: { electronAPI: { cherryChatStream: bridge, agentSessionStream: { onSessionChanged: (callback) => { listener = callback; return unsubscribe; } } } },
    canUseAgentRuntime: true, createWeChatSessionDiscovery, mergeBackendWeChatSession, applyBackendModelPreferences,
    setChatSessions: (update) => { state = update(state); }, sortChatSessions: (value) => value,
    hydratePersistedChatSessionFromHistory: hydrate, recordTaskFinished: finished,
    setChatSessionInFlight: setInFlight, setChatSessionSending: setSending,
    dropWeChatEphemeralMessages: dropEphemeral,
    hasActiveChatRequest: (id, pending, accepted) => [...pending.values(), ...accepted.values()].some((request) => request.chatId === id),
    logger: { warn: vi.fn() },
  });
  return { ...refs, bridge, hydrate, finished, setInFlight, setSending, dropEphemeral, deleteChats, cleanup, unsubscribe, emit: (payload) => listener(payload), sessions: () => state };
}

describe('HomePage WeChat discovery wiring', () => {
  it('imports at startup without creating a backend session or losing local sessions', async () => {
    const local = { id: 'local', runtimeSessionId: 'runtime-local', title: 'Local' };
    const c = setupDiscovery([local], [backend()]);
    await flush();
    expect(c.sessions()).toHaveLength(2);
    expect(c.sessions()[0]).toBe(local);
    expect(c.sessions()[1]).toMatchObject({ id: 'wechat-1', runtimeSessionId: 'wechat-1', runtimeAgentId: 'custom-wechat-agent' });
    expect(c.chatIdByAgentSessionIdRef.current.get('wechat-1')).toBe('wechat-1');
    expect(c.hydrate).toHaveBeenCalledWith({ chatId: 'wechat-1', sessionId: 'wechat-1', reason: 'wechat-discovery' });
    expect(c.bridge.createSession).not.toHaveBeenCalled();
  });

  it('discovers concurrent unknown events once and retains completion identity', async () => {
    const c = setupDiscovery();
    c.emit({ sessionId: 'wechat-1', headless: true, reason: 'turn-completed', outcome: 'success', requestId: 'req-1' });
    c.emit({ sessionId: 'wechat-1', reason: 'metadata' });
    await flush();
    expect(c.bridge.getSession).toHaveBeenCalledTimes(1);
    expect(c.sessions()).toHaveLength(1);
    expect(c.sessions()[0].runtimeAgentId).toBe('custom-wechat-agent');
    expect(c.finished).toHaveBeenCalledExactlyOnceWith('wechat-1', 'success', 'req-1');
  });

  it('marks a known session in-flight on turn-started without hydrating', async () => {
    const c = setupDiscovery([{ id: 'local-1', runtimeSessionId: 'wechat-1' }]);
    await flush();
    c.hydrate.mockClear();
    c.emit({ sessionId: 'wechat-1', reason: 'turn-started', headless: true, requestId: 'req-live' });
    expect(c.setInFlight).toHaveBeenCalledWith('local-1', true, 'session-changed.turn-started');
    expect(c.setSending).toHaveBeenCalledWith('local-1', true, 'session-changed.turn-started');
    expect(c.hydrate).not.toHaveBeenCalled();
    expect(c.finished).not.toHaveBeenCalled();
  });

  it('drops ephemeral live messages when a headless success turn completes', async () => {
    const c = setupDiscovery([{ id: 'local-1', runtimeSessionId: 'wechat-1' }]);
    await flush();
    c.emit({ sessionId: 'wechat-1', reason: 'turn-completed', headless: true, outcome: 'success', requestId: 'req-live' });
    expect(c.dropEphemeral).toHaveBeenCalledWith('local-1', 'req-live');
    c.dropEphemeral.mockClear();
    c.emit({ sessionId: 'wechat-1', reason: 'turn-completed', headless: true, outcome: 'error', requestId: 'req-fail' });
    expect(c.dropEphemeral).not.toHaveBeenCalled();
  });

  it('refreshes a known restored session and defers during accepted frontend requests', async () => {
    const c = setupDiscovery([{ id: 'local-1', runtimeSessionId: 'wechat-1' }]);
    await flush();
    c.emit({ sessionId: 'wechat-1', reason: 'metadata', headless: true });
    expect(c.hydrate).toHaveBeenCalledWith({ chatId: 'local-1', sessionId: 'wechat-1', reason: 'session-changed.headless' });
    // Metadata also adopts channel-side model/thinking changes, so it reads the session once.
    expect(c.bridge.getSession).toHaveBeenCalledExactlyOnceWith('wechat-1');
    c.hydrate.mockClear();
    c.bridge.getSession.mockClear();
    c.queueCompletionRef.current.set('req', { chatId: 'local-1' });
    c.emit({ sessionId: 'wechat-1', reason: 'turn-completed', headless: true, outcome: 'success', requestId: 'req' });
    expect(c.hydrate).not.toHaveBeenCalled();
    expect(c.chatDeferredSessionChangeHydrateRef.current.get('local-1')).toMatchObject({ sessionId: 'wechat-1' });
    expect(c.finished).toHaveBeenCalledWith('local-1', 'success', 'req');
    expect(c.bridge.getSession).not.toHaveBeenCalled();
  });

  it('does not import ordinary sessions or process late discovery after cleanup', async () => {
    const c = setupDiscovery();
    c.bridge.getSession.mockResolvedValueOnce({ ok: true, session: { id: 'ordinary' } });
    c.emit({ sessionId: 'ordinary', reason: 'metadata' });
    await flush();
    expect(c.sessions()).toEqual([]);
    c.emit({ sessionId: 'wechat-1', reason: 'metadata' });
    c.cleanup();
    await flush();
    expect(c.sessions()).toEqual([]);
    expect(c.hydrate).not.toHaveBeenCalled();
    expect(c.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('discovers unknown token-stat events but does not refresh known token-stat events', async () => {
    const c = setupDiscovery();
    c.emit({ sessionId: 'wechat-1', reason: 'token-stats' });
    await flush();
    expect(c.sessions()).toHaveLength(1);
    c.hydrate.mockClear();
    c.emit({ sessionId: 'wechat-1', reason: 'token-stats' });
    expect(c.hydrate).not.toHaveBeenCalled();
    expect(c.bridge.getSession).toHaveBeenCalledTimes(1);
  });

  it('keeps restored frontend identity when startup and event discovery overlap', async () => {
    const c = setupDiscovery([{ id: 'local-1', runtimeSessionId: 'wechat-1', title: 'Renamed', messages: [{ id: 'local-message' }] }], [backend()]);
    c.chatIdByAgentSessionIdRef.current.clear();
    c.emit({ sessionId: 'wechat-1', reason: 'metadata' });
    await flush();
    expect(c.sessions()).toHaveLength(1);
    expect(c.sessions()[0]).toMatchObject({ id: 'local-1', title: 'Renamed', messages: [{ id: 'local-message' }] });
    expect(c.chatIdByAgentSessionIdRef.current.get('wechat-1')).toBe('local-1');
    expect(c.bridge.createSession).not.toHaveBeenCalled();
  });

  it('deletes the local chat when a deleted broadcast arrives for a known session', async () => {
    const c = setupDiscovery([{ id: 'local-1', runtimeSessionId: 'wechat-1' }]);
    await flush();
    c.hydrate.mockClear();
    c.emit({ sessionId: 'wechat-1', reason: 'deleted', headless: true });
    await flush();
    expect(c.deleteChats).toHaveBeenCalledExactlyOnceWith(['local-1']);
    expect(c.hydrate).not.toHaveBeenCalled();
    expect(c.bridge.getSession).not.toHaveBeenCalled();
  });

  it('ignores a deleted broadcast for an unknown session without discovery', async () => {
    const c = setupDiscovery();
    c.emit({ sessionId: 'wechat-1', reason: 'deleted', headless: true });
    await flush();
    expect(c.deleteChats).not.toHaveBeenCalled();
    expect(c.bridge.getSession).not.toHaveBeenCalled();
    expect(c.sessions()).toEqual([]);
  });
});

function setupHydration() {
  const session = { id: 'local-1', runtimeSessionId: 'wechat-1', messages: [{ id: 'optimistic', content: 'keep' }] };
  let state = [session];
  let loading = {};
  const context = {
    chatSessionsRef: { current: state },
    chatHistoryHydratingRef: { current: new Set() },
    chatHistoryHydrateSettledRef: { current: new Set() },
    chatHistoryRefreshQueuedRef: { current: new Map() },
    chatPendingByRequestIdRef: { current: new Map() }, queueCompletionRef: { current: new Map() },
    chatDeferredSessionChangeHydrateRef: { current: new Map() },
    setChatSessions: (update) => { state = update(state); context.chatSessionsRef.current = state; },
    setChatHistoryLoadingMap: (update) => { loading = update(loading); },
    hasActiveChatRequest: (id, pending, accepted) => [...pending.values(), ...accepted.values()].some((request) => request.chatId === id),
    IpcChannel: { AgentMessage_GetHistory: 'history' }, logger: { warn: vi.fn() },
    chatModelOptionsRef: { current: [] },
  };
  const invoke = vi.fn().mockResolvedValue([]);
  context.window = { ipc: { invoke } };
  const start = home.indexOf('  const hydratePersistedChatSessionFromHistory = useCallback(async');
  const end = home.indexOf('\n  }, []);', start);
  const source = home.slice(start, end + '\n  }, []);'.length);
  context.useCallback = (callback) => callback;
  const hydrate = vm.runInNewContext(`${source}; hydratePersistedChatSessionFromHistory`, context);
  return { ...context, invoke, hydrate, sessions: () => state, loading: () => loading };
}

describe('HomePage history refresh coalescing', () => {
  const args = { chatId: 'local-1', sessionId: 'wechat-1', reason: 'session-changed' };

  it('runs one follow-up read when multiple changes arrive during history loading', async () => {
    const c = setupHydration();
    let resolve;
    c.invoke.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const first = c.hydrate(args);
    await c.hydrate(args);
    await c.hydrate(args);
    expect(c.invoke).toHaveBeenCalledTimes(1);
    expect(c.chatHistoryRefreshQueuedRef.current.size).toBe(1);
    resolve([]);
    await first;
    await flush();
    expect(c.invoke).toHaveBeenCalledTimes(2);
    expect(c.chatHistoryRefreshQueuedRef.current.size).toBe(0);
    expect(c.sessions()[0].messages).toEqual([{ id: 'optimistic', content: 'keep' }]);
    expect(c.loading()).toEqual({});
  });

  it('defers before reading when a frontend request owns the session', async () => {
    const c = setupHydration();
    c.queueCompletionRef.current.set('req', { chatId: 'local-1' });
    await c.hydrate(args);
    expect(c.invoke).not.toHaveBeenCalled();
    expect(c.chatDeferredSessionChangeHydrateRef.current.get('local-1')).toEqual(args);
  });

  it('still drains a queued refresh after a failed read', async () => {
    const c = setupHydration();
    let reject;
    c.invoke.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    const first = c.hydrate(args);
    await c.hydrate(args);
    reject(new Error('offline'));
    await first;
    await flush();
    expect(c.invoke).toHaveBeenCalledTimes(2);
    expect(c.chatHistoryHydratingRef.current.size).toBe(0);
  });

  it('drains event refreshes queued behind the active-session initial hydrate', async () => {
    const c = setupHydration();
    let resolve;
    c.invoke.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const activeChatSession = c.sessions()[0];
    const start = home.indexOf('    if (!canUseAgentRuntime) return;\n    if (selectedPane !== \'chat\') return;\n    if (!activeChatSession || !activeChatNeedsHistoryHydrate) return;');
    const end = home.indexOf('\n  }, [', start);
    const context = {
      ...c, canUseAgentRuntime: true, selectedPane: 'chat', activeChatSession,
      activeChatNeedsHistoryHydrate: true, deferActiveChatHistoryHydration: false,
      activeChatRuntimeSessionId: 'wechat-1', hydratePersistedChatSessionFromHistory: c.hydrate,
    };
    vm.runInNewContext(`(() => { ${home.slice(start, end)} })()`, context);
    await c.hydrate(args);
    resolve([]);
    await flush();
    expect(c.invoke.mock.calls).toEqual([
      ['history', { sessionId: 'wechat-1', warmContext: true }],
      ['history', { sessionId: 'wechat-1' }],
    ]);
    expect(c.chatHistoryRefreshQueuedRef.current.size).toBe(0);
    expect(c.chatHistoryHydratingRef.current.size).toBe(0);
  });
});

describe('HomePage WeChat live turn naming', () => {
  const setupLiveTurn = (messages = []) => {
    let state = [{ id: 'chat-1', runtimeSessionId: 'wechat-1', model: 'model-1', messages }];
    const immediate = vi.fn();
    const autoRename = vi.fn();
    const start = home.indexOf('  const beginWeChatLiveTurn = (payload, chatId) => {');
    const end = home.indexOf('\n  const removeChatHistoryLoading', start);
    const begin = vm.runInNewContext(`${home.slice(start, end)}; beginWeChatLiveTurn`, {
      chatSessionsRef: { current: state },
      chatPendingByRequestIdRef: { current: new Map() },
      weChatEphemeralMessageIdsRef: { current: new Map() },
      chatModel: 'model-1', chatModelMeta: {}, chatModelOptionsRef: { current: [] },
      DEFAULT_RUNTIME_AGENT_ID: 'agent-1', appStore: {},
      createMessageId: () => `msg-${Math.random()}`,
      setupChannelStream: () => ({ assistantMessageId: 'store-1' }),
      normalizeMessageModelMeta: () => null,
      applyImmediateChatTitleFromFirstUserMessage: immediate,
      triggerAutoRenameSessionTitle: autoRename,
      setChatSessions: (update) => { state = update(state); },
      sortChatSessions: (value) => value,
      setChatSessionSending: vi.fn(), setChatSessionInFlight: vi.fn(), setChatSessionFulfilled: vi.fn(),
    });
    return { begin, immediate, autoRename };
  };
  const payload = { requestId: 'req-1', sessionId: 'wechat-1', userMessage: { text: '帮我把这条视频加上字幕' } };

  it('names a WeChat-initiated first turn like a desktop one', () => {
    const c = setupLiveTurn();
    c.begin(payload, 'chat-1');
    expect(c.immediate).toHaveBeenCalledExactlyOnceWith('chat-1', '帮我把这条视频加上字幕');
    expect(c.autoRename).toHaveBeenCalledTimes(1);
    expect(c.autoRename.mock.calls[0][0]).toBe('chat-1');
    expect(c.autoRename.mock.calls[0][1]).toMatchObject({
      modelOverride: 'model-1', requireFirstUserMessageOnly: true,
      messagesOverride: [expect.objectContaining({ role: 'user', content: '帮我把这条视频加上字幕' })],
    });
  });

  it('leaves the title alone once the conversation already has user messages', () => {
    const c = setupLiveTurn([{ role: 'user', content: ' earlier ' }]);
    c.begin(payload, 'chat-1');
    expect(c.immediate).not.toHaveBeenCalled();
    expect(c.autoRename).not.toHaveBeenCalled();
  });
});
