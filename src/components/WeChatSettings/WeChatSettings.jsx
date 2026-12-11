import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, QRCode, Space, Spin, Typography } from 'antd';
import { RotateCw } from 'lucide-react';

const labels = {
  disconnected: '未连接', pending: '等待微信扫码确认', confirmed: '已登录',
  expired: '二维码已过期，请重新连接', error: '连接失败', connecting: '正在连接'
};

export default function WeChatSettings({ autoConnect = false, compact = false, onConnected }) {
  const [state, setState] = useState({ status: 'disconnected', url: '' });
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(false);
  const mutating = useRef(false);
  const autoStarted = useRef(false);
  const lastQrUrl = useRef('');
  const operationVersion = useRef(0);
  const connectedNotified = useRef(false);
  const api = window.electronAPI?.wechatSettings;

  useEffect(() => {
    mounted.current = true;
    let stopped = false;
    let timer;
    const poll = async () => {
      try {
        if (!api) throw new Error('微信连接服务不可用，请重启应用后重试');
        if (!mutating.current) {
          const version = operationVersion.current;
          const result = await api.getStatus();
          if (!stopped && !mutating.current && version === operationVersion.current) {
            if (!result?.ok) throw new Error(result?.error || '读取微信状态失败');
            if (result.data.url) lastQrUrl.current = result.data.url;
            setState(result.data);
            setError(result.data.error || '');
          }
        }
      } catch (err) {
        if (!stopped) setError(err.message || String(err));
      } finally {
        if (!stopped) {
          setLoading(false);
          timer = setTimeout(poll, 1000);
        }
      }
    };
    void poll();
    return () => { stopped = true; mounted.current = false; clearTimeout(timer); };
  }, [api]);

  const run = async action => {
    if (mutating.current || !api) return;
    mutating.current = true;
    operationVersion.current += 1;
    setBusy(true);
    setError('');
    setActionError('');
    if (action === 'connect') setState({ status: 'connecting', url: '' });
    try {
      const result = await api[action]();
      if (!result?.ok) throw new Error(result?.error || '微信操作失败');
      if (mounted.current) {
        if (result.data.url) lastQrUrl.current = result.data.url;
        setState(result.data); setError(result.data.error || '');
      }
    } catch (err) {
      if (mounted.current) { setActionError(err.message || String(err)); setState({ status: 'error', url: '' }); }
    } finally {
      mutating.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  useEffect(() => {
    if (!autoConnect || loading || !api || autoStarted.current) return;
    autoStarted.current = true;
    if (!state.connected) {
      lastQrUrl.current = '';
      void run('connect');
    }
  }, [autoConnect, loading, api, state.connected, state.status, state.url, error]);

  useEffect(() => {
    if (!compact || !state.connected || connectedNotified.current || !onConnected) return;
    connectedNotified.current = true;
    onConnected();
  }, [compact, state.connected, onConnected]);

  const qrFailed = Boolean(actionError || error || state.status === 'expired' || state.status === 'error');
  if (compact) return <div className="wechat-connect-panel">
    <Typography.Text role="status">{state.connected ? '微信助手已连接' : '微信扫一扫'}</Typography.Text>
    {!state.connected && <div className="wechat-connect-qr">
      {lastQrUrl.current && <QRCode value={lastQrUrl.current} size={260} bordered={false} />}
      {qrFailed && !busy && !loading ? <button type="button" className="wechat-connect-qr__retry"
        aria-label="点击二维码重试" title={actionError || error || '二维码已过期'}
        disabled={!api} onClick={() => run('connect')}>
        <RotateCw size={38} aria-hidden="true" />
        <span>{state.status === 'expired' ? 'QR code expired' : '连接失败'}</span>
        <span>请点击重试</span>
      </button> : (busy || loading || !lastQrUrl.current) && <div className="wechat-connect-qr__loading"><Spin /></div>}
    </div>}
  </div>;

  return <Space direction="vertical" size="large" style={{ width: '100%' }}>
    <Typography.Paragraph>微信消息由默认 Agent 处理（vectcut_claw_default），无需另行绑定。</Typography.Paragraph>
    <Typography.Text role="status">{loading ? '正在读取微信状态' : labels[state.status] || '正在连接'}</Typography.Text>
    {(actionError || error) && <Alert type="error" showIcon message={actionError || error} />}
    {state.url && state.status === 'pending' && <>
      <QRCode value={state.url} size={220} />
      <Typography.Text>请使用微信扫描二维码并确认登录。</Typography.Text>
    </>}
    {state.userId && state.connected && <Typography.Text>登录账号：{state.userId}</Typography.Text>}
    {(busy || loading) && <Spin />}
    <Space>
      <Button type="primary" disabled={!api || busy || loading || state.connected} onClick={() => run('connect')}>
        {state.status === 'pending' || state.status === 'expired' || state.status === 'error' ? '重新连接' : '连接微信'}
      </Button>
      <Button disabled={!api || busy || loading || state.status === 'disconnected'} onClick={() => run('disconnect')}>断开连接</Button>
    </Space>
    <Typography.Paragraph type="secondary">断开连接会停止接收微信消息，保留本地登录凭据以便下次连接。</Typography.Paragraph>
  </Space>;
}
