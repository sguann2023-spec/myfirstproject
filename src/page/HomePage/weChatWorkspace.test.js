import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { canReuseWeChatWorkspaceSession, getWeChatSessionBinding, getWeChatWorkspaceInheritance, isBackendWeChatSession } from './weChatSessionDiscovery';
import { disconnectWeChat, openWeChatChat } from './weChatConnect';

const home = fs.readFileSync(new URL('./HomePage.jsx', import.meta.url), 'utf8');
const path = '/work/wechatclaw';
const bound = (id = 'source', chatId = 'alice') => ({
  id, runtimeSessionId: `runtime-${id}`, runtimeAgentId: 'custom-wechat-agent',
  title: 'WeChat', messages: [{ id: 'message' }], model: 'custom-model', modelThinkingLevels: { level: 'high' },
  configuration: { selected_workspace_path: path, wechat_channel: { channelId: 'channel', chatId } },
});

function setupCreate(sessions, activeId = sessions[0]?.id) {
  let state = sessions;
  let selected = activeId;
  const warning = vi.fn();
  const setWeChatConnectOpen = vi.fn();
  const createEmptyChatSession = vi.fn((options) => ({
    id: 'new-1', messages: [], ...options,
    configuration: { ...options.configuration, selected_workspace_path: options.workspacePath },
  }));
  const freshStart = home.indexOf('const isFreshBeginnerGuideChatSession =');
  const freshEnd = home.indexOf('const sortChatSessions =', freshStart);
  const isFreshBeginnerGuideChatSession = vm.runInNewContext(
    `${home.slice(freshStart, freshEnd)}; isFreshBeginnerGuideChatSession`,
    { DEFAULT_CHAT_TITLE: 'New chat' },
  );
  const context = {
    normalizeLocalPath: (value) => value.replace(/\\/g, '/'), chatSessionsRef: { current: sessions }, chatSessions: sessions,
    getWeChatWorkspaceInheritance, canReuseWeChatWorkspaceSession, isFreshBeginnerGuideChatSession,
    getSessionWorkspacePath: (session) => session.configuration?.selected_workspace_path || '',
    activeChatId: activeId, activeChatSession: sessions.find((session) => session.id === activeId),
    chatSessionSendingMap: {}, chatSessionInFlightMap: {}, chatWorkspaceStatusMap: {}, DEFAULT_CHAT_TITLE: 'New chat',
    setChatSessions: (update) => { state = update(state); }, setActiveChatId: (id) => { selected = id; },
    setChatSessionSending: vi.fn(), setChatSessionInFlight: vi.fn(), setChatSessionFulfilled: vi.fn(),
    ipcRenderer: { send: vi.fn() },
    window: { toast: { warning }, electronAPI: { wechatSettings: {
      getStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: false } }),
      disconnect: vi.fn().mockResolvedValue({ ok: true }),
    } } }, createEmptyChatSession, disconnectWeChat, openWeChatChat, setWeChatConnectOpen, getWeChatSessionBinding,
  };
  const start = home.indexOf('  const handleCreateChatSession =');
  const end = home.indexOf('  const prepareQuickSkillTargetSession =', start);
  const create = vm.runInNewContext(`${home.slice(start, end)}; handleCreateChatSession`, context);
  return { create, createEmptyChatSession, warning, setWeChatConnectOpen, api: context.window.electronAPI.wechatSettings, send: context.ipcRenderer.send, state: () => state, selected: () => selected };
}

it('opens the inline WeChat scan dialog from the empty reserved workspace without creating a session', async () => {
  const app = setupCreate([]);
  await app.create({ source: 'wechat-connect', workspacePath: 'wechatclaw' });
  expect(app.setWeChatConnectOpen).toHaveBeenCalledExactlyOnceWith(true);
  expect(app.send).not.toHaveBeenCalled();
  expect(app.createEmptyChatSession).not.toHaveBeenCalled();
  expect(app.warning).not.toHaveBeenCalled();
  expect(home).toContain('weChatWorkspacePath={weChatWorkspacePath}');
});

it('opens the scan dialog explicitly from the connection menu without creating a chat', () => {
  const app = setupCreate([bound()]);
  app.create({ source: 'wechat-menu-connect', workspacePath: path });
  expect(app.setWeChatConnectOpen).toHaveBeenCalledExactlyOnceWith(true);
  expect(app.createEmptyChatSession).not.toHaveBeenCalled();
});

