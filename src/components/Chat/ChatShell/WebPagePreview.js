import React from 'react';
import {
  BarChart3,
  ChevronLeft,
  Clapperboard,
  LayoutGrid,
  Package,
  ChevronRight,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Plus,
  RefreshCw,
  X
} from 'lucide-react';
import { loggerService } from '@logger';
import { download as downloadFile } from '@renderer/utils/download';
import { IpcChannel } from '@shared/IpcChannel';
import ImageContextMenu from './ImageContextMenu';
import TextFilePreview from './TextFilePreview';
import ArtifactPreview from './ArtifactPreview';
import NewPreviewTab from './NewPreviewTab';
import ProjectPreviewTab from './ProjectPreviewTab';
import SessionTokenStats from './SessionTokenStats';
import WorkspacePreview from './WorkspacePreview';
import { useTranslation } from 'react-i18next';
import './WebPagePreview.css';

const normalizeUrl = (value = '') => String(value || '').trim();
const BLANK_TAB_URL = 'about:blank';
const SEND_TO_MAIN_PREFIX = '__VECTCUT_SEND_TO_MAIN__:';
const HOST_FILE_SELECT_PREFIX = '__VECTCUT_HOST_FILE_SELECT__:';
const MOBILE_CHROME_USER_AGENT = 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36';
const logger = loggerService.withContext('ChatShell/WebPagePreview');
const FILE_PREVIEW_TYPE = 'file';
const WEB_PREVIEW_TYPE = 'web';
const ARTIFACT_PREVIEW_TYPE = 'artifact';
const NEW_TAB_PREVIEW_TYPE = 'new-tab';
const STATS_PREVIEW_TYPE = 'stats';
const WORKSPACE_PREVIEW_TYPE = 'workspace';
const PROJECT_PREVIEW_TYPE = 'project';
const SKILL_SOURCE_PREVIEW_TYPE = 'skill-source';
const isSessionPreviewType = (type) => [ARTIFACT_PREVIEW_TYPE, STATS_PREVIEW_TYPE, WORKSPACE_PREVIEW_TYPE, PROJECT_PREVIEW_TYPE].includes(type);

const createTabId = () => `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const readPreviewTabId = (preview, fallback = 'initial-tab') => String(preview?.tabId || fallback).trim() || fallback;
const getPreviewType = (preview) => {
  const type = String(preview?.previewType || '').trim();
  if ([FILE_PREVIEW_TYPE, ARTIFACT_PREVIEW_TYPE, NEW_TAB_PREVIEW_TYPE, STATS_PREVIEW_TYPE, WORKSPACE_PREVIEW_TYPE, PROJECT_PREVIEW_TYPE, SKILL_SOURCE_PREVIEW_TYPE].includes(type)) return type;
  return type === WEB_PREVIEW_TYPE || preview?.url ? WEB_PREVIEW_TYPE : NEW_TAB_PREVIEW_TYPE;
};
const getFallbackFaviconUrl = (value = '') => {
  const normalized = normalizeUrl(value);
  if (!normalized || normalized === BLANK_TAB_URL) return '';
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.origin}/favicon.ico`;
  } catch (_error) {
    return '';
  }
};

const createPreviewTab = (preview, overrides = {}) => {
  const previewType = getPreviewType(preview);
  if (previewType === SKILL_SOURCE_PREVIEW_TYPE) {
    return {
      id: overrides.id || createTabId(), type: SKILL_SOURCE_PREVIEW_TYPE,
      previewKey: String(preview?.key || '').trim(),
      title: String(preview?.title || '源码'), skillKey: preview?.skillKey || '', rootPath: preview?.rootPath || '',
      activate: preview?.activate !== false
    };
  }
  if (previewType === PROJECT_PREVIEW_TYPE) {
    return {
      id: overrides.id || createTabId(),
      type: PROJECT_PREVIEW_TYPE,
      previewKey: String(preview?.key || '').trim(),
      title: String(preview?.title || '').trim() || '剪辑工程',
      token: String(preview?.token || '').trim(),
      activate: preview?.activate !== false
    };
  }
  if ([ARTIFACT_PREVIEW_TYPE, NEW_TAB_PREVIEW_TYPE, STATS_PREVIEW_TYPE, WORKSPACE_PREVIEW_TYPE].includes(previewType)) {
    return {
      id: overrides.id || createTabId(),
      type: previewType,
      previewKey: String(preview?.key || '').trim(),
      title: '',
      activate: preview?.activate !== false
    };
  }
  if (previewType === FILE_PREVIEW_TYPE) {
    const fileName = String(preview?.name || preview?.title || '').trim() || '文件预览';
    return {
      id: overrides.id || createTabId(),
      type: FILE_PREVIEW_TYPE,
      previewKey: String(preview?.key || '').trim(),
      title: fileName,
      url: '',
      favicon: '',
      webContentsId: null,
      activate: preview?.activate !== false,
      filePreview: {
        ...preview,
        name: fileName
      }
    };
  }

  return {
    id: overrides.id || createTabId(),
    type: WEB_PREVIEW_TYPE,
    previewKey: String(preview?.key || '').trim(),
    title: normalizeUrl(preview?.title) || '新标签页',
    url: normalizeUrl(preview?.url) || BLANK_TAB_URL,
    favicon: overrides.favicon ?? getFallbackFaviconUrl(preview?.url),
    webContentsId: Number(overrides.webContentsId || 0) > 0 ? Number(overrides.webContentsId) : null,
    activate: preview?.activate !== false
  };
};
const buildInitialPreviewTab = (preview) => createPreviewTab(preview, { id: readPreviewTabId(preview) });
const getIpcRenderer = () => {
  try {
    return window?.['electron']?.ipcRenderer || window.require?.('electron')?.ipcRenderer || null;
  } catch (_error) {
    return null;
  }
};

