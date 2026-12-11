import React from 'react';
import { Modal } from 'antd';
import WeChatSettings from './WeChatSettings';
import './WeChatConnectDialog.css';

export default function WeChatConnectDialog({ open, onClose, onConnected }) {
  return <Modal title="微信助手" open={open} onCancel={onClose} footer={null}
    centered width={360} destroyOnHidden maskClosable={false} className="wechat-connect-dialog">
    {open && <WeChatSettings autoConnect compact onConnected={onConnected} />}
  </Modal>;
}
