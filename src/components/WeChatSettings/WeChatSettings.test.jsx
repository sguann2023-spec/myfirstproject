// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WeChatSettings from './WeChatSettings';

vi.mock('antd', () => ({
  Alert: ({ message }) => <div role="alert">{message}</div>,
  Button: ({ children, type: _type, ...props }) => <button {...props}>{children}</button>,
  QRCode: ({ value }) => <div data-testid="qr">{value}</div>,
  Space: ({ children }) => <div>{children}</div>, Spin: () => <div>loading</div>,
  Typography: {
    Paragraph: ({ children }) => <p>{children}</p>,
    Text: ({ children, ...props }) => <span {...props}>{children}</span>
  }
}));
let root, container, api;
const disconnected = { status: 'disconnected', connected: false, url: '' };
const button = text => [...container.querySelectorAll('button')].find(item => item.textContent === text);
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  container = document.createElement('div'); document.body.appendChild(container);
  root = createRoot(container);
  api = { getStatus: vi.fn().mockResolvedValue({ ok: true, data: disconnected }), connect: vi.fn(), disconnect: vi.fn() };
  window.electronAPI = { wechatSettings: api };
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove(); delete window.electronAPI; delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  vi.useRealTimers();
});
const render = () => act(async () => root.render(<WeChatSettings />));
const poll = () => act(async () => vi.advanceTimersByTimeAsync(1000));

it('shows default binding, connects, displays QR and transitions to logged in', async () => {
  await render();
  expect(container.textContent).toContain('vectcut_claw_default');
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'https://wechat.test/qr' } });
  await act(async () => button('连接微信').click());
  expect(api.connect).toHaveBeenCalledWith();
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('https://wechat.test/qr');
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'confirmed', connected: true, userId: 'user', url: '' } });
  await poll();
  expect(container.textContent).toContain('已登录');
  expect(container.textContent).toContain('登录账号：user');
  expect(container.querySelector('[data-testid="qr"]')).toBeNull();
  expect(button('连接微信').disabled).toBe(true);
  api.disconnect.mockResolvedValue({ ok: true, data: disconnected });
  await act(async () => button('断开连接').click());
  expect(api.disconnect).toHaveBeenCalledWith();
  expect(container.textContent).toContain('未连接');
});
it('recovers pending login when tab is opened and stops polling on unmount without disconnecting', async () => {
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'existing-qr' } });
  await render();
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('existing-qr');
  await act(async () => root.unmount());
  const calls = api.getStatus.mock.calls.length;
  await poll();
  expect(api.getStatus).toHaveBeenCalledTimes(calls);
  expect(api.disconnect).not.toHaveBeenCalled();
});
it('keeps operation errors visible across status polls and permits retry', async () => {
  await render();
  api.connect.mockResolvedValue({ ok: false, error: '默认 Agent 未就绪' });
  await act(async () => button('连接微信').click());
  expect(container.querySelector('[role="alert"]').textContent).toBe('默认 Agent 未就绪');
  await poll();
  expect(container.querySelector('[role="alert"]').textContent).toBe('默认 Agent 未就绪');
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'new-qr' } });
  await act(async () => button('连接微信').click());
  expect(container.querySelector('[role="alert"]')).toBeNull();
});
it('shows asynchronous login failures and expired QR state', async () => {
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'qr' } });
  await render();
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'error', error: 'QR login failed', url: '' } });
  await poll();
  expect(container.querySelector('[role="alert"]').textContent).toBe('QR login failed');
  expect(container.querySelector('[data-testid="qr"]')).toBeNull();
  expect(button('重新连接').disabled).toBe(false);
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'expired', url: '' } });
  await poll();
  expect(container.textContent).toContain('二维码已过期');
});
it('reports unavailable bridge and rejected status requests without crashing', async () => {
  delete window.electronAPI;
  await render();
  expect(container.querySelector('[role="alert"]').textContent).toContain('服务不可用');
  expect(button('连接微信').disabled).toBe(true);
  window.electronAPI = { wechatSettings: api };
  api.getStatus.mockRejectedValue(new Error('IPC failed'));
  await render();
  expect(container.querySelector('[role="alert"]').textContent).toBe('IPC failed');
});

it('starts QR login automatically in the inline dialog and recovers the confirmed state', async () => {
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'scan-qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect compact />));
  expect(api.connect).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('scan-qr');
  expect(container.textContent).not.toContain('等待微信扫码确认');
  expect(container.textContent).not.toContain('请使用微信扫描二维码并确认登录');
  expect(button('重新获取二维码')).toBeUndefined();
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'confirmed', connected: true, url: '' } });
  await poll();
  expect(container.textContent).toContain('微信助手已连接');
  expect(container.textContent).not.toContain('对话会自动出现在任务列表中');
  expect(api.connect).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  expect(api.disconnect).not.toHaveBeenCalled();
});

it('refreshes an existing pending QR login every time the dialog opens', async () => {
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'existing-qr' } });
  api.connect.mockResolvedValueOnce({ ok: true, data: { status: 'pending', url: 'fresh-qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect compact />));
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('fresh-qr');
  expect(api.connect).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  api.connect.mockResolvedValueOnce({ ok: true, data: { status: 'pending', url: 'reopened-qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect compact />));
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('reopened-qr');
  expect(api.connect).toHaveBeenCalledTimes(2);
});

it.each(['expired', 'error'])('retries %s login by clicking the overlay on the original QR', async status => {
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'first-qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect compact />));
  api.getStatus.mockResolvedValue({ ok: true, data: { status, url: '', error: status === 'error' ? 'network error' : '' } });
  await poll();
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('first-qr');
  const retry = container.querySelector('[aria-label="点击二维码重试"]');
  expect(retry.textContent).toContain('请点击重试');
  expect(retry.parentElement.className).toBe('wechat-connect-qr');
  expect(button('重新获取二维码')).toBeUndefined();
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'retry-qr' } });
  await act(async () => { retry.click(); retry.click(); });
  expect(api.connect).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('retry-qr');
  expect(container.querySelector('[aria-label="点击二维码重试"]')).toBeNull();
});

it('does not force a connected account to log in again on dialog open', async () => {
  api.getStatus.mockResolvedValue({ ok: true, data: { connected: true, status: 'confirmed', url: '' } });
  await act(async () => root.render(<WeChatSettings autoConnect compact />));
  expect(api.connect).not.toHaveBeenCalled();
  expect(api.disconnect).not.toHaveBeenCalled();
});

it('notifies the dialog once after scan confirmation so it can close and create a chat', async () => {
  const onConnected = vi.fn();
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect compact onConnected={onConnected} />));
  expect(onConnected).not.toHaveBeenCalled();
  api.getStatus.mockResolvedValue({ ok: true, data: { connected: true, status: 'confirmed', url: '' } });
  await poll();
  await poll();
  expect(onConnected).toHaveBeenCalledOnce();
  expect(container.textContent).not.toContain('请在微信中给助手发送消息');
});
