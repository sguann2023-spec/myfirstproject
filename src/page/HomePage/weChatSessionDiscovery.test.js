import { describe, expect, it, vi } from 'vitest';
import { canReuseWeChatWorkspaceSession, createWeChatSessionDiscovery, getWeChatSessionBinding, getWeChatWorkspaceInheritance, isBackendWeChatSession, mergeBackendWeChatSession } from './weChatSessionDiscovery';

const wechat = (id = 'backend-1', extra = {}) => ({
  id,
  name: 'WeChat Alice',
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
  configuration: { selected_workspace_path: '/work/wechatclaw', wechat_channel_id: 'channel-1', wechat_chat_id: 'alice' },
  ...extra,
});

describe('backend WeChat session import', () => {
  it.each(['/work/wechatclaw/', 'C:\\work\\WeChatClaw\\', 'wechatclaw'])('recognizes workspace basename %s', (path) => {
    expect(isBackendWeChatSession(wechat('id', { configuration: { selected_workspace_path: path } }))).toBe(true);
  });

  it('recognizes explicit source ids without a workspace and rejects unrelated paths', () => {
    expect(isBackendWeChatSession({ configuration: { wechat_channel_id: 'channel', wechat_chat_id: 'chat' } })).toBe(true);
    for (const path of ['/wechatclaw/other', '/work/my-wechatclaw', '/work/normal']) {
      expect(isBackendWeChatSession({ configuration: { selected_workspace_path: path } })).toBe(false);
    }
    expect(isBackendWeChatSession({ configuration: { wechat_channel_id: 'channel' } })).toBe(false);
    expect(isBackendWeChatSession(null)).toBe(false);
  });

  it('supports canonical nested bindings and prefers them over legacy ids', () => {
    const session = wechat('id', { configuration: {
      wechat_channel: { channelId: ' new-channel ', chatId: ' new-chat ' },
      wechat_channel_id: 'old-channel', wechat_chat_id: 'old-chat',
    } });
    expect(isBackendWeChatSession(session)).toBe(true);
    expect(getWeChatSessionBinding(session)).toEqual({ channelId: 'new-channel', chatId: 'new-chat' });
    expect(isBackendWeChatSession({ configuration: { wechat_channel: { channelId: 'channel' } } })).toBe(false);
    expect(mergeBackendWeChatSession([], { ...session, agent_id: 'custom-wechat-agent' })[0].runtimeAgentId).toBe('custom-wechat-agent');
  });

  it('reuses the backend id and preserves metadata for persistence/history', () => {
    const backend = wechat();
    const [session] = mergeBackendWeChatSession([], backend);
    expect(session).toMatchObject({
      id: backend.id, runtimeSessionId: backend.id, title: backend.name,
      configuration: backend.configuration, accessible_paths: ['/work/wechatclaw'],
      historyLoaded: false, messages: [], createdAt: Date.parse(backend.created_at),
    });
    expect(mergeBackendWeChatSession([session], backend)).toHaveLength(1);
  });

  it('matches restored runtime ids without replacing frontend ids or local changes', () => {
    const existing = {
      id: 'local-1', runtimeSessionId: 'backend-1', title: 'Renamed', messages: [{ id: 'optimistic' }],
      historyLoaded: true, model: 'custom-model', pinnedImages: [{ id: 'image' }],
      configuration: { local_setting: true },
    };
    const [merged] = mergeBackendWeChatSession([existing], wechat());
    expect(merged).toMatchObject(existing);
    expect(merged.configuration).toMatchObject(wechat().configuration);
    expect(merged.messages).toBe(existing.messages);
  });

  it('does not import ordinary sessions, missing ids or frontend id collisions', () => {
    const sessions = [{ id: 'backend-1', runtimeSessionId: 'different' }];
    expect(mergeBackendWeChatSession(sessions, wechat())).toBe(sessions);
    expect(mergeBackendWeChatSession(sessions, { id: 'normal' })).toBe(sessions);
    expect(mergeBackendWeChatSession(sessions, wechat(''))).toBe(sessions);
  });

  it('retains imported agent_id through repeated metadata merges', () => {
    const backend = { ...wechat(), agent_id: 'custom-wechat-agent' };
    const imported = mergeBackendWeChatSession([], backend);
    expect(imported[0].runtimeAgentId).toBe(backend.agent_id);
    expect(mergeBackendWeChatSession(imported, wechat())[0].runtimeAgentId).toBe(backend.agent_id);
    expect(mergeBackendWeChatSession(imported, backend)).toHaveLength(1);
  });
});