it('disconnects from the menu without changing or deleting chat history', async () => {
  const sessions = [bound()];
  const app = setupCreate(sessions);
  await app.create({ source: 'wechat-disconnect', workspacePath: path });
  expect(app.setWeChatConnectOpen).toHaveBeenCalledExactlyOnceWith(false);
  expect(app.state()).toBe(sessions);
  expect(app.createEmptyChatSession).not.toHaveBeenCalled();
  expect(app.warning).not.toHaveBeenCalled();
});

it('creates and reuses the first chat after connection even before a WeChat sender binding exists', async () => {
  const app = setupCreate([]);
  app.api.getStatus.mockResolvedValue({ ok: true, data: {
    connected: true, channelId: 'channel', agentId: 'vectcut_claw_default',
  } });
  await app.create({ source: 'wechat-connect', workspacePath: path });
  expect(app.selected()).toBe('new-1');
  expect(app.state()).toHaveLength(1);
  expect(app.state()[0]).toMatchObject({ runtimeAgentId: 'vectcut_claw_default', configuration: {
    selected_workspace_path: path, wechat_channel_id: 'channel',
  } });
  expect(app.setWeChatConnectOpen).not.toHaveBeenCalled();
  await app.create({ source: 'wechat-connect', workspacePath: path });
  expect(app.createEmptyChatSession).toHaveBeenCalledOnce();
  expect(app.state()).toHaveLength(1);
  expect(app.warning).not.toHaveBeenCalled();
});

describe('HomePage workspace new-chat binding', () => {
  it('keeps inherited configuration and agent in the real empty-session factory', () => {
    const start = home.indexOf('const createEmptyChatSession =');
    const end = home.indexOf('const buildImmediateChatTitleFromUserMessage =', start);
    const factory = vm.runInNewContext(`${home.slice(start, end)}; createEmptyChatSession`, {
      normalizeLocalPath: (value) => value, createChatId: () => 'new-1', DEFAULT_CHAT_TITLE: 'New chat',
    });
    const inherited = getWeChatWorkspaceInheritance([bound()], path, 'source');
    const session = factory({ workspacePath: path, ...inherited });
    expect(session).toMatchObject({
      id: 'new-1', runtimeSessionId: '', runtimeAgentId: 'custom-wechat-agent', accessible_paths: [path],
      configuration: { selected_workspace_path: path, wechat_channel: { channelId: 'channel', chatId: 'alice' } },
    });
    expect(isBackendWeChatSession(session)).toBe(true);
  });

  it('inherits selected WeChat binding, agent and model when creating within its space', () => {
    const source = bound();
    const c = setupCreate([source, bound('other', 'bob')]);
    c.create({ source: 'chat-history-group-new', workspacePath: path });
    expect(c.createEmptyChatSession).toHaveBeenCalledWith({
      workspacePath: path, runtimeAgentId: 'custom-wechat-agent',
      configuration: { wechat_channel: { channelId: 'channel', chatId: 'alice' } },
      model: 'custom-model', modelThinkingLevels: { level: 'high' },
    });
    expect(c.selected()).toBe('new-1');
    expect(c.state()).toHaveLength(3);
  });

  it('does not reuse an ordinary empty chat prewarmed in the WeChat space', () => {
    const ordinary = { id: 'empty', title: 'New chat', messages: [], configuration: { selected_workspace_path: path } };
    const c = setupCreate([ordinary, bound()]);
    c.create({ workspacePath: path });
    expect(c.createEmptyChatSession).toHaveBeenCalledTimes(1);
    expect(c.selected()).toBe('new-1');
  });

  it('reuses only an empty chat with the same binding and agent', () => {
    const empty = { ...bound('empty'), title: 'New chat', messages: [], lastUserMessageAt: 0 };
    const c = setupCreate([bound(), empty]);
    c.create({ workspacePath: path });
    expect(c.createEmptyChatSession).not.toHaveBeenCalled();
    expect(c.selected()).toBe('empty');
    expect(c.state()[1].configuration.wechat_channel).toEqual({ channelId: 'channel', chatId: 'alice' });
  });

  it('warns without mutating state when the space binding is missing or ambiguous', () => {
    for (const sessions of [[], [bound('one'), bound('two', 'bob')]]) {
      const c = setupCreate(sessions, 'elsewhere');
      c.create({ workspacePath: path });
      expect(c.warning).toHaveBeenCalledTimes(1);
      expect(c.createEmptyChatSession).not.toHaveBeenCalled();
      expect(c.state()).toBe(sessions);
    }
  });

  it('does not carry WeChat binding into a global new chat or another ordinary space', () => {
    for (const metadata of [{}, { workspacePath: '/work/ordinary' }]) {
      const c = setupCreate([bound()]);
      c.create(metadata);
      expect(c.createEmptyChatSession.mock.calls[0][0].configuration).toBeUndefined();
      expect(c.createEmptyChatSession.mock.calls[0][0].runtimeAgentId).toBeUndefined();
    }
  });
});

