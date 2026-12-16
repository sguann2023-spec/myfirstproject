import React from 'react';
import './MotionPreview.css';

// 预览页是独立渲染进程里的独立入口；AI 的组件代码只在这里跑，卡死不会冻住主界面。
const PREVIEW_PARTITION = 'vectcut-motion-preview';

const getPreviewPageUrl = () => {
  try {
    return new URL('preview.html', window.location.href).toString();
  } catch (_error) {
    return 'preview.html';
  }
};

const reportWebContents = (webview) => {
  try {
    const webContentsId = Number(webview?.getWebContentsId?.() || 0);
    if (webContentsId > 0) void window.api?.preview?.attachWebview?.(webContentsId);
  } catch (_error) {
    // webview 尚未 attach，等 dom-ready 再上报
  }
};

export default function MotionPreview() {
  const webviewRef = React.useRef(null);
  const url = React.useMemo(getPreviewPageUrl, []);

  React.useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return undefined;
    const handleDomReady = () => reportWebContents(webview);
    webview.addEventListener('dom-ready', handleDomReady);
    handleDomReady();
    return () => webview.removeEventListener('dom-ready', handleDomReady);
  }, []);

  return (
    <div className="chat-motion-preview">
      <webview ref={webviewRef} className="chat-motion-preview__webview" src={url} partition={PREVIEW_PARTITION} />
    </div>
  );
}
