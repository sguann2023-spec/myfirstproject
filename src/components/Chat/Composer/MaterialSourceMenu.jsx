import React from 'react';
import { Dropdown } from 'antd';
import { File, Folder } from 'lucide-react';

export default function MaterialSourceMenu({ children, onSelectFile, onSelectFolder, disabled = false }) {
  if (!onSelectFolder) return children;
  return (
    <Dropdown
      trigger={['click']}
      disabled={disabled}
      menu={{
        items: [
          { key: 'file', label: '添加文件', icon: <File size={16} /> },
          { key: 'folder', label: '添加文件夹', icon: <Folder size={16} /> },
        ],
        onClick: ({ key }) => {
          if (key === 'folder') onSelectFolder();
          else if (key === 'file') onSelectFile?.();
        },
      }}
    >
      {children}
    </Dropdown>
  );
}
