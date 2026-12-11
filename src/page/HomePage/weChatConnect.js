export async function openWeChatChat(api, { openDialog, createChat, onError }) {
  try {
    if (!api) throw new Error('微信连接服务不可用，请重启应用后重试');
    const result = await api.getStatus();
    if (!result?.ok) throw new Error(result?.error || '读取微信状态失败');
    if (!result.data?.connected) {
      openDialog();
      return;
    }
    return createChat(result.data);
  } catch (error) {
    onError(error.message || String(error));
  }
}

export async function disconnectWeChat(api, { onDisconnected, onError }) {
  try {
    if (!api) throw new Error('微信连接服务不可用，请重启应用后重试');
    const result = await api.disconnect();
    if (!result?.ok) throw new Error(result?.error || '取消微信连接失败');
    onDisconnected();
  } catch (error) {
    onError(error.message || String(error));
  }
}
