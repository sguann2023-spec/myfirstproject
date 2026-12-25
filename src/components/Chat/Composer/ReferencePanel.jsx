import React from 'react';
import { Button, Empty, Upload as AntUpload } from 'antd';
import { ChevronRight, File, Folder, FolderOpen, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ReferenceCategoryList, ReferenceTabBar } from './ReferenceCategoryPanel';
import { usePresetReferences } from './usePresetReferences';
import {
  filterReferenceItems,
  getReferenceItems,
  toReferenceItem,
  useReferenceCatalog
} from './referenceCatalog';
import {
  filterTreeNodesByQuery,
  loadLocalReferenceTree,
  replaceLazyTreeChildren,
  scheduleReferenceRoots
} from './referenceTree';
import {
  collectVisibleTreeFiles,
  createLocalReferenceFile,
  getBaseName,
  resolveListedEntryPath
} from './referenceFiles';
import './Composer.css';

const WORKSPACE_ROOT_KEY_PREFIX = 'workspace-root:';

export function useReferencePanel({ open, query, workspacePath, localFiles = [] }) {
  const { t } = useTranslation();
  const [tab, setTab] = React.useState('files');
  const presetTab = tab !== 'files';
  const { catalog } = useReferenceCatalog(open && presetTab);
  const [nodes, setNodes] = React.useState([]);
  const [expandedKeys, setExpandedKeys] = React.useState(() => new Set());
  const [folderStatus, setFolderStatus] = React.useState({});
  const [rootStatus, setRootStatus] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const generation = React.useRef(0);
  const pendingFolders = React.useRef(new Set());
  const rootKey = workspacePath ? `${WORKSPACE_ROOT_KEY_PREFIX}${workspacePath}` : '';
  const rootLabel = getBaseName(workspacePath) || '工作空间';
  const presets = usePresetReferences(open, query);

  React.useEffect(() => {
    const current = ++generation.current;
    pendingFolders.current.clear();
    setNodes([]);
    setExpandedKeys(new Set());
    setFolderStatus({});
    setError('');
    if (!open || !workspacePath) {
      setRootStatus('');
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    setRootStatus('loading');
    const cancel = scheduleReferenceRoots(
      [{ key: rootKey, load: () => loadLocalReferenceTree(workspacePath, { excludeClaude: true, query }) }],
      {
        isCurrent: () => current === generation.current,
        publish: (_key, loaded) => { setNodes(loaded); setRootStatus(''); },
        fail: (_key, failure) => { setRootStatus('failed'); setError(failure?.message || ''); },
        complete: () => setLoading(false),
      },
      query ? 200 : 0
    );
    return () => { cancel(); generation.current += 1; };
  }, [open, query, rootKey, workspacePath]);

  const loadFolder = React.useCallback(async (node, key) => {
    if (!workspacePath || node.children !== undefined || pendingFolders.current.has(key)) return;
    const current = generation.current;
    pendingFolders.current.add(key);
    setFolderStatus((previous) => ({ ...previous, [key]: 'loading' }));
    try {
      const children = await loadLocalReferenceTree(resolveListedEntryPath(workspacePath, node.path));
      if (current !== generation.current) return;
      setNodes((previous) => replaceLazyTreeChildren(previous, node.path, children));
      setFolderStatus((previous) => ({ ...previous, [key]: '' }));
    } catch {
      if (current === generation.current) setFolderStatus((previous) => ({ ...previous, [key]: 'failed' }));
    } finally {
      if (current === generation.current) pendingFolders.current.delete(key);
    }
  }, [workspacePath]);

  const toggleExpanded = React.useCallback((key) => {
    if (!key || query) return;
    setExpandedKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, [query]);

  const filteredNodes = React.useMemo(() => filterTreeNodesByQuery(nodes, query), [nodes, query]);
  const presetFiles = React.useMemo(() => presets.items.map((node) => (
    createLocalReferenceFile({ rootPath: presets.root, node, sourceType: 'preset', sourceLabel: '剪映预设' })
  )), [presets.items, presets.root]);
  const filteredLocalFiles = React.useMemo(() => {
    if (!query) return localFiles;
    return localFiles.filter((file) => String(file?.name || '').toLowerCase().includes(query));
  }, [localFiles, query]);
  const presetItems = React.useMemo(() => (
    presetTab
      ? filterReferenceItems(getReferenceItems(catalog, tab), query)
        .map((item) => toReferenceItem(tab, item, t(`referencePanel.tabs.${tab}`)))
      : []
  ), [catalog, presetTab, query, t, tab]);
  // Keyboard order must match the rendered sections: local files, workspace tree, presets.
  const fileItems = React.useMemo(() => {
    const forceExpanded = Boolean(query);
    const workspaceItems = [];
    if (workspacePath) {
      workspaceItems.push(createLocalReferenceFile({
        rootPath: workspacePath,
        node: { path: '', name: rootLabel, type: 'directory' },
        sourceType: 'workspace',
        sourceLabel: rootLabel,
      }));
      if (forceExpanded || expandedKeys.has(rootKey)) {
        workspaceItems.push(...collectVisibleTreeFiles(filteredNodes, workspacePath, rootKey, expandedKeys, {
          forceExpanded,
          sourceType: 'workspace',
          sourceLabel: rootLabel,
        }));
      }
    }
    return [...filteredLocalFiles, ...workspaceItems, ...presetFiles];
  }, [expandedKeys, filteredLocalFiles, filteredNodes, presetFiles, query, rootKey, rootLabel, workspacePath]);
  const items = presetTab ? presetItems : fileItems;

  return {
    query,
    workspacePath,
    rootKey,
    rootLabel,
    nodes: filteredNodes,
    expandedKeys,
    folderStatus,
    rootStatus,
    loading,
    error,
    presets,
    presetFiles,
    localFiles,
    filteredLocalFiles,
    tab,
    setTab,
    items,
    loadFolder,
    toggleExpanded,
  };
}

export default function ReferencePanel({ panel, activeUid, onSelect, onPickFiles, className = '', style }) {
  const { t } = useTranslation();
  const {
    query,
    workspacePath,
    rootKey,
    rootLabel,
    nodes,
    expandedKeys,
    folderStatus,
    rootStatus,
    loading,
    error,
    presets,
    presetFiles,
    localFiles,
    filteredLocalFiles,
    tab,
    setTab,
    toggleExpanded,
    loadFolder,
  } = panel;
  const forceExpanded = Boolean(query);

  const select = (event, file) => {
    event.preventDefault();
    onSelect?.(file);
  };

  const renderNodes = (list, scopeKey, depth) => list.map((node) => {
    const compositeKey = `${scopeKey}:${node.path}`;
    const isDirectory = node.type === 'directory';
    const isExpanded = forceExpanded || expandedKeys.has(compositeKey);
    const file = createLocalReferenceFile({ rootPath: workspacePath, node, sourceType: 'workspace', sourceLabel: rootLabel });

    return (
      <React.Fragment key={compositeKey}>
        <button
          type="button"
          className={`chat-panel__reference-tree-item ${isDirectory ? 'is-directory' : 'is-file'} ${activeUid === file.uid ? 'active' : ''}`.trim()}
          style={{ '--reference-depth': depth }}
          onMouseDown={(event) => select(event, file)}
        >
          <span
            className={`chat-panel__reference-tree-toggle ${isExpanded ? 'is-expanded' : ''}`.trim()}
            role={isDirectory ? 'button' : undefined}
            aria-label={isDirectory ? t('referencePanel.expand', { name: node.name }) : undefined}
            onMouseDown={isDirectory ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              toggleExpanded(compositeKey);
              void loadFolder(node, compositeKey);
            } : undefined}
          >
            {isDirectory ? <ChevronRight size={12} /> : null}
          </span>
          <span className="chat-panel__reference-tree-icon" aria-hidden="true">
            {isDirectory ? (isExpanded ? <FolderOpen size={14} /> : <Folder size={14} />) : <File size={14} />}
          </span>
          <span className="chat-panel__reference-tree-label">{node.name}</span>
        </button>
        {isDirectory && isExpanded && Array.isArray(node.children) && node.children.length === 0 ? (
          <div className="chat-panel__reference-empty">{query ? t('referencePanel.noMatchingFiles') : t('referencePanel.emptyFolder')}</div>
        ) : null}
        {isDirectory && isExpanded && folderStatus[compositeKey] ? (
          <div className="chat-panel__reference-empty">
            {folderStatus[compositeKey] === 'failed' ? t('referencePanel.folderLoadFailed') : t('referencePanel.loading')}
          </div>
        ) : null}
        {isDirectory && isExpanded && Array.isArray(node.children) ? renderNodes(node.children, compositeKey, depth + 1) : null}
      </React.Fragment>
    );
  });

  const rootFile = workspacePath
    ? createLocalReferenceFile({ rootPath: workspacePath, node: { path: '', name: rootLabel, type: 'directory' }, sourceType: 'workspace', sourceLabel: rootLabel })
    : null;
  const rootExpanded = forceExpanded || expandedKeys.has(rootKey);

  return (
    <div
      className={`chat-panel__skill-mention-panel chat-panel__skill-mention-panel--file-tree ${tab === 'files' ? '' : 'chat-panel__skill-mention-panel--presets'} ${className}`.trim()}
      style={style}
      onMouseDown={(event) => event.preventDefault()}
    >
      <ReferenceTabBar activeTab={tab} onChange={setTab} />
      <div className="chat-panel__skill-mention-list">
        {tab === 'files' ? (
          <>
        {loading ? <div className="chat-panel__skill-mention-empty">{t('referencePanel.loadingFiles')}</div> : null}
        {!loading && error ? <div className="chat-panel__skill-mention-empty">{t('referencePanel.loadFailed', { message: error })}</div> : null}
        <div className="chat-panel__reference-section">
          <div className="chat-panel__reference-section-header">
            <span className="chat-panel__reference-section-title">{t('referencePanel.localFiles')}</span>
            <AntUpload
              multiple
              showUploadList={false}
              beforeUpload={(file, fileList) => {
                if (file === fileList[0]) onPickFiles?.(fileList);
                return AntUpload.LIST_IGNORE;
              }}
            >
              <Button
                type="default"
                size="small"
                className="chat-panel__reference-upload-action"
                icon={<Plus className="chat-panel__skill-mention-empty-action-icon" />}
              >
                {t('referencePanel.select')}
              </Button>
            </AntUpload>
          </div>
          {filteredLocalFiles.length === 0 ? (
            <div className="chat-panel__reference-empty">
              {localFiles.length === 0 ? t('referencePanel.noLocalFiles') : t('referencePanel.noMatchingLocalFiles')}
            </div>
          ) : null}
          {filteredLocalFiles.map((file) => (
            <button
              key={file.uid}
              type="button"
              className={`chat-panel__skill-mention-item chat-panel__file-reference-item ${activeUid === file.uid ? 'active' : ''}`.trim()}
              onMouseDown={(event) => select(event, file)}
            >
              <span className="chat-panel__file-reference-item-thumb">
                <File className="chat-panel__file-ref-thumb-icon" size={14} />
              </span>
              <span className="chat-panel__file-reference-item-main">
                <span className="chat-panel__skill-mention-name">{file.name}</span>
              </span>
            </button>
          ))}
        </div>
        {workspacePath ? (
          <div className="chat-panel__reference-section">
            <div className="chat-panel__reference-section-title">{t('referencePanel.workspace')}</div>
            <button
              type="button"
              className={`chat-panel__reference-tree-item chat-panel__reference-tree-item--root ${activeUid === rootFile.uid ? 'active' : ''}`.trim()}
              onMouseDown={(event) => select(event, rootFile)}
            >
              <span
                className={`chat-panel__reference-tree-toggle ${rootExpanded ? 'is-expanded' : ''}`.trim()}
                role="button"
                aria-label={t('referencePanel.expand', { name: rootLabel })}
                onMouseDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  toggleExpanded(rootKey);
                }}
              >
                <ChevronRight size={12} />
              </span>
              <span className="chat-panel__reference-tree-icon" aria-hidden="true">
                {rootExpanded ? <FolderOpen size={14} /> : <Folder size={14} />}
              </span>
              <span className="chat-panel__reference-tree-label">{rootLabel}</span>
            </button>
            {rootExpanded && nodes.length > 0 ? (
              <div className="chat-panel__reference-tree-children">{renderNodes(nodes, rootKey, 1)}</div>
            ) : null}
            {rootExpanded && rootStatus === 'loading' ? (
              <div className="chat-panel__reference-empty">{t('referencePanel.loading')}</div>
            ) : null}
            {rootExpanded && rootStatus === 'failed' ? (
              <div className="chat-panel__reference-empty">{t('referencePanel.rootLoadFailed')}</div>
            ) : null}
            {rootExpanded && nodes.length === 0 && rootStatus === '' ? (
              <div className="chat-panel__reference-empty">{query ? t('referencePanel.noMatchingFiles') : t('referencePanel.noReferenceFiles')}</div>
            ) : null}
          </div>
        ) : null}
        <div className="chat-panel__reference-section">
          <div className="chat-panel__reference-section-title">{t('referencePanel.presets')}</div>
          {presetFiles.map((file) => (
            <button
              key={file.uid}
              type="button"
              className={`chat-panel__reference-tree-item${activeUid === file.uid ? ' active' : ''}`}
              onMouseDown={(event) => select(event, file)}
            >
              <Folder className="chat-panel__reference-tree-icon" size={14} />
              <span className="chat-panel__reference-tree-label">{file.name}</span>
            </button>
          ))}
          {!presets.root ? (
            <div className="chat-panel__reference-empty">{t('referencePanel.presetRootMissing')}</div>
          ) : null}
          {presets.root && !presets.loading && !presets.error && presetFiles.length === 0 ? (
            <div className="chat-panel__reference-empty">{query ? t('referencePanel.noMatchingPresets') : t('referencePanel.noPresets')}</div>
          ) : null}
          {presets.error ? <div className="chat-panel__reference-empty" role="alert">{t('referencePanel.presetLoadFailed')}</div> : null}
          {presets.loading || presets.hasMore || presets.error ? (
            <button
              type="button"
              className="chat-panel__reference-load-more"
              disabled={presets.loading}
              onMouseDown={(event) => event.preventDefault()}
              onClick={presets.loadMore}
            >
              {presets.loading ? t('referencePanel.loading') : presets.error ? t('referencePanel.retry') : t('referencePanel.loadMore')}
            </button>
          ) : null}
        </div>
        {!loading && !error && presetFiles.length === 0 && !presets.loading && !presets.error && !workspacePath && filteredLocalFiles.length === 0 ? (
          <div className="chat-panel__skill-mention-empty chat-panel__skill-mention-empty--upload">
            <Empty
              description={query ? t('referencePanel.noMatchingFiles') : t('referencePanel.nothingToReference')}
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              className="chat-panel__skill-mention-empty-state"
            />
          </div>
        ) : null}
          </>
        ) : (
          <ReferenceCategoryList category={tab} query={query} activeUid={activeUid} onSelect={onSelect} />
        )}
      </div>
    </div>
  );
}
