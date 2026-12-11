import { expect, it, vi } from 'vitest';
import { disconnectWeChat, openWeChatChat } from './weChatConnect';

it.each([false, true])('checks actual connectivity before choosing a chat or QR dialog: %s', async connected => {
  const api = { getStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected } }) };
  const callbacks = { openDialog: vi.fn(), createChat: vi.fn(), onError: vi.fn() };
  await openWeChatChat(api, callbacks);
  expect(api.getStatus).toHaveBeenCalledWith();
  expect(callbacks.openDialog).toHaveBeenCalledTimes(connected ? 0 : 1);
  expect(callbacks.createChat).toHaveBeenCalledTimes(connected ? 1 : 0);
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it('surfaces bridge failures rather than silently doing nothing', async () => {
  const callbacks = { openDialog: vi.fn(), createChat: vi.fn(), onError: vi.fn() };
  await openWeChatChat({ getStatus: vi.fn().mockResolvedValue({ ok: false, error: 'unavailable' }) }, callbacks);
  expect(callbacks.onError).toHaveBeenCalledWith('unavailable');
  expect(callbacks.createChat).not.toHaveBeenCalled();
});

it('disconnects through the fixed API and reports success', async () => {
  const api = { disconnect: vi.fn().mockResolvedValue({ ok: true }) };
  const callbacks = { onDisconnected: vi.fn(), onError: vi.fn() };
  await disconnectWeChat(api, callbacks);
  expect(api.disconnect).toHaveBeenCalledWith();
  expect(callbacks.onDisconnected).toHaveBeenCalledOnce();
  expect(callbacks.onError).not.toHaveBeenCalled();
});

it('reports disconnect errors without declaring the connection cancelled', async () => {
  const callbacks = { onDisconnected: vi.fn(), onError: vi.fn() };
  await disconnectWeChat({ disconnect: vi.fn().mockResolvedValue({ ok: false, error: 'failed' }) }, callbacks);
  expect(callbacks.onError).toHaveBeenCalledWith('failed');
  expect(callbacks.onDisconnected).not.toHaveBeenCalled();
});