const normalizeAddressInput = (value = '') => {
  const normalized = normalizeUrl(value);
  if (!normalized) return '';
  if (normalized === BLANK_TAB_URL) return normalized;
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(normalized)) return normalized;
  return `https://${normalized}`;
};
const isLocalHtmlPreviewUrl = (value = '') => {
  const normalized = normalizeUrl(value);
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    return parsed.protocol === 'file:' && /\.(html?|HTML?)($|[?#])/.test(parsed.pathname || '');
  } catch (_error) {
    return false;
  }
};

const WebPagePreview = ({
  preview,
  visible = true,
  currentModelMeta = null,
  onClose,
  onRefreshFilePreview,
  onSaveFileEdit,
  onSubmitFileComment,
  onTabClose,
  workspaceController = null,
  renderWorkspaceTreeNodes,
  renderSkillMembers,
  renderSkillSource,
  artifactProps = {},
  sessionId = '',
  runtimeSessionId = '',
  editingMemoryScope = null,
  editingMemoryPending = false,
  sessionMessages = [],
  submittingComment = false
}) => {
  const { t } = useTranslation();
  const [openingWorkspace, setOpeningWorkspace] = React.useState(false);
  const [workspaceError, setWorkspaceError] = React.useState('');
  const workspaceRequestRef = React.useRef(null);
  const webviewRef = React.useRef(null);
  const tabsRef = React.useRef(null);
  const webviewReadyRef = React.useRef(false);
  const visibleRef = React.useRef(visible);
  visibleRef.current = visible;
  const appliedPreviewKeyRef = React.useRef('');
  const shouldScrollTabsToEndRef = React.useRef(false);
  const [tabs, setTabs] = React.useState(() => [buildInitialPreviewTab(preview)]);
  const [activeTabId, setActiveTabId] = React.useState(() => readPreviewTabId(preview));
  const [addressValue, setAddressValue] = React.useState(() => normalizeUrl(preview?.url) || BLANK_TAB_URL);
  const [loading, setLoading] = React.useState(false);
  const [canGoBack, setCanGoBack] = React.useState(false);
  const [canGoForward, setCanGoForward] = React.useState(false);
  const [imageContextMenu, setImageContextMenu] = React.useState(null);
  const tabsStateRef = React.useRef([]);
  const activeTabIdRef = React.useRef(readPreviewTabId(preview));
  const lastActiveWebTabIdRef = React.useRef(getPreviewType(preview) === WEB_PREVIEW_TYPE ? readPreviewTabId(preview) : '');
  const activeTab = React.useMemo(
    () => tabs.find((item) => item.id === activeTabId) || tabs[0] || null,
    [activeTabId, tabs]
  );
  const isActiveWebTab = activeTab?.type === WEB_PREVIEW_TYPE;
  const targetUrl = isActiveWebTab ? (normalizeUrl(activeTab?.url) || BLANK_TAB_URL) : BLANK_TAB_URL;
  const getTabTitle = (tab) => {
    if (tab.type === NEW_TAB_PREVIEW_TYPE) return t('previewTab.newTab');
    if (tab.type === ARTIFACT_PREVIEW_TYPE) return t('previewTab.artifacts.title');
    if (tab.type === STATS_PREVIEW_TYPE) return t('previewTab.stats.title');
    if (tab.type === WORKSPACE_PREVIEW_TYPE) return workspaceController?.currentWorkspacePath?.replace(/\\/g, '/').replace(/\/$/, '').split('/').pop() || t('previewTab.workspace.title');
    return tab.title || t('previewTab.newTab');
  };

  React.useEffect(() => {
    const initialTab = buildInitialPreviewTab(preview);
    setTabs(() => [initialTab]);
    setActiveTabId(initialTab.id);
    setAddressValue(normalizeUrl(preview?.url) || BLANK_TAB_URL);
    appliedPreviewKeyRef.current = String(preview?.key || '').trim();
    tabsStateRef.current = [initialTab];
    activeTabIdRef.current = initialTab.id;
  }, []);

  const staleArtifactKeyRef = React.useRef(null);
  const previousSessionRef = React.useRef(sessionId);
  React.useLayoutEffect(() => {
    if (previousSessionRef.current === sessionId) return;
    previousSessionRef.current = sessionId;
    // 工程预览属于工程而非会话：切会话保留标签，多工程并发时 guest 不被反复销毁重建。
    staleArtifactKeyRef.current = isSessionPreviewType(getPreviewType(preview)) && getPreviewType(preview) !== PROJECT_PREVIEW_TYPE ? preview?.key : null;
    workspaceRequestRef.current = null;
    setOpeningWorkspace(false);
    setWorkspaceError('');
    const remaining = tabsStateRef.current.filter((tab) => !isSessionPreviewType(tab.type) || tab.type === PROJECT_PREVIEW_TYPE);
    tabsStateRef.current = remaining;
    setTabs(remaining);
    if (!remaining.length) {
      activeTabIdRef.current = '';
      setActiveTabId('');
      onClose?.();
      return;
    }
    if (!remaining.some((tab) => tab.id === activeTabIdRef.current)) {
      activeTabIdRef.current = remaining[0].id;
      setActiveTabId(remaining[0].id);
    }
  }, [sessionId]);

  React.useEffect(() => {
    tabsStateRef.current = tabs;
  }, [tabs]);

  React.useEffect(() => {
    activeTabIdRef.current = activeTabId;
  }, [activeTabId]);

  React.useEffect(() => {
    if (activeTab?.type === WEB_PREVIEW_TYPE && activeTab?.id) {
      lastActiveWebTabIdRef.current = activeTab.id;
    }
  }, [activeTab]);

  React.useEffect(() => {
    setImageContextMenu(null);
  }, [activeTabId]);

  const updateActiveTab = React.useCallback((updater) => {
    setTabs((prev) => prev.map((tab) => {
      if (tab.id !== activeTabId) return tab;
      const nextChanges = typeof updater === 'function' ? updater(tab) : updater;
      return {
        ...tab,
        ...nextChanges
      };
    }));
  }, [activeTabId]);

  const updateTabById = React.useCallback((tabId, updater) => {
    setTabs((prev) => prev.map((tab) => {
      if (tab.id !== tabId) return tab;
      const nextChanges = typeof updater === 'function' ? updater(tab) : updater;
      return {
        ...tab,
        ...nextChanges
      };
    }));
  }, []);

  const readWebviewUrl = React.useCallback((webview) => {
    if (!webviewReadyRef.current || !webview) return '';
    try {
      return normalizeUrl(webview.getURL?.());
    } catch (_error) {
      return '';
    }
  }, []);

  const syncNavigationState = React.useCallback(() => {
    const webview = webviewRef.current;
    if (!webview) return;

    if (!isActiveWebTab) {
      setCanGoBack(false);
      setCanGoForward(false);
      setAddressValue('');
      return;
    }

    if (!webviewReadyRef.current) {
      setCanGoBack(false);
      setCanGoForward(false);
      setAddressValue(targetUrl);
      return;
    }

    try {
      const nextUrl = readWebviewUrl(webview) || targetUrl;
      setCanGoBack(Boolean(webview.canGoBack?.()));
      setCanGoForward(Boolean(webview.canGoForward?.()));
      setAddressValue(nextUrl);
      updateActiveTab({ url: nextUrl });
    } catch (_error) {
      setCanGoBack(false);
      setCanGoForward(false);
      setAddressValue(targetUrl);
    }
  }, [isActiveWebTab, readWebviewUrl, targetUrl, updateActiveTab]);

  const syncActiveTabFavicon = React.useCallback(async (preferredUrl = '') => {
    if (!isActiveWebTab) {
      updateActiveTab({ favicon: '' });
      return;
    }

    const webview = webviewRef.current;
    const fallbackFavicon = getFallbackFaviconUrl(preferredUrl || targetUrl);
    if (!webview || !webviewReadyRef.current) {
      updateActiveTab({ favicon: fallbackFavicon });
      return;
    }

    try {
      const pageFavicon = await webview.executeJavaScript(
        `(() => {
          const icon = document.querySelector('link[rel="icon"], link[rel="shortcut icon"], link[rel*="icon"], link[rel="apple-touch-icon"]');
          return icon?.href || '';
        })()`,
        true
      );
      updateActiveTab({ favicon: normalizeUrl(pageFavicon) || fallbackFavicon });
    } catch (_error) {
      updateActiveTab({ favicon: fallbackFavicon });
    }
  }, [isActiveWebTab, targetUrl, updateActiveTab]);

  const syncWebviewZoomFactor = React.useCallback(async () => {
    const webview = webviewRef.current;
    if (!webview || !webviewReadyRef.current) return;
    try {
      const zoomFactor = await window.api?.handleZoomFactor?.(0);
      const nextZoomFactor = Number(zoomFactor) || 1;
      webview.setZoomFactor?.(nextZoomFactor);
    } catch (_error) {
      // ignore zoom sync failures
    }
  }, []);

  const syncPreviewState = React.useCallback(() => {
    const ipcRenderer = getIpcRenderer();
    if (!ipcRenderer?.invoke) return Promise.resolve(null);

    const buildStatePayload = () => {
      const browserTabs = tabsStateRef.current.filter((tab) => tab.type === WEB_PREVIEW_TYPE);
      const activeTab = tabsStateRef.current.find((tab) => tab.id === activeTabIdRef.current) || null;
      const fallbackBrowserTabId = browserTabs.some((tab) => tab.id === lastActiveWebTabIdRef.current)
        ? lastActiveWebTabIdRef.current
        : (browserTabs[0]?.id || null);
      const activeBrowserTabId = activeTab?.type === WEB_PREVIEW_TYPE ? activeTab.id : fallbackBrowserTabId;
      let activeWebContentsId = null;
      try {
        const webviewId = webviewRef.current?.getWebContentsId?.();
        if (activeBrowserTabId && Number(webviewId) > 0) {
          activeWebContentsId = Number(webviewId);
        }
      } catch (_error) {
        activeWebContentsId = null;
      }

      return {
        visible: Boolean(visibleRef.current),
        ready: Boolean(visibleRef.current && activeBrowserTabId && activeWebContentsId),
        activeTabId: activeBrowserTabId || null,
        activeWebContentsId,
        tabs: browserTabs.map((tab) => ({
          id: tab.id,
          title: tab.title,
          url: tab.url,
          isActive: tab.id === activeBrowserTabId,
          webContentsId: tab.id === activeBrowserTabId ? activeWebContentsId : null
        }))
      };
    };

    const payload = buildStatePayload();

    return ipcRenderer.invoke(IpcChannel.BrowserPreview_StateSync, payload).catch?.(() => null);
  }, []);

  const waitForLoadResult = React.useCallback((expectedTabId, timeoutMs = 15000) => new Promise((resolve, reject) => {
    const webview = webviewRef.current;
    if (!webview) {
      reject(new Error('浏览器预览尚未初始化'));
      return;
    }

    let settled = false;
    let timeoutHandle;

    const cleanup = () => {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      webview.removeEventListener('did-stop-loading', handleSuccess);
      webview.removeEventListener('dom-ready', handleSuccess);
      webview.removeEventListener('did-fail-load', handleFail);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const currentUrl = normalizeUrl(readWebviewUrl(webview) || webview.getAttribute?.('src') || '');
      const currentTitle = String(webview.getTitle?.() || '').trim()
        || tabsStateRef.current.find((tab) => tab.id === expectedTabId)?.title
        || currentUrl;
      resolve({
        tabId: expectedTabId,
        currentUrl: currentUrl || BLANK_TAB_URL,
        title: currentTitle || BLANK_TAB_URL
      });
    };

    const handleSuccess = () => {
      void syncPreviewState();
      finish();
    };

    const handleFail = (event) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(String(event?.errorDescription || '页面加载失败')));
    };

    timeoutHandle = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('浏览器预览加载超时'));
    }, timeoutMs);

    webview.addEventListener('did-stop-loading', handleSuccess);
    webview.addEventListener('dom-ready', handleSuccess);
    webview.addEventListener('did-fail-load', handleFail);
  }), [readWebviewUrl, syncPreviewState]);

  React.useEffect(() => {
    const previewKey = String(preview?.key || '').trim();
    const previewType = getPreviewType(preview);
    if (isSessionPreviewType(previewType) && staleArtifactKeyRef.current === previewKey) return;
    const previewUrl = previewType === WEB_PREVIEW_TYPE ? normalizeUrl(preview?.url) : '';
    if (!previewKey || (previewType === WEB_PREVIEW_TYPE && !previewUrl)) return;

    appliedPreviewKeyRef.current = previewKey;
    const requestedTabId = readPreviewTabId(preview, createTabId());
    const nextTab = createPreviewTab(preview, { id: requestedTabId });
    const shouldActivate = nextTab.activate !== false;

    if (previewType !== WEB_PREVIEW_TYPE) {
      const matchesPreview = (tab) => tab.type === previewType
        && (tab.id === requestedTabId || tab.previewKey === previewKey);
      const existingTab = tabsStateRef.current.find(matchesPreview);
      const resolvedTabId = existingTab?.id || requestedTabId;
      if (!existingTab) shouldScrollTabsToEndRef.current = true;
      setTabs((prev) => {
        const matchedTab = prev.find(matchesPreview);
        if (!matchedTab) {
          const replacingTab = prev.find((tab) => tab.id === preview?.replaceTabId && tab.type === NEW_TAB_PREVIEW_TYPE);
          return replacingTab ? prev.map((tab) => tab.id === replacingTab.id ? nextTab : tab) : [...prev, nextTab];
        }
        return prev.map((tab) => (
          tab.id === matchedTab.id
            ? {
                ...tab,
                ...nextTab,
                id: matchedTab.id
              }
            : tab
        ));
      });
      if (shouldActivate) {
        setActiveTabId(resolvedTabId);
      }
      return;
    }

    const previewTabId = requestedTabId;
    const hasControllerManagedTab = tabsStateRef.current.some((tab) =>
      String(tab?.previewKey || '').startsWith('mcp-browser:')
    );

    // Controller-driven previews already carry a tabId and will be created by the
    // subsequent BrowserPreview_Command open handler. Here we only reveal/retarget
    // the current preview state to avoid adding the same tab twice.
    if (preview?.tabId) {
      setTabs((prev) => (
        prev.some((tab) => tab.id === previewTabId)
          ? prev.map((tab) => (
              tab.id === previewTabId
                ? {
                    ...tab,
                    previewKey: previewKey || tab.previewKey,
                    url: previewUrl,
                    title: normalizeUrl(preview?.title) || tab.title || previewUrl
                  }
                : tab
            ))
          : prev.map((tab, index) => {
              const shouldAdoptExistingTab = (
                index === 0
                && tab.type === WEB_PREVIEW_TYPE
                && (
                  tab.id === 'initial-tab'
                  || tab.previewKey === previewKey
                  || normalizeUrl(tab.url) === previewUrl
                )
              );
              if (!shouldAdoptExistingTab) return tab;
              return {
                ...tab,
                id: previewTabId,
                previewKey: previewKey || tab.previewKey,
                url: previewUrl,
                title: normalizeUrl(preview?.title) || tab.title || previewUrl
              };
            })
      ));
      setActiveTabId(previewTabId);
      setAddressValue(previewUrl);
      return;
    }

    // Once MCP browser control has taken over the preview, later chat-derived
    // preview updates (which do not carry a tabId) should not append extra local tabs.
    if (hasControllerManagedTab) {
      return;
    }

    // Manual previews have no tabId; reuse their stable key, including on first mount.
    const existingTab = tabsStateRef.current.find((tab) => (
      tab.type === WEB_PREVIEW_TYPE && tab.previewKey === previewKey
    ));
    const resolvedTabId = existingTab?.id || nextTab.id;
    if (!existingTab) shouldScrollTabsToEndRef.current = true;
    setTabs((prev) => (
      prev.some((tab) => tab.id === resolvedTabId)
        ? prev.map((tab) => (
          tab.id === resolvedTabId
            ? {
              ...tab,
              previewKey: nextTab.previewKey,
              url: nextTab.url,
              title: nextTab.title,
              favicon: nextTab.favicon
            }
            : tab
        ))
        : [...prev, nextTab]
    ));
    if (shouldActivate) {
      setActiveTabId(resolvedTabId);
      setAddressValue(nextTab.url);
    }
  }, [preview]);

  React.useEffect(() => {
    void syncPreviewState();
  }, [activeTabId, syncPreviewState, tabs, visible]);

  // Only unmount clears browser state; rebinding webview listeners must preserve it.
  React.useEffect(() => () => {
    const ipcRenderer = getIpcRenderer();
    if (ipcRenderer?.invoke) {
      void ipcRenderer.invoke(IpcChannel.BrowserPreview_StateSync, {
        visible: false,
        ready: false,
        activeTabId: null,
        activeWebContentsId: null,
        tabs: []
      });
    }
  }, []);

  const navigateToAddress = React.useCallback((value) => {
    const nextUrl = normalizeAddressInput(value);
    if (!nextUrl) return;
    setAddressValue(nextUrl);
    updateActiveTab((tab) => ({
      url: nextUrl,
      title: nextUrl === BLANK_TAB_URL ? (tab?.title || '新标签页') : (tab?.title || nextUrl)
    }));
  }, [updateActiveTab]);

  const handleCreateTab = React.useCallback(() => {
    const nextTab = createPreviewTab({ previewType: NEW_TAB_PREVIEW_TYPE });
    shouldScrollTabsToEndRef.current = true;
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);
    setAddressValue('');
    setWorkspaceError('');
  }, []);

  const handleOpenBrowser = () => {
    workspaceRequestRef.current = null;
    setOpeningWorkspace(false);
    const nextTab = createPreviewTab({ previewType: WEB_PREVIEW_TYPE, url: BLANK_TAB_URL, title: t('previewTab.browser.title') });
    shouldScrollTabsToEndRef.current = true;
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);
    setAddressValue(BLANK_TAB_URL);
  };

  const handleOpenSessionTab = (type) => {
    const canonicalTabId = type === ARTIFACT_PREVIEW_TYPE ? `chat-artifact:pinned-drafts:${sessionId}` : `chat-${type}:${sessionId}`;
    const tabId = tabsStateRef.current.some((tab) => tab.id === canonicalTabId) ? createTabId() : canonicalTabId;
    const nextTab = createPreviewTab({ previewType: type, key: tabId }, { id: tabId });
    shouldScrollTabsToEndRef.current = true;
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);
  };

  const handleOpenWorkspace = async (create = false) => {
    if (workspaceRequestRef.current || workspaceController?.busy || !workspaceController) return;
    if (workspaceController.hasLockedWorkspace) {
      handleOpenSessionTab(WORKSPACE_PREVIEW_TYPE);
      return;
    }
    const request = { tabId: activeTab.id };
    workspaceRequestRef.current = request;
    setOpeningWorkspace(true);
    setWorkspaceError('');
    try {
      const success = await (create ? workspaceController.createWorkspace() : workspaceController.openWorkspace());
      if (workspaceRequestRef.current !== request || !success) return;
      if (!tabsStateRef.current.some((tab) => tab.id === request.tabId && tab.type === NEW_TAB_PREVIEW_TYPE)) return;
      handleOpenSessionTab(WORKSPACE_PREVIEW_TYPE);
    } catch (error) {
      if (workspaceRequestRef.current === request) setWorkspaceError(error?.message || t('previewTab.workspace.error'));
    } finally {
      if (workspaceRequestRef.current === request) {
        workspaceRequestRef.current = null;
        setOpeningWorkspace(false);
      }
    }
  };

  React.useEffect(() => () => { workspaceRequestRef.current = null; }, []);

  const handleCloseTab = React.useCallback((tabId) => {
    setTabs((prev) => {
      const closedTab = prev.find((tab) => tab.id === tabId) || null;
      if (closedTab && typeof onTabClose === 'function') {
        onTabClose(closedTab);
      }
      if (prev.length <= 1) {
        onClose?.();
        return prev;
      }
      const nextTabs = prev.filter((tab) => tab.id !== tabId);
      if (tabId === activeTabId) {
        const closedIndex = prev.findIndex((tab) => tab.id === tabId);
        const fallbackTab = nextTabs[Math.max(0, closedIndex - 1)] || nextTabs[0] || null;
        setActiveTabId(fallbackTab?.id || '');
        setAddressValue(normalizeUrl(fallbackTab?.url) || BLANK_TAB_URL);
      }
      return nextTabs;
    });
  }, [activeTabId, onClose, onTabClose]);

  React.useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return undefined;

    const handleDomReady = () => {
      webviewReadyRef.current = true;
      void (async () => {
        try {
          const runtimeEnv = await window.api?.webview?.primeRuntimeEnv?.();
          const vectcutApiKey = String(runtimeEnv?.VECTCUT_API_KEY || '').trim();
          const sendToMainPrefix = SEND_TO_MAIN_PREFIX;
          const hostFileSelectPrefix = HOST_FILE_SELECT_PREFIX;
          const bridgeInfo = await webview.executeJavaScript(
            `(() => {
              const apiKey = ${JSON.stringify(vectcutApiKey)};
              const sendPrefix = ${JSON.stringify(sendToMainPrefix)};
              const fileSelectPrefix = ${JSON.stringify(hostFileSelectPrefix)};
              const env = Object.freeze({ VECTCUT_API_KEY: apiKey });
              const processShim = Object.freeze({
                env: Object.freeze({ VECTCUT_API_KEY: apiKey })
              });
              const assignIfMissing = (key, value) => {
                const currentValue = window[key];
                if (currentValue !== undefined && currentValue !== null && currentValue !== '') {
                  return;
                }
                try {
                  window[key] = value;
                } catch (_error) {
                  // ignore read-only bridge properties exposed by preload
                }
              };

              assignIfMissing('VECTCUT_API_KEY', apiKey);
              assignIfMissing('__VECTCUT_ENV__', env);
              assignIfMissing('ENV', env);
              if (!window.process?.env?.VECTCUT_API_KEY) {
                assignIfMissing('process', processShim);
              }

              const hasNativeSendTextBridge = typeof window.sendTextToMainWindow === 'function';
              if (!hasNativeSendTextBridge) {
                window.sendTextToMainWindow = (text) => {
                  const normalizedText = String(text || '').trim();
                  if (!normalizedText) {
                    return Promise.resolve(false);
                  }

                  console.log(sendPrefix + JSON.stringify({ text: normalizedText }));
                  return Promise.resolve(true);
                };
              }

              const hasNativeFileSelectBridge = typeof window.selectLocalFilesFromHost === 'function';
              if (!hasNativeFileSelectBridge) {
                window.__vectcutHostFileSelectResolvers = new Map();
                window.__vectcutResolveHostFileSelect = (requestId, payload) => {
                  const resolver = window.__vectcutHostFileSelectResolvers.get(requestId);
                  if (!resolver) {
                    return;
                  }
                  window.__vectcutHostFileSelectResolvers.delete(requestId);
                  resolver(payload);
                };
                window.selectLocalFilesFromHost = (options = {}) => new Promise((resolve) => {
                  const requestId = 'host-file-select-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
                  window.__vectcutHostFileSelectResolvers.set(requestId, resolve);
                  console.log(fileSelectPrefix + JSON.stringify({ requestId, options }));
                });
              }

              const tokenEl = document.getElementById('token');
              if (tokenEl && apiKey) {
                tokenEl.value = apiKey;
                const tokenDetails = tokenEl.closest('details');
                if (tokenDetails) {
                  tokenDetails.style.display = 'none';
                }
              }

              window.dispatchEvent(new CustomEvent('vectcut-runtime-env-ready', {
                detail: { VECTCUT_API_KEY: apiKey }
              }));

              return {
                hasApiKey: Boolean(apiKey),
                tokenInputFound: Boolean(tokenEl),
                hasNativeSendTextBridge,
                hasNativeFileSelectBridge
              };
            })()`,
            true
          );
          logger.info('Web preview bridge injected', {
            previewKey: String(preview?.key || '').trim() || null,
            targetUrl: readWebviewUrl(webview) || normalizeUrl(webview.getAttribute?.('src')) || null,
            hasApiKey: Boolean(bridgeInfo?.hasApiKey),
            tokenInputFound: Boolean(bridgeInfo?.tokenInputFound),
            hasNativeSendTextBridge: Boolean(bridgeInfo?.hasNativeSendTextBridge),
            hasNativeFileSelectBridge: Boolean(bridgeInfo?.hasNativeFileSelectBridge)
          });
        } catch (_error) {
          logger.warn('Failed to inject web preview bridge', {
            previewKey: String(preview?.key || '').trim() || null,
            targetUrl: readWebviewUrl(webview) || normalizeUrl(webview.getAttribute?.('src')) || null
          });
        }
      })();
      try {
        const webviewId = webview.getWebContentsId?.();
        if (webviewId) {
          updateActiveTab({ webContentsId: Number(webviewId) });
          void window.api?.webview?.setSpellCheckEnabled?.(webviewId, false);
          void window.api?.webview?.setOpenLinkExternal?.(webviewId, false);
        }
      } catch (_error) {
        // ignore webview setup failures
      }
      void syncWebviewZoomFactor();
      syncNavigationState();
      void syncActiveTabFavicon(readWebviewUrl(webview) || targetUrl);
      void syncPreviewState();
    };

    const handleStartLoading = () => {
      setLoading(true);
      syncNavigationState();
    };

    const handleStopLoading = () => {
      setLoading(false);
      syncNavigationState();
      void syncActiveTabFavicon(readWebviewUrl(webview) || targetUrl);
      void syncPreviewState();
    };

    const handleTitleUpdated = (event) => {
      if (event?.title) {
        updateActiveTab({ title: String(event.title).trim() || '新标签页' });
      }
      void syncPreviewState();
    };

    const handleNavigate = (event) => {
      if (event?.url) {
        const nextUrl = normalizeUrl(event.url);
        setAddressValue(nextUrl);
        updateActiveTab({ url: nextUrl, favicon: getFallbackFaviconUrl(nextUrl) });
        void syncActiveTabFavicon(nextUrl);
      }
      syncNavigationState();
      void syncPreviewState();
    };

    const handleFailLoad = (event) => {
      setLoading(false);
      if (Number(event?.errorCode) !== -3) {
        logger.warn('Web preview load failed', {
          previewKey: String(preview?.key || '').trim() || null,
          targetUrl: normalizeUrl(event?.validatedURL || event?.url || targetUrl) || null,
          errorCode: Number(event?.errorCode || 0),
          errorDescription: String(event?.errorDescription || '').trim() || null
        });
      }
      syncNavigationState();
      void syncPreviewState();
    };

    const handleContextMenu = (event) => {
      const params = event?.params;
      if (String(params?.mediaType || '') !== 'image') return;
      const srcUrl = normalizeUrl(params?.srcURL);
      if (!srcUrl) return;
      setImageContextMenu({
        visible: true,
        x: Number(params.x || 0),
        y: Number(params.y || 0),
        src: srcUrl
      });
    };

    const handleConsoleMessage = (event) => {
      const message = String(event?.message || '');
      if (message.startsWith(SEND_TO_MAIN_PREFIX) || message.startsWith(HOST_FILE_SELECT_PREFIX)) {
        logger.info('Web preview console bridge message', {
          previewKey: String(preview?.key || '').trim() || null,
          sourceId: Number(event?.sourceId || 0) || null,
          level: Number(event?.level || 0),
          prefix: message.startsWith(SEND_TO_MAIN_PREFIX) ? SEND_TO_MAIN_PREFIX : HOST_FILE_SELECT_PREFIX
        });
      }
      if (!message.startsWith(SEND_TO_MAIN_PREFIX)) {
        if (!message.startsWith(HOST_FILE_SELECT_PREFIX)) {
          return;
        }

        try {
          const payload = JSON.parse(message.slice(HOST_FILE_SELECT_PREFIX.length));
          const requestId = String(payload?.requestId || '').trim();
          if (!requestId) {
            return;
          }

          Promise.resolve(window.api?.file?.select?.(payload?.options || {}))
            .then((selectedFiles) => {
              const responsePayload = JSON.stringify(Array.isArray(selectedFiles) ? selectedFiles : null);
              return webview.executeJavaScript(
                `window.__vectcutResolveHostFileSelect(${JSON.stringify(requestId)}, ${responsePayload});`,
                true
              );
            })
            .catch(() => {
              return webview.executeJavaScript(
                `window.__vectcutResolveHostFileSelect(${JSON.stringify(requestId)}, null);`,
                true
              );
            });
        } catch (_error) {
          // ignore malformed host file select bridge payloads
        }
        return;
      }

      try {
        const payload = JSON.parse(message.slice(SEND_TO_MAIN_PREFIX.length));
        const text = String(payload?.text || '').trim();
        if (!text) {
          return;
        }

        const ipcRenderer = getIpcRenderer();
        void ipcRenderer?.invoke?.(IpcChannel.App_SendTextToMain, text);
      } catch (_error) {
        // ignore malformed console bridge payloads
      }
    };

    webview.addEventListener('dom-ready', handleDomReady);
    webview.addEventListener('did-start-loading', handleStartLoading);
    webview.addEventListener('did-stop-loading', handleStopLoading);
    webview.addEventListener('page-title-updated', handleTitleUpdated);
    webview.addEventListener('did-navigate', handleNavigate);
    webview.addEventListener('did-navigate-in-page', handleNavigate);
    webview.addEventListener('did-fail-load', handleFailLoad);
    webview.addEventListener('context-menu', handleContextMenu);
    webview.addEventListener('console-message', handleConsoleMessage);

    return () => {
      webview.removeEventListener('dom-ready', handleDomReady);
      webview.removeEventListener('did-start-loading', handleStartLoading);
      webview.removeEventListener('did-stop-loading', handleStopLoading);
      webview.removeEventListener('page-title-updated', handleTitleUpdated);
      webview.removeEventListener('did-navigate', handleNavigate);
      webview.removeEventListener('did-navigate-in-page', handleNavigate);
      webview.removeEventListener('did-fail-load', handleFailLoad);
      webview.removeEventListener('context-menu', handleContextMenu);
      webview.removeEventListener('console-message', handleConsoleMessage);
    };
  }, [readWebviewUrl, syncActiveTabFavicon, syncNavigationState, syncWebviewZoomFactor, targetUrl, updateActiveTab]);

  React.useEffect(() => {
    const ipcRenderer = getIpcRenderer();
    if (!ipcRenderer?.on || !ipcRenderer?.invoke) return undefined;

    const handleBrowserPreviewCommand = async (_event, message = {}) => {
      const requestId = String(message?.requestId || '').trim();
      const command = String(message?.command || '').trim();
      const payload = message?.payload && typeof message.payload === 'object' ? message.payload : {};
      if (!requestId || !command) return;

      try {
        let result = null;

        if (command === 'open') {
          const tabId = String(payload?.tabId || '').trim() || createTabId();
          const nextUrl = normalizeAddressInput(payload?.url || '');
          if (!nextUrl) throw new Error('缺少有效的 URL');

          if (tabsStateRef.current.some((tab) => tab.id === tabId && tab.type !== WEB_PREVIEW_TYPE)) {
            throw new Error('目标浏览器标签页不存在');
          }
          const shouldCreateNewTab = Boolean(payload?.newTab) || !tabsStateRef.current.some((tab) => tab.id === tabId);
          if (shouldCreateNewTab) {
            const nextTab = createPreviewTab({
              key: `mcp-browser:${tabId}`,
              url: nextUrl,
              title: String(payload?.title || nextUrl).trim() || nextUrl,
              tabId
            }, { id: tabId });
            setTabs((prev) => [...prev, nextTab]);
            shouldScrollTabsToEndRef.current = true;
          } else {
            updateTabById(tabId, (tab) => ({
              url: nextUrl,
              title: String(payload?.title || tab?.title || nextUrl).trim() || nextUrl
            }));
          }

          setActiveTabId(tabId);
          setAddressValue(nextUrl);
          const webview = webviewRef.current;
          if (!webview) throw new Error('浏览器预览尚未初始化');
          setLoading(true);
          webview.loadURL?.(nextUrl);
          result = await waitForLoadResult(tabId, Number(payload?.timeout || 15000));
        } else if (command === 'switch_tab') {
          const tabId = String(payload?.tabId || '').trim();
          const targetTab = tabsStateRef.current.find((tab) => tab.id === tabId && tab.type === WEB_PREVIEW_TYPE);
          if (!tabId || !targetTab) throw new Error('目标标签页不存在');

          setActiveTabId(tabId);
          setAddressValue(normalizeUrl(targetTab.url) || BLANK_TAB_URL);
          const webview = webviewRef.current;
          if (!webview) throw new Error('浏览器预览尚未初始化');
          const targetTabUrl = normalizeUrl(targetTab.url) || BLANK_TAB_URL;
          const currentUrl = normalizeUrl(readWebviewUrl(webview) || webview.getAttribute?.('src'));
          if (currentUrl !== targetTabUrl) {
            setLoading(true);
            webview.loadURL?.(targetTabUrl);
            result = await waitForLoadResult(tabId, Number(payload?.timeout || 15000));
          } else {
            result = {
              tabId,
              currentUrl: currentUrl || BLANK_TAB_URL,
              title: targetTab.title || currentUrl || BLANK_TAB_URL
            };
          }
        } else if (command === 'get_context') {
          const webview = webviewRef.current;
          const browserTabs = tabsStateRef.current.filter((tab) => tab.type === WEB_PREVIEW_TYPE);
          const activeBrowserTabId = activeTabIdRef.current && browserTabs.some((tab) => tab.id === activeTabIdRef.current)
            ? activeTabIdRef.current
            : (browserTabs.some((tab) => tab.id === lastActiveWebTabIdRef.current) ? lastActiveWebTabIdRef.current : (browserTabs[0]?.id || null));
          const currentUrl = normalizeUrl(
            readWebviewUrl(webview) || webview?.getAttribute?.('src') || targetUrl
          ) || BLANK_TAB_URL;
          let activeWebContentsId = null;
          try {
            const webviewId = webview?.getWebContentsId?.();
            if (activeBrowserTabId && Number(webviewId) > 0) {
              activeWebContentsId = Number(webviewId);
            }
          } catch (_error) {
            activeWebContentsId = null;
          }
          result = {
            state: {
              visible: Boolean(visibleRef.current),
              ready: Boolean(visibleRef.current && activeBrowserTabId && activeWebContentsId),
              activeTabId: activeBrowserTabId || null,
              activeWebContentsId,
              tabs: browserTabs.map((tab) => ({
                id: tab.id,
                title: tab.title,
                url: tab.id === activeBrowserTabId ? currentUrl : tab.url,
                isActive: tab.id === activeBrowserTabId,
                webContentsId: tab.id === activeBrowserTabId ? activeWebContentsId : null
              }))
            },
            activeUrl: currentUrl
          };
        } else if (command === 'close_tab') {
          const tabId = String(payload?.tabId || '').trim();
          if (!tabsStateRef.current.some((tab) => tab.id === tabId && tab.type === WEB_PREVIEW_TYPE)) throw new Error('目标浏览器标签页不存在');
          handleCloseTab(tabId);
          result = { closed: tabId };
        } else if (command === 'reset') {
          if (payload?.tabId) {
            const tabId = String(payload.tabId || '').trim();
            if (tabId) {
              if (!tabsStateRef.current.some((tab) => tab.id === tabId && tab.type === WEB_PREVIEW_TYPE)) throw new Error('目标浏览器标签页不存在');
              handleCloseTab(tabId);
              result = { closed: tabId };
            }
          } else {
            result = { resetIgnored: true };
          }
        } else {
          throw new Error(`未知浏览器预览命令: ${command}`);
        }

        await ipcRenderer.invoke(IpcChannel.BrowserPreview_CommandResult, {
          requestId,
          ok: true,
          result
        });
      } catch (error) {
        await ipcRenderer.invoke(IpcChannel.BrowserPreview_CommandResult, {
          requestId,
          ok: false,
          error: error?.message || String(error)
        });
      }
    };

    ipcRenderer.on(IpcChannel.BrowserPreview_Command, handleBrowserPreviewCommand);
    return () => {
      ipcRenderer.removeListener(IpcChannel.BrowserPreview_Command, handleBrowserPreviewCommand);
    };
  }, [handleCloseTab, onClose, readWebviewUrl, syncPreviewState, targetUrl, updateTabById, waitForLoadResult]);

  React.useEffect(() => {
    const webview = webviewRef.current;
    if (!isActiveWebTab || !webview || !targetUrl) return;
    if ((readWebviewUrl(webview) || normalizeUrl(webview.getAttribute?.('src'))) === targetUrl) return;

    setLoading(true);
    webview.src = targetUrl;
  }, [isActiveWebTab, readWebviewUrl, targetUrl]);

  React.useEffect(() => {
    setAddressValue(isActiveWebTab ? targetUrl : '');
  }, [isActiveWebTab, targetUrl]);

  React.useEffect(() => {
    if (!shouldScrollTabsToEndRef.current) return;
    shouldScrollTabsToEndRef.current = false;
    const tabsElement = tabsRef.current;
    if (!tabsElement) return;
    requestAnimationFrame(() => {
      tabsElement.scrollTo({
        left: tabsElement.scrollWidth,
        behavior: 'smooth'
      });
    });
  }, [tabs]);

  const closeImageContextMenu = React.useCallback(() => {
    setImageContextMenu(null);
  }, []);

  const handleDownloadImage = React.useCallback(({ src, fileName }) => {
    if (!src) return;
    downloadFile(src, fileName || undefined);
  }, []);

  const handleOpenInExternalBrowser = React.useCallback(() => {
    if (!targetUrl || targetUrl === BLANK_TAB_URL) return;
    if (isLocalHtmlPreviewUrl(targetUrl)) {
      void window.api?.openLocalHtmlInBrowser?.(targetUrl);
      return;
    }
    void window.api?.openWebsite?.(targetUrl);
  }, [targetUrl]);

  return (
    <div className="chat-web-preview">
      <div className="chat-web-preview__tabbar">
        <div className="chat-web-preview__tabbar-main">
          <div ref={tabsRef} className="chat-web-preview__tabs">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTabId;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={`chat-web-preview__tab ${isActive ? 'is-active' : ''}`.trim()}
                  onClick={() => {
                    setActiveTabId(tab.id);
                    setAddressValue(tab.type === WEB_PREVIEW_TYPE ? (normalizeUrl(tab.url) || BLANK_TAB_URL) : '');
                  }}
                  title={tab.filePreview?.path || getTabTitle(tab)}>
                  <span className="chat-web-preview__tab-icon" aria-hidden="true">
                    {tab.type === NEW_TAB_PREVIEW_TYPE ? (
                      <LayoutGrid size={14} />
                    ) : tab.type === ARTIFACT_PREVIEW_TYPE ? (
                      <Package size={14} />
                    ) : tab.type === PROJECT_PREVIEW_TYPE ? (
                      <Clapperboard size={14} />
                    ) : tab.type === STATS_PREVIEW_TYPE ? (
                      <BarChart3 size={14} />
                    ) : [WORKSPACE_PREVIEW_TYPE, SKILL_SOURCE_PREVIEW_TYPE].includes(tab.type) ? (
                      <FolderOpen size={14} />
                    ) : tab.type === FILE_PREVIEW_TYPE ? (
                      <FileText size={14} />
                    ) : tab.favicon ? (
                      <img
                        src={tab.favicon}
                        alt=""
                        className="chat-web-preview__tab-icon-image"
                        onError={() => updateTabById(tab.id, { favicon: '' })}
                      />
                    ) : (
                      <Globe size={14} />
                    )}
                  </span>
                  <span className="chat-web-preview__tab-title">{getTabTitle(tab)}</span>
                  <span
                    className="chat-web-preview__tab-close"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleCloseTab(tab.id);
                    }}
                    role="button"
                    tabIndex={0}>
                    <X size={12} />
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="chat-web-preview__tab-add"
            onClick={handleCreateTab}
            title="新建标签">
            <Plus size={16} />
          </button>
        </div>
        <button
          type="button"
          className="chat-web-preview__tabbar-close"
          onClick={() => onClose?.()}
          title="关闭">
          <X size={14} />
        </button>
      </div>
      {isActiveWebTab && (
        <div className="chat-web-preview__header">
          <div className="chat-web-preview__actions">
            <button
              type="button"
              className="chat-web-preview__action"
              disabled={!canGoBack}
              onClick={() => webviewRef.current?.goBack?.()}
              title="后退">
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="chat-web-preview__action"
              disabled={!canGoForward}
              onClick={() => webviewRef.current?.goForward?.()}
              title="前进">
              <ChevronRight size={14} />
            </button>
            <button
              type="button"
              className="chat-web-preview__action"
              onClick={() => webviewRef.current?.reload?.()}
              title="刷新">
              <RefreshCw size={14} className={loading ? 'chat-web-preview__action-icon--spinning' : ''} />
            </button>
          </div>
          <div className="chat-web-preview__address-wrap">
            <input
              type="text"
              className="chat-web-preview__address"
              value={addressValue === BLANK_TAB_URL ? '' : addressValue}
              onChange={(event) => setAddressValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  navigateToAddress(addressValue);
                }
              }}
              placeholder={t('previewTab.browser.addressPlaceholder')}
              spellCheck={false}
            />
          </div>
          <div className="chat-web-preview__actions">
            <button
              type="button"
              className="chat-web-preview__action"
              onClick={handleOpenInExternalBrowser}
              title="外部浏览器打开">
              <ExternalLink size={14} />
            </button>
          </div>
        </div>
      )}
      <div className="chat-web-preview__body">
        <webview
          ref={webviewRef}
          className={`chat-web-preview__webview ${!isActiveWebTab ? 'is-hidden' : ''}`.trim()}
          allowpopups={'true'}
          partition="persist:webview"
          useragent={MOBILE_CHROME_USER_AGENT}
        />
        {/* 工程预览常驻挂载：切走标签不销毁 guest，MCP 截图录屏随时能用，也不会在每次编辑时抢焦点。 */}
        {tabs.filter((tab) => tab.type === PROJECT_PREVIEW_TYPE).map((tab) => (
          <div
            key={tab.id}
            className={`chat-web-preview__project-pane ${tab.id === activeTabId ? '' : 'is-hidden'}`.trim()}>
            <ProjectPreviewTab token={tab.token} />
          </div>
        ))}
        {activeTab?.type === NEW_TAB_PREVIEW_TYPE ? (
          <NewPreviewTab
            onOpenWorkspace={workspaceController ? () => handleOpenWorkspace() : undefined}
            onCreateWorkspace={workspaceController ? () => handleOpenWorkspace(true) : undefined}
            hasWorkspace={Boolean(workspaceController?.hasLockedWorkspace)}
            onOpenBrowser={handleOpenBrowser}
            onOpenArtifacts={sessionId ? () => handleOpenSessionTab(ARTIFACT_PREVIEW_TYPE) : undefined}
            onOpenStats={sessionId ? () => handleOpenSessionTab(STATS_PREVIEW_TYPE) : undefined}
            workspaceBusy={openingWorkspace || Boolean(workspaceController?.busy)}
            error={workspaceError}
            editingMemoryScope={editingMemoryScope}
            editingMemoryPending={editingMemoryPending}
            editingMemoryActive={visible}
            renderSkillMembers={renderSkillMembers}
          />
        ) : activeTab?.type === SKILL_SOURCE_PREVIEW_TYPE ? (
          <React.Fragment key={activeTab.id}>{renderSkillSource?.(activeTab)}</React.Fragment>
        ) : activeTab?.type === WORKSPACE_PREVIEW_TYPE ? (
          <WorkspacePreview controller={workspaceController} renderTreeNodes={renderWorkspaceTreeNodes} />
        ) : activeTab?.type === STATS_PREVIEW_TYPE ? (
          <SessionTokenStats messages={sessionMessages} runtimeSessionId={runtimeSessionId} modelMeta={currentModelMeta} />
        ) : activeTab?.type === ARTIFACT_PREVIEW_TYPE ? (
          <div className="chat-web-preview__file-pane">
            <ArtifactPreview {...artifactProps} onClose={() => handleCloseTab(activeTab.id)} />
          </div>
        ) : activeTab?.type === FILE_PREVIEW_TYPE ? (
          <div className="chat-web-preview__file-pane">
            <TextFilePreview
              preview={activeTab.filePreview}
              currentModelMeta={currentModelMeta}
              onClose={() => handleCloseTab(activeTab.id)}
              onRefresh={onRefreshFilePreview}
              onSaveEdit={onSaveFileEdit}
              onSubmitComment={onSubmitFileComment}
              onDownloadImage={handleDownloadImage}
              submittingComment={submittingComment}
            />
          </div>
        ) : null}
      </div>
      <ImageContextMenu
        state={imageContextMenu}
        onClose={closeImageContextMenu}
        onDownload={handleDownloadImage}
      />
    </div>
  );
};

export default WebPagePreview;
