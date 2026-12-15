// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WeChatSettings from './WeChatSettings';

vi.mock('antd', () => ({
  QRCode: ({ value }) => <div data-testid="qr">{value}</div>,
  Spin: () => <div>loading</div>,
  Typography: { Text: ({ children, ...props }) => <span {...props}>{children}</span> }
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
const poll = () => act(async () => vi.advanceTimersByTimeAsync(1000));

it('starts QR login automatically in the inline dialog and recovers the confirmed state', async () => {
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'scan-qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect />));
  expect(api.connect).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('scan-qr');
  expect(button('重新获取二维码')).toBeUndefined();
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'confirmed', connected: true, url: '' } });
  await poll();
  expect(container.textContent).toContain('微信助手已连接');
  expect(api.connect).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  expect(api.disconnect).not.toHaveBeenCalled();
});

it('refreshes an existing pending QR login every time the dialog opens', async () => {
  api.getStatus.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'existing-qr' } });
  api.connect.mockResolvedValueOnce({ ok: true, data: { status: 'pending', url: 'fresh-qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect />));
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('fresh-qr');
  expect(api.connect).toHaveBeenCalledTimes(1);
  await act(async () => root.render(null));
  api.connect.mockResolvedValueOnce({ ok: true, data: { status: 'pending', url: 'reopened-qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect />));
  expect(container.querySelector('[data-testid="qr"]').textContent).toBe('reopened-qr');
  expect(api.connect).toHaveBeenCalledTimes(2);
});

it.each(['expired', 'error'])('retries %s login by clicking the overlay on the original QR', async status => {
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'first-qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect />));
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
  await act(async () => root.render(<WeChatSettings autoConnect />));
  expect(api.connect).not.toHaveBeenCalled();
  expect(api.disconnect).not.toHaveBeenCalled();
});

it('notifies the dialog once after scan confirmation so it can close and create a chat', async () => {
  const onConnected = vi.fn();
  api.connect.mockResolvedValue({ ok: true, data: { status: 'pending', url: 'qr' } });
  await act(async () => root.render(<WeChatSettings autoConnect onConnected={onConnected} />));
  expect(onConnected).not.toHaveBeenCalled();
  api.getStatus.mockResolvedValue({ ok: true, data: { connected: true, status: 'confirmed', url: '' } });
  await poll();
  await poll();
  expect(onConnected).toHaveBeenCalledOnce();
});

it('surfaces an unavailable bridge in the retry overlay', async () => {
  delete window.electronAPI;
  await act(async () => root.render(<WeChatSettings autoConnect />));
  expect(container.querySelector('[aria-label="点击二维码重试"]').title).toContain('服务不可用');
});