describe('HomePage backend session creation', () => {
  it('passes inherited binding and original agent to createSession and reuses the resulting runtime id', async () => {
    const source = { ...bound('new-1'), runtimeSessionId: '' };
    const bridge = {
      createSession: vi.fn().mockResolvedValue({ ok: true, session: { id: 'created-runtime' } }),
      subscribe: vi.fn().mockResolvedValue({ ok: true }),
    };
    let state = [source];
    const context = {
      canUseAgentRuntime: true,
      chatEnsuringAgentSessionByChatIdRef: { current: new Map() }, chatAgentSessionIdByChatIdRef: { current: new Map() },
      chatIdByAgentSessionIdRef: { current: new Map() }, chatSessionsRef: { current: state },
      getSessionWorkspacePath: (session) => session.configuration.selected_workspace_path,
      getAgentApiKeyFromLoginState: async () => 'key', buildProvidersState: () => ({}),
      chatModelOptions: ['model'], CHAT_MODELS: ['model'], customChatModels: { models: [] }, chatModel: 'model',
      DEFAULT_RUNTIME_AGENT_ID: 'vectcut_claw_default', VECTCUT_ANTHROPIC_API_BASE_URL: 'https://example.test',
      window: { electronAPI: { cherryChatStream: bridge } },
      setChatSessions: (update) => { state = update(state); context.chatSessionsRef.current = state; },
    };
    const start = home.indexOf('  const ensureAgentSessionForChat =');
    const end = home.indexOf('\n  useEffect(', start);
    const ensure = vm.runInNewContext(`${home.slice(start, end)}; ensureAgentSessionForChat`, context);
    await expect(ensure(source.id)).resolves.toBe('created-runtime');
    expect(bridge.createSession.mock.calls[0][0]).toMatchObject({
      agent_id: 'custom-wechat-agent', accessible_paths: [path],
      configuration: { selected_workspace_path: path, wechat_channel: { channelId: 'channel', chatId: 'alice' } },
    });
    await expect(ensure(source.id)).resolves.toBe('created-runtime');
    expect(bridge.createSession).toHaveBeenCalledTimes(1);
    expect(bridge.subscribe).toHaveBeenCalledWith('created-runtime');
  });
});

describe('HomePage desktop return notice', () => {
  it('renders desktop text/reply return and activation controls only for WeChat sessions', () => {
    const start = home.indexOf('              {isBackendWeChatSession(activeChatSession) && (');
    const end = home.indexOf('\n              <Chat', start);
    const expression = home.slice(start, end).trim().slice(1, -1);
    const code = ts.transpileModule(`const notice = (${expression}); notice;`, {
      compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const context = { React, isBackendWeChatSession, getWeChatSessionBinding, activeChatSession: bound(), weChatActivating: false, handleActivateWeChatSession: vi.fn() };
    const notice = vm.runInNewContext(code, context);
    expect(notice.props.role).toBe('note');
    const [text, button] = notice.props.children;
    expect(text.props.children).toContain('桌面端发送的文本与 Agent 回复会回传微信');
    expect(button.props.children).toBe('设为微信当前会话');
    expect(button.props.disabled).toBe(false);
    expect(button.props.onClick).toBe(context.handleActivateWeChatSession);
    expect(vm.runInNewContext(code, { ...context, weChatActivating: true }).props.children[1].props.disabled).toBe(true);
    expect(vm.runInNewContext(code, { ...context, activeChatSession: { configuration: { selected_workspace_path: path } } }).props.children[1].props.disabled).toBe(true);
    expect(vm.runInNewContext(code, { ...context, activeChatSession: { id: 'ordinary' } })).toBe(false);
  });
});
