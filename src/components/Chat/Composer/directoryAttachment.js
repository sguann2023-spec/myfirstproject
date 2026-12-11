export function isDirectoryUpload(file) {
  return file?.type === 'inode/directory' && typeof file.path === 'string' && Boolean(file.path.trim());
}

export function createDirectoryUpload(path) {
  const normalized = String(path || '').trim().replace(/\\/g, '/');
  if (!normalized) return null;
  return {
    name: normalized.replace(/\/$/, '').split('/').pop() || normalized,
    path: normalized,
    type: 'inode/directory',
    size: 0,
  };
}

export async function isLocalDirectory(file, sourcePath, fileApi) {
  if (isDirectoryUpload(file)) return true;
  if (!sourcePath || typeof fileApi?.isDirectory !== 'function') return false;
  return Boolean(await fileApi.isDirectory(sourcePath));
}
