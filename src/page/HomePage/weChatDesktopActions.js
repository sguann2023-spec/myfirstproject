export function createWeChatDeliveryNotifier(warn) {
  const notified = new Set();
  return (payload) => {
    if (!['complete', 'delivery-error'].includes(payload?.type) || payload?.error?.code !== 'WECHAT_DELIVERY_FAILED') return;
    const requestId = String(payload.requestId || '').trim();
    const key = requestId || JSON.stringify([payload.sessionId, payload.turnId]);
    if (notified.has(key)) return;
    notified.add(key);
    if (notified.size > 500) notified.delete(notified.values().next().value);
    warn(String(payload.error.message || '').trim()
      || (payload.type === 'complete'
        ? '\u5fae\u4fe1\u56de\u4f20\u5931\u8d25\uff0cAgent \u4efb\u52a1\u5df2\u5b8c\u6210\uff0c\u8bf7\u52ff\u91cd\u590d\u6267\u884c\u4efb\u52a1\u3002'
        : '\u5fae\u4fe1\u56de\u4f20\u5931\u8d25\uff0c\u4e0d\u5f71\u54cd Agent \u4efb\u52a1\u72b6\u6001\uff0c\u8bf7\u52ff\u56e0\u6b64\u91cd\u590d\u6267\u884c\u4efb\u52a1\u3002'));
  };
}

export async function activateWeChatSession(bridge, sessionId) {
  if (!sessionId || typeof bridge?.updateSession !== 'function') {
    throw new Error('\u5fae\u4fe1\u4f1a\u8bdd\u6865\u63a5\u4e0d\u53ef\u7528');
  }
  // The existing preload bridge accepts one payload, not (id, updates).
  const result = await bridge.updateSession({ sessionId, activateWechat: true });
  if (!result?.ok) throw new Error(result?.error || '\u8bbe\u7f6e\u5fae\u4fe1\u5f53\u524d\u4f1a\u8bdd\u5931\u8d25');
  return result;
}
