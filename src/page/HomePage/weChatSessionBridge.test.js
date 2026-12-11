import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { createWeChatSessionDiscovery } from './weChatSessionDiscovery';

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
const agentSessions = [
  { id: 'default-wechat', agent_id: 'vectcut_claw_default', configuration: { selected_workspace_path: '/work/wechatclaw' } },
  { id: 'custom-wechat', agent_id: 'wechat-agent', configuration: { wechat_channel: { channelId: 'channel', chatId: 'alice' } } },
  { id: 'ordinary', agent_id: 'another-agent', configuration: { selected_workspace_path: '/work/ordinary' } },
];

describe('WeChat discovery across actual listSessions bridge paths', () => {
  it.each(['../../preload/index.ts', '../../preload.js'])('keeps all-agent discovery through %s', async (preloadPath) => {
    // Execute only the read-only handler and preload list function, without importing Electron or backend services.
    const backend = read('../../main/services/agents/services/channels/sessionStreamIpc.ts');
    const start = backend.indexOf('  const handleSessionList =');
    const end = backend.indexOf('  const handleSessionMessageList =', start);
    const listSessions = vi.fn(async (agentId) => ({
      sessions: agentId ? agentSessions.filter((session) => session.agent_id === agentId) : agentSessions,
      total: agentSessions.length,
    }));
    const handler = vm.runInNewContext(ts.transpileModule(`${backend.slice(start, end)}; handleSessionList`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, { sessionService: { listSessions } });
    const preload = read(preloadPath);
    const declaration = preload.match(/listSessions: ([^\n]+),\n/)?.[1];
    expect(declaration).toBeTruthy();
    const invoke = vi.fn((_, payload) => handler(undefined, payload));
    const bridgeFunction = vm.runInNewContext(ts.transpileModule(`const list = ${declaration}; list;`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, {
      ipcRenderer: { invoke }, channels: { SessionList: 'list' }, IpcChannel: { CherryChatStream_SessionList: 'list' },
    });
    const importSession = vi.fn();
    await createWeChatSessionDiscovery({ bridge: { listSessions: bridgeFunction }, importSession }).discoverAll();
    expect(invoke).toHaveBeenCalledWith('list', {});
    expect(listSessions).toHaveBeenCalledWith(undefined);
    expect(importSession.mock.calls.map(([session]) => session.id)).toEqual(['default-wechat', 'custom-wechat']);
  });
});
