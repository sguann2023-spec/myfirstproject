import { collectVisibleReferenceNodes } from './referenceTree';

const IMAGE_FILE_EXTENSIONS = new Set(['avif', 'bmp', 'gif', 'ico', 'jpeg', 'jpg', 'png', 'svg', 'webp']);
const VIDEO_FILE_EXTENSIONS = new Set(['avi', 'm4v', 'mov', 'mp4', 'mkv', 'webm']);
const AUDIO_FILE_EXTENSIONS = new Set(['aac', 'flac', 'm4a', 'mp3', 'ogg', 'wav', 'wma', 'pcm', 'opus', 'ogg_opus']);

export const normalizePath = (value) => String(value || '').replace(/\\/g, '/');

export const isAbsoluteEntryPath = (value) => (
  value.startsWith('/') ||
  /^[a-zA-Z]:\//.test(value) ||
  value.startsWith('//')
);

export const resolveListedEntryPath = (rootPath, entryPath) => {
  const normalizedRoot = normalizePath(rootPath).replace(/\/$/, '');
  const normalizedEntry = normalizePath(entryPath).trim();
  if (!normalizedEntry) return '';
  if (isAbsoluteEntryPath(normalizedEntry)) return normalizedEntry;
  return `${normalizedRoot}/${normalizedEntry}`.replace(/\/+/g, '/');
};

export const getBaseName = (value) => {
  const normalized = normalizePath(value).replace(/\/$/, '');
  const segments = normalized.split('/').filter(Boolean);
  return segments[segments.length - 1] || normalized;
};

export const getFileExtension = (fileName = '') => {
  const normalized = String(fileName || '').trim().toLowerCase();
  if (!normalized) return '';
  if (normalized.startsWith('.') && !normalized.slice(1).includes('.')) return normalized.slice(1);
  const segments = normalized.split('.');
  return segments.length > 1 ? segments.pop() || '' : '';
};

export const createLocalFileUrl = (filePath = '') => {
  const normalizedPath = normalizePath(filePath).trim();
  if (!normalizedPath) return '';
  const pathname = normalizedPath.startsWith('/') ? normalizedPath : `/${normalizedPath}`;
  return encodeURI(`file://${pathname}`);
};

export const guessFileTypeFromName = (fileName = '') => {
  const extension = getFileExtension(fileName);
  if (IMAGE_FILE_EXTENSIONS.has(extension)) return extension === 'svg' ? 'image/svg+xml' : 'image/png';
  if (VIDEO_FILE_EXTENSIONS.has(extension)) return 'video/mp4';
  if (AUDIO_FILE_EXTENSIONS.has(extension)) return 'audio/mpeg';
  return 'text/plain';
};

export const createLocalReferenceFile = ({ rootPath, node, sourceType = 'workspace', sourceLabel = '' }) => {
  const sourcePath = node?.path ? resolveListedEntryPath(rootPath, node.path) : normalizePath(rootPath).replace(/\/$/, '');
  const fileUrl = createLocalFileUrl(sourcePath);
  const fileType = node?.type === 'directory' ? 'inode/directory' : guessFileTypeFromName(node?.name || '');
  const isMediaFile = /^image\/|^video\/|^audio\//.test(fileType);

  return {
    uid: `local:${sourcePath}`,
    name: node?.name || getBaseName(sourcePath) || '文件',
    url: fileUrl,
    fileType,
    thumbnailUrl: isMediaFile ? fileUrl : '',
    previewUrl: isMediaFile ? fileUrl : '',
    localThumbUrl: isMediaFile ? fileUrl : '',
    localPreviewUrl: isMediaFile ? fileUrl : '',
    sourcePath,
    sourceType,
    sourceLabel,
  };
};

export const collectVisibleTreeFiles = (
  nodes,
  rootPath,
  scopeKey,
  expandedKeys,
  { forceExpanded = false, sourceType = 'workspace', sourceLabel = '' } = {}
) => {
  return collectVisibleReferenceNodes(nodes, scopeKey, expandedKeys, forceExpanded)
    .map((node) => createLocalReferenceFile({ rootPath, node, sourceType, sourceLabel }));
};

export const tryGetNativeFilePath = (value) => {
  const getter = window?.api?.file?.getPathForFile;
  if (typeof getter !== 'function') return '';
  const FileCtor = globalThis?.File;
  if (typeof FileCtor !== 'function' || !(value instanceof FileCtor)) return '';
  try {
    return normalizePath(getter(value)).trim();
  } catch (error) {
    return '';
  }
};
