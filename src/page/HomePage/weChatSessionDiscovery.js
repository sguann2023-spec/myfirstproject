const text = (value) => String(value ?? '').trim();
const workspacePath = (session) => text(session?.configuration?.selected_workspace_path || session?.selected_workspace_path)
  .replace(/\\/g, '/').replace(/\/+$/, '');

export function getWeChatSessionBinding(session) {
  const configuration = session?.configuration;
  const binding = configuration?.wechat_channel;
  if (text(binding?.channelId) && text(binding?.chatId)) {
    return { channelId: text(binding.channelId), chatId: text(binding.chatId) };
  }
  if (text(configuration?.wechat_channel_id) && text(configuration?.wechat_chat_id)) {
    return { channelId: text(configuration.wechat_channel_id), chatId: text(configuration.wechat_chat_id) };
  }
  return null;
}

export function isBackendWeChatSession(session) {
  return workspacePath(session).split('/').pop()?.toLowerCase() === 'wechatclaw'
    || Boolean(getWeChatSessionBinding(session));
}

export function getWeChatWorkspaceInheritance(sessions, path, activeChatId, connectedChannel) {
  const normalizedPath = text(path).replace(/\\/g, '/').replace(/\/+$/, '');
  if (!normalizedPath) return null;
  const candidates = sessions.filter((session) => (
    (workspacePath(session) || text(session.accessible_paths?.[0]).replace(/\\/g, '/').replace(/\/+$/, '')) === normalizedPath
  ));
  const bound = candidates.filter((session) => getWeChatSessionBinding(session));
  const active = bound.find((session) => session.id === activeChatId);
  const bindings = new Set(bound.map((session) => JSON.stringify([
    text(session.runtimeAgentId || session.agent_id), getWeChatSessionBinding(session),
  ])));
  if (!active && bindings.size > 1) {
    throw new Error('\u8be5\u7a7a\u95f4\u7ed1\u5b9a\u591a\u4e2a\u5fae\u4fe1\u4f1a\u8bdd\uff0c\u8bf7\u5148\u9009\u4e2d\u9700\u8981\u7ee7\u627f\u7684\u5fae\u4fe1\u5bf9\u8bdd');
  }
  const source = active || bound[0];
  if (!source) {
    if (normalizedPath.split('/').pop()?.toLowerCase() === 'wechatclaw') {
      // A connected channel can create its first chat before a sender binding exists.
      if (connectedChannel?.connected && text(connectedChannel.channelId) && text(connectedChannel.agentId)) {
        return {
          configuration: { wechat_channel_id: text(connectedChannel.channelId) },
          runtimeAgentId: text(connectedChannel.agentId),
        };
      }
      throw new Error('\u5fae\u4fe1\u7a7a\u95f4\u7ed1\u5b9a\u5c1a\u672a\u52a0\u8f7d\uff0c\u8bf7\u5148\u6253\u5f00\u5fae\u4fe1\u5bf9\u8bdd\u540e\u518d\u65b0\u5efa');
    }
    return null;
  }
  return {
    configuration: { wechat_channel: getWeChatSessionBinding(source) },
    runtimeAgentId: text(source.runtimeAgentId || source.agent_id),
  };
}

export function canReuseWeChatWorkspaceSession(session, inheritance) {
  const binding = getWeChatSessionBinding(session);
  const expected = getWeChatSessionBinding(inheritance);
  if (!expected && text(inheritance?.configuration?.wechat_channel_id)) {
    return !binding && text(session?.configuration?.wechat_channel_id) === text(inheritance.configuration.wechat_channel_id)
      && text(session.runtimeAgentId || session.agent_id) === text(inheritance.runtimeAgentId);
  }
  if (!expected) return !isBackendWeChatSession(session);
  return binding?.channelId === expected.channelId && binding?.chatId === expected.chatId
    && text(session.runtimeAgentId || session.agent_id) === text(inheritance.runtimeAgentId);
}

const timestamp = (value, fallback) => {
  const parsed = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export function mergeBackendWeChatSession(sessions, backendSession, now = Date.now()) {
  const runtimeSessionId = text(backendSession?.id);
  if (!runtimeSessionId || !isBackendWeChatSession(backendSession)) return sessions;
  const existing = sessions.find((session) => text(session.runtimeSessionId) === runtimeSessionId);
  // Do not steal a local entry whose frontend id happens to match a backend id.
  if (!existing && sessions.some((session) => session.id === runtimeSessionId)) return sessions;
  const path = workspacePath(backendSession);
  const configuration = {
    ...existing?.configuration,
    ...backendSession.configuration,
    ...(path ? { selected_workspace_path: path } : {}),
  };
  const metadata = {
    configuration,
    runtimeAgentId: text(backendSession.agent_id) || existing?.runtimeAgentId || '',
    accessible_paths: Array.isArray(backendSession.accessible_paths)
      ? [...backendSession.accessible_paths] : (existing?.accessible_paths || (path ? [path] : [])),
  };
  if (existing) {
    return sessions.map((session) => session === existing ? { ...session, ...metadata } : session);
  }
  const createdAt = timestamp(backendSession.created_at, now);
  const updatedAt = timestamp(backendSession.updated_at, createdAt);
  return [...sessions, {
    ...metadata,
    id: runtimeSessionId,
    runtimeSessionId,
    title: text(backendSession.name || backendSession.title) || '\u5fae\u4fe1\u4f1a\u8bdd',
    titleAutoGenerated: false,
    createdAt,
    updatedAt,
    lastUserMessageAt: updatedAt,
    pinnedDrafts: [],
    pinnedAudios: [],
    pinnedImages: [],
    pinnedVideos: [],
    historyLoaded: false,
    messages: [],
    model: typeof backendSession.model === 'string' ? backendSession.model : '',
    modelThinkingLevels: {},
  }];
}

export function createWeChatSessionDiscovery({ bridge, importSession, isActive = () => true }) {
  const pending = new Map();
  const accept = (session) => isActive() && isBackendWeChatSession(session)
    ? importSession(session) : undefined;
  return {
    async discoverAll() {
      if (typeof bridge?.listSessions !== 'function') return;
      const result = await bridge.listSessions({});
      if (!isActive()) return;
      if (!result?.ok) throw new Error(result?.error || 'Session discovery failed');
      for (const session of result.sessions || []) accept(session);
    },
    discoverSession(sessionId) {
      const id = text(sessionId);
      if (!id || !isActive() || typeof bridge?.getSession !== 'function') return Promise.resolve();
      if (pending.has(id)) return pending.get(id);
      const request = Promise.resolve().then(() => bridge.getSession(id)).then((result) => {
        if (!isActive()) return;
        if (!result?.ok) throw new Error(result?.error || 'Session discovery failed');
        // An event must never import a different session returned by the bridge.
        if (text(result.session?.id) !== id) return;
        return accept(result.session);
      }).finally(() => pending.delete(id));
      pending.set(id, request);
      return request;
    },
  };
}
