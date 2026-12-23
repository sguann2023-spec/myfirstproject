import { electronStore } from './electronStore';
import { detectJianyingPaths } from './jianyingPathDetector';

const ipcInvoke = (channel, data) => {
  if (window.ipc?.invoke) return window.ipc.invoke(channel, data);
  try {
    const { ipcRenderer } = window.require('electron');
    if (ipcRenderer?.invoke) return ipcRenderer.invoke(channel, data);
  } catch {}
  return Promise.reject(new Error('IPC unavailable'));
};

const ipcSend = (channel, data) => {
  if (window.ipc?.send) return window.ipc.send(channel, data);
  try {
    const { ipcRenderer } = window.require('electron');
    if (ipcRenderer?.send) return ipcRenderer.send(channel, data);
  } catch {}
};

const isExistingDirectory = (dirPath) => {
  if (!dirPath) return false;
  try {
    return window.require('fs').statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
};

const resolveFallbackFolder = async (subDir) => {
  try {
    const fs = window.require('fs');
    const path = window.require('path');
    const appInfo = await ipcInvoke('app:info').catch(() => null);
    const appDataPath = appInfo?.appDataPath || '';
    if (!appDataPath) return '';
    const folder = path.join(appDataPath, 'Data', subDir);
    fs.mkdirSync(folder, { recursive: true });
    return folder;
  } catch {
    return '';
  }
};

// 仅在对应设置项缺失时初始化一次：已配置的值一律以用户设置为准，不再重新检测。
const run = async () => {
  const settings = await ipcInvoke('get-draft-folder').catch(() => ({}));
  const storedDraftFolder = electronStore?.get('draftFolder', '') || '';
  const storedPresetFolder = electronStore?.get('presetFolder', '') || '';
  const storedIsCapcut = electronStore?.get('isCapcut');

  const isCapcut = typeof settings?.isCapcut === 'boolean' ? settings.isCapcut : Boolean(storedIsCapcut);
  const currentDraftFolder = settings?.draftFolder || storedDraftFolder;
  const currentPresetFolder = storedPresetFolder;

  const needsDetection = !currentDraftFolder || !currentPresetFolder;
  const detected = needsDetection ? detectJianyingPaths() : null;

  const draftFolder =
    currentDraftFolder ||
    (isExistingDirectory(detected?.draftPath) ? detected.draftPath : '') ||
    (await resolveFallbackFolder('drafts'));
  const presetFolder =
    currentPresetFolder ||
    (isExistingDirectory(detected?.presetPath) ? detected.presetPath : '') ||
    (await resolveFallbackFolder('presets'));

  const nextSettings = { isCapcut, draftFolder, presetFolder };
  const hasChanges =
    settings?.draftFolder !== draftFolder ||
    storedDraftFolder !== draftFolder ||
    storedPresetFolder !== presetFolder ||
    storedIsCapcut !== isCapcut;

  if (hasChanges) {
    electronStore?.set('isCapcut', isCapcut);
    electronStore?.set('draftFolder', draftFolder);
    electronStore?.set('presetFolder', presetFolder);
    ipcSend('save-settings', nextSettings);
  }

  return nextSettings;
};

let pending = null;

export const ensureJianyingSettings = () => {
  if (!pending) {
    pending = run().catch(() => ({ isCapcut: false, draftFolder: '', presetFolder: '' }));
  }
  return pending;
};