describe('WeChat session discovery bridge', () => {
  it('scans all agents at startup and imports only WeChat sessions', async () => {
    const bridge = { listSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [
      { ...wechat(), agent_id: 'vectcut_claw_default' }, { id: 'ordinary', agent_id: 'other' },
      { ...wechat('backend-2'), agent_id: 'custom-wechat-agent', configuration: { wechat_channel: { channelId: 'channel', chatId: 'chat' } } },
    ] }) };
    const importSession = vi.fn();
    await createWeChatSessionDiscovery({ bridge, importSession }).discoverAll();
    expect(bridge.listSessions).toHaveBeenCalledWith({});
    expect(importSession.mock.calls.map(([session]) => session.id)).toEqual(['backend-1', 'backend-2']);
  });

  it('coalesces concurrent unknown events and retries failures', async () => {
    const bridge = { getSession: vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true, session: wechat() }) };
    const importSession = vi.fn(() => 'local-1');
    const discovery = createWeChatSessionDiscovery({ bridge, importSession });
    const first = discovery.discoverSession('backend-1');
    expect(discovery.discoverSession('backend-1')).toBe(first);
    await expect(first).rejects.toThrow('offline');
    await expect(discovery.discoverSession('backend-1')).resolves.toBe('local-1');
    expect(bridge.getSession).toHaveBeenCalledTimes(2);
    expect(importSession).toHaveBeenCalledTimes(1);
  });

  it('ignores mismatched responses and late results after disposal', async () => {
    let active = true;
    let resolve;
    const bridge = { getSession: vi.fn().mockResolvedValueOnce({ ok: true, session: wechat('other') }) };
    const importSession = vi.fn();
    const discovery = createWeChatSessionDiscovery({ bridge, importSession, isActive: () => active });
    await discovery.discoverSession('backend-1');
    bridge.getSession.mockImplementation(() => new Promise((done) => { resolve = done; }));
    const request = discovery.discoverSession('backend-1');
    await Promise.resolve();
    active = false;
    resolve({ ok: true, session: wechat() });
    await request;
    expect(importSession).not.toHaveBeenCalled();
  });

  it('handles missing bridges and reports unsuccessful responses', async () => {
    const importSession = vi.fn();
    const missing = createWeChatSessionDiscovery({ importSession });
    await missing.discoverAll();
    await missing.discoverSession('backend-1');
    const discovery = createWeChatSessionDiscovery({ bridge: { listSessions: async () => ({ ok: false, error: 'offline' }) }, importSession });
    await expect(discovery.discoverAll()).rejects.toThrow('offline');
    expect(importSession).not.toHaveBeenCalled();
  });
});

describe('WeChat workspace inheritance', () => {
  const path = '/work/wechatclaw';
  const bound = (id, chatId = 'alice') => ({
    id, runtimeAgentId: 'custom-agent',
    configuration: { selected_workspace_path: path, wechat_channel: { channelId: 'channel', chatId } },
  });

  it('inherits canonical binding and agent from the selected chat without sharing mutable binding objects', () => {
    const source = bound('source');
    const inheritance = getWeChatWorkspaceInheritance([source, bound('other', 'bob')], path, 'source');
    expect(inheritance).toEqual({ configuration: { wechat_channel: { channelId: 'channel', chatId: 'alice' } }, runtimeAgentId: 'custom-agent' });
    expect(inheritance.configuration.wechat_channel).not.toBe(source.configuration.wechat_channel);
  });

  it('inherits a unique binding even when a different space is selected and normalizes legacy ids', () => {
    const legacy = wechat();
    const inheritance = getWeChatWorkspaceInheritance([legacy], path + '/', 'elsewhere');
    expect(inheritance.configuration.wechat_channel).toEqual({ channelId: 'channel-1', chatId: 'alice' });
    expect(getWeChatWorkspaceInheritance([bound('one'), bound('two')], path, 'elsewhere')).not.toBeNull();
  });

  it('refuses missing or ambiguous bindings rather than creating an ordinary chat', () => {
    expect(() => getWeChatWorkspaceInheritance([], path, 'elsewhere')).toThrow();
    expect(() => getWeChatWorkspaceInheritance([bound('one'), bound('two', 'bob')], path, 'elsewhere')).toThrow();
    expect(() => getWeChatWorkspaceInheritance([bound('one'), { ...bound('two'), runtimeAgentId: 'different-agent' }], path, 'elsewhere')).toThrow();
    expect(getWeChatWorkspaceInheritance([], '/work/ordinary', 'elsewhere')).toBeNull();
    expect(getWeChatWorkspaceInheritance([], '', 'elsewhere')).toBeNull();
  });

  it('preserves bindings in renamed spaces and prevents reusing an unbound prewarmed chat', () => {
    const source = bound('source');
    source.configuration.selected_workspace_path = '/work/renamed';
    const inheritance = getWeChatWorkspaceInheritance([source], '/work/renamed', 'source');
    expect(canReuseWeChatWorkspaceSession(source, inheritance)).toBe(true);
    expect(canReuseWeChatWorkspaceSession({ configuration: { selected_workspace_path: '/work/renamed' } }, inheritance)).toBe(false);
    expect(canReuseWeChatWorkspaceSession(bound('other', 'bob'), inheritance)).toBe(false);
    expect(canReuseWeChatWorkspaceSession({ ...source, runtimeAgentId: 'another' }, inheritance)).toBe(false);
    expect(canReuseWeChatWorkspaceSession(source, null)).toBe(false);
    expect(canReuseWeChatWorkspaceSession({ id: 'ordinary' }, null)).toBe(true);
  });
});
