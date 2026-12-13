import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { WechatFilled } from '@ant-design/icons';
import { BookOpen, Folder, FolderOpen, ListChevronsDownUp, ListChevronsUpDown, MoreHorizontal, Pencil, Pin, PinOff, Plug, Plus, Unplug, Trash2, X } from 'lucide-react';
import { isChatSessionCompleted } from '../../shared/chatSessionCompletion';
import { compareChatSessionOrder, getChatSessionOrderTime } from '../../shared/chatSessionOrder';
import NewChatIcon from '../../../public/new_chat.svg';
import './ChatHistoryList.css';

const normalizePath = (value = '') => String(value || '').replace(/\\/g, '/').trim().replace(/\/+$/, '');

const getSessionWorkspacePath = (session) => {
  const config = session?.configuration && typeof session.configuration === 'object' ? session.configuration : {};
  return normalizePath(config.selected_workspace_path || session?.accessible_paths?.[0] || '');
};

const getPathBasename = (value = '') => {
  const normalizedPath = normalizePath(value);
  if (!normalizedPath) return '';
  const lastSlashIndex = normalizedPath.lastIndexOf('/');
  return lastSlashIndex >= 0 ? normalizedPath.slice(lastSlashIndex + 1) : normalizedPath;
};

export const isWeChatWorkspace = (value) => getPathBasename(value).toLowerCase() === 'wechatclaw';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// 会话行的相对时间：刚刚 / xx分 / xx小时 / xx天 / xx月（月按30天估算）。
export const formatChatSessionTime = (timestamp, now = Date.now()) => {
  const time = Number(timestamp);
  if (!Number.isFinite(time) || time <= 0) return '';
  const elapsed = Math.max(0, now - time);
  if (elapsed < 3 * MINUTE_MS) return '刚刚';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)}分`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)}小时`;
  if (elapsed < 30 * DAY_MS) return `${Math.floor(elapsed / DAY_MS)}天`;
  return `${Math.floor(elapsed / (30 * DAY_MS))}月`;
};

const EMPTY_SESSIONS = [];

const WECHAT_WORKSPACES_STORAGE_KEY = 'chat-history:wechat-workspaces';

const loadWeChatWorkspaces = () => {
  try {
    const paths = JSON.parse(window.localStorage?.getItem(WECHAT_WORKSPACES_STORAGE_KEY) || '[]');
    return Array.isArray(paths)
      ? [...new Set(paths.filter((path) => typeof path === 'string' && isWeChatWorkspace(path)).map(normalizePath))]
      : [];
  } catch {
    return [];
  }
};

const saveWeChatWorkspaces = (paths) => {
  try { window.localStorage?.setItem(WECHAT_WORKSPACES_STORAGE_KEY, JSON.stringify(paths)); } catch { /* ignore */ }
};

const MANUAL_ORDER_STORAGE_KEY = 'chat-history:manual-order';
const TOP_LEVEL_CONTAINER = '__top__';

const loadManualOrder = () => {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(MANUAL_ORDER_STORAGE_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    const groups = Array.isArray(parsed.groups)
      ? parsed.groups.filter((key) => typeof key === 'string') : null;
    const sessions = {};
    let hasSessionOrder = false;
    for (const [path, ids] of Object.entries(parsed.sessions || {})) {
      if (!Array.isArray(ids)) continue;
      const valid = ids.filter((id) => typeof id === 'string');
      if (valid.length) { sessions[path] = valid; hasSessionOrder = true; }
    }
    if ((groups && groups.length) || hasSessionOrder) return { groups, sessions };
    return null;
  } catch {
    return null;
  }
};

const saveManualOrder = (order) => {
  try { window.localStorage?.setItem(MANUAL_ORDER_STORAGE_KEY, JSON.stringify(order)); } catch { /* ignore */ }
};

const PINNED_WORKSPACES_STORAGE_KEY = 'chat-history:pinned-workspaces';

// Array order is the pin order: earlier pinned workspaces come first.
const loadPinnedWorkspaces = () => {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PINNED_WORKSPACES_STORAGE_KEY) || '[]');
    return Array.isArray(parsed) ? [...new Set(parsed.filter((path) => typeof path === 'string' && path))] : [];
  } catch {
    return [];
  }
};

const savePinnedWorkspaces = (paths) => {
  try { window.localStorage?.setItem(PINNED_WORKSPACES_STORAGE_KEY, JSON.stringify(paths)); } catch { /* ignore */ }
};

// Reorder list in place: move item at `from` so it lands at `insertBefore` (index in the original list).
const moveItem = (list, from, insertBefore) => {
  const [item] = list.splice(from, 1);
  const to = Math.max(0, Math.min(insertBefore > from ? insertBefore - 1 : insertBefore, list.length));
  list.splice(to, 0, item);
  return list;
};

const entryKeyOf = (entry) => (entry.type === 'group' ? entry.key : entry.session.id);

// Items unknown to the manual order (newly created) keep the time sort on top; the rest follow the manual order.
const applyManualOrder = (items, manualKeys, keyOf, fallbackCompare) => {
  const sorted = [...items].sort(fallbackCompare);
  if (!manualKeys || manualKeys.length === 0) return sorted;
  const manualIndex = new Map();
  manualKeys.forEach((key, index) => { if (!manualIndex.has(key)) manualIndex.set(key, index); });
  const listed = [];
  const unlisted = [];
  for (const item of sorted) (manualIndex.has(keyOf(item)) ? listed : unlisted).push(item);
  listed.sort((a, b) => manualIndex.get(keyOf(a)) - manualIndex.get(keyOf(b)));
  return [...unlisted, ...listed];
};

// Compare the rendered projection, never runtime messages or configuration identity.
const sameVisibleSession = (a, b) => (
  a.id === b.id && a.title === b.title && a.isPending === b.isPending
  && a.isCompleted === b.isCompleted && a.isAwaitingConfirmation === b.isAwaitingConfirmation
  && a.isFailed === b.isFailed && a.isUnseen === b.isUnseen
  && a.lastUserMessageAt === b.lastUserMessageAt
);
const sameSession = (a, b) => (
  sameVisibleSession(a, b) && a.workspacePath === b.workspacePath
  && a.lastUserMessageAt === b.lastUserMessageAt && a.createdAt === b.createdAt
);
const sameItems = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);

// 失败 = 最近一条 assistant 消息带错误；用户主动取消（aborted）不算失败。
const hasFailedAssistantTurn = (session) => {
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (String(message?.role || '').toLowerCase() !== 'assistant') continue;
    return Boolean(message?.error) && !message?.aborted
      && String(message?.error?.category || '').toLowerCase() !== 'aborted';
  }
  return false;
};

const projectSession = (session) => ({
  id: session.id,
  title: session.title || '新对话',
  isPending: Boolean(session.isPending),
  isCompleted: typeof session.isCompleted === 'boolean'
    ? session.isCompleted : isChatSessionCompleted(session),
  isAwaitingConfirmation: Boolean(session.isAwaitingConfirmation),
  isFailed: !session.isPending && hasFailedAssistantTurn(session),
  isUnseen: Boolean(session.isUnseen),
  workspacePath: getSessionWorkspacePath(session),
  lastUserMessageAt: getChatSessionOrderTime(session),
  createdAt: getChatSessionOrderTime({ lastUserMessageAt: 0, createdAt: session.createdAt }),
});

// 折叠分组只展示一个状态：待确认 > 已完成未读 > 失败 > 进行中。
const getCollapsedGroupStatus = (sessions) => {
  let hasUnseen = false;
  let hasFailed = false;
  let hasPending = false;
  for (const session of sessions) {
    if (session.isAwaitingConfirmation) return 'awaiting';
    if (session.isFailed) hasFailed = true;
    else if (session.isUnseen) hasUnseen = true;
    if (session.isPending) hasPending = true;
  }
  if (hasUnseen) return 'unseen';
  if (hasFailed) return 'failed';
  if (hasPending) return 'pending';
  return '';
};

const buildListModel = (sessions, previous, manualOrder, pinnedWorkspaces = [], weChatWorkspaces = []) => {
  const byId = new Map();
  for (const session of sessions) {
    const projected = projectSession(session);
    const cached = previous?.byId.get(projected.id);
    byId.set(projected.id, cached && sameSession(cached, projected) ? cached : projected);
  }

  // Bucket sessions per workspace ('' holds ungrouped top-level sessions).
  const containers = new Map();
  for (const session of byId.values()) {
    const path = session.workspacePath;
    let container = containers.get(path);
    if (!container) { container = { path, sessions: [] }; containers.set(path, container); }
    container.sessions.push(session);
  }
  for (const path of weChatWorkspaces) {
    if (!containers.has(path)) containers.set(path, { path, sessions: [] });
  }
  for (const container of containers.values()) {
    const timeSorted = [...container.sessions].sort(compareChatSessionOrder);
    // Groups stay anchored to their newest session even after manual session reordering.
    container.head = timeSorted[0];
    const manualKeys = container.path ? manualOrder?.sessions?.[container.path] : null;
    container.sessions = applyManualOrder(timeSorted, manualKeys, (s) => s.id, compareChatSessionOrder);
  }
  const orderedContainers = applyManualOrder(
    [...containers.values()],
    manualOrder?.groups,
    (container) => container.path,
    (a, b) => compareChatSessionOrder(a.head, b.head)
  );
  // Ungrouped sessions stay above all workspaces: rows share the group-child
  // indentation, so a loose chat placed after a group would read as its child.
  // The dedicated WeChat workspace precedes user pins and ordinary groups.
  const pinOrder = new Map(pinnedWorkspaces.map((path, index) => [path, index]));
  const pinnedContainers = orderedContainers
    .filter((container) => container.path && !isWeChatWorkspace(container.path) && pinOrder.has(container.path))
    .sort((a, b) => pinOrder.get(a.path) - pinOrder.get(b.path));
  const finalContainers = [
    ...orderedContainers.filter((container) => !container.path),
    ...orderedContainers.filter((container) => isWeChatWorkspace(container.path)),
    ...pinnedContainers,
    ...orderedContainers.filter((container) => container.path && !isWeChatWorkspace(container.path) && !pinOrder.has(container.path))
  ];
  const sorted = finalContainers.flatMap((container) => container.sessions);

  const entries = [];
  for (const container of finalContainers) {
    if (!container.path) {
      for (const session of container.sessions) entries.push({ type: 'session', key: session.id, session });
      continue;
    }
    entries.push({
      type: 'group', key: container.path,
      label: isWeChatWorkspace(container.path) ? '微信助手' : getPathBasename(container.path) || container.path,
      sessions: container.sessions,
    });
  }
  const stableEntries = entries.map((entry) => {
    const cached = entry.type === 'group'
      ? previous?.groups.get(entry.key)
      : previous?.ungrouped.get(entry.key);
    if (cached && (entry.type === 'group'
      ? sameItems(cached.sessions, entry.sessions)
      : cached.session === entry.session)) return cached;
    return entry;
  });
  // Empty retained groups can change even when the projected session list does not.
  if (previous && sameItems(previous.sorted, sorted) && sameItems(previous.entries, stableEntries)) return previous;
  const groups = new Map();
  const ungrouped = new Map();
  for (const entry of stableEntries) {
    if (entry.type === 'group') groups.set(entry.key, entry);
    else ungrouped.set(entry.key, entry);
  }
  return { byId, sorted, groups, ungrouped, entries: stableEntries, manualOrder };
};

// Refresh even when the memoized list skips rendering; only committed closures run.
const useLatestCallback = (callback) => {
  const ref = useRef(callback);
  useLayoutEffect(() => { ref.current = callback; });
  return useCallback((...args) => ref.current?.(...args), []);
};

const SessionRow = memo(function SessionRow({ session, isActive, isDragging, dnd, onSelectSession, onDeleteSession }) {
  const timeLabel = formatChatSessionTime(session.lastUserMessageAt);
  return (
    <div
      key={session.id}
      className={`chat-history-list__item ${isActive ? 'active' : ''} ${isDragging ? 'is-dragging' : ''}`}
      draggable={Boolean(dnd)}
      onDragStart={dnd ? (event) => dnd.onStart(dnd, event) : undefined}
      onDragOver={dnd ? (event) => dnd.onOver(dnd, event) : undefined}
      onDrop={dnd ? (event) => dnd.onDrop(dnd, event) : undefined}
      onDragEnd={dnd ? dnd.onEnd : undefined}
      onClick={() => onSelectSession && onSelectSession(session.id)}
    >
      <div className="chat-history-list__item-top">
        <span className="chat-history-list__status-slot">
          {session.isAwaitingConfirmation && (
            <span className="chat-history-list__status-dot is-awaiting-confirmation" aria-label="等待确认" />
          )}
          {!session.isAwaitingConfirmation && session.isPending && (
            <span
              className={`chat-history-list__status-dot is-pending ${isActive ? 'is-active-session' : ''}`}
              aria-label="对话中"
            />
          )}
          {!session.isAwaitingConfirmation && !session.isPending && session.isFailed && (
            <span className="chat-history-list__status-dot is-failed" aria-label="任务失败" />
          )}
          {!session.isAwaitingConfirmation && !session.isPending && !session.isFailed && session.isUnseen && (
            <span className="chat-history-list__status-dot is-fulfilled" aria-label="未读任务结果" />
          )}
        </span>
        <div className="chat-history-list__item-title">
          {session.title || '新对话'}
        </div>

        {session.isAwaitingConfirmation && (
          <span className="chat-history-list__confirmation-badge">等待确认</span>
        )}

        {timeLabel && (
          <span className="chat-history-list__item-time">{timeLabel}</span>
        )}

        <button
          type="button"
          className="chat-history-list__delete-btn"
          aria-label="删除会话"
          onClick={(event) => {
            event.stopPropagation();
            onDeleteSession && onDeleteSession(session.id);
          }}
        >
          <X size={14} strokeWidth={1.8} />
        </button>
      </div>
    </div>
  );
}, (prev, next) => (
  sameVisibleSession(prev.session, next.session)
  && prev.isActive === next.isActive
  && prev.isDragging === next.isDragging
  && prev.dnd?.kind === next.dnd?.kind
  && prev.dnd?.key === next.dnd?.key
  && prev.dnd?.containerKey === next.dnd?.containerKey
  && prev.dnd?.index === next.dnd?.index
  && prev.onSelectSession === next.onSelectSession
  && prev.onDeleteSession === next.onDeleteSession
));

const IS_WINDOWS = typeof process !== 'undefined' && process.platform === 'win32';
const OPEN_IN_FILE_MANAGER_LABEL = IS_WINDOWS ? '在文件资源管理器中打开' : '在 Finder 中打开';
const WECHAT_GUIDE_URL = 'https://my.feishu.cn/wiki/EeHFwVCk8iUW4ckT9NIcTbO0nyb?from=from_copylink';

const openWeChatGuide = () => {
  const openExternal = window.electronAPI?.openExternal || window.api?.shell?.openExternal;
  Promise.resolve(openExternal?.(WECHAT_GUIDE_URL)).catch(() => {
    window.toast?.error?.('打开使用说明失败');
  });
};

const WorkspaceActionMenu = ({ anchor, isActiveWorkspace, isPinned, isWeChat, onClose, onRename, onOpenFolder, onTogglePin, onDelete, onConnect, onDisconnect }) => {
  const menuRef = useRef(null);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [weChatConnected, setWeChatConnected] = useState(null);
  const [weChatStatusError, setWeChatStatusError] = useState('');
  useEffect(() => {
    if (!isWeChat) return;
    let stopped = false;
    let timer;
    const poll = async () => {
      try {
        const api = window.electronAPI?.wechatSettings;
        if (!api) throw new Error('微信连接服务不可用，请重启应用后重试');
        const result = await api.getStatus();
        if (!result?.ok) throw new Error(result?.error || '读取微信状态失败');
        if (!stopped) {
          setWeChatConnected(Boolean(result.data?.connected));
          setWeChatStatusError('');
        }
      } catch (error) {
        if (!stopped) {
          setWeChatConnected(null);
          setWeChatStatusError(error.message || String(error));
        }
      } finally {
        if (!stopped) timer = setTimeout(poll, 1000);
      }
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [isWeChat]);
  useLayoutEffect(() => {
    if (!menuRef.current) return;
    const { width, height } = menuRef.current.getBoundingClientRect();
    setPosition({
      x: Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(anchor.bottom + 4, window.innerHeight - height - 8)),
    });
    menuRef.current.querySelector('button:not(:disabled)')?.focus();
  }, [anchor]);
  useEffect(() => {
    const handleClose = (event) => {
      if (event.type === 'keydown' && event.key !== 'Escape' && event.key !== 'Tab') return;
      if (event.type === 'mousedown' && menuRef.current?.contains(event.target)) return;
      onClose();
    };
    window.addEventListener('mousedown', handleClose);
    window.addEventListener('keydown', handleClose);
    window.addEventListener('blur', handleClose);
    window.addEventListener('resize', handleClose);
    window.addEventListener('scroll', handleClose, true);
    return () => {
      window.removeEventListener('mousedown', handleClose);
      window.removeEventListener('keydown', handleClose);
      window.removeEventListener('blur', handleClose);
      window.removeEventListener('resize', handleClose);
      window.removeEventListener('scroll', handleClose, true);
    };
  }, [onClose]);
  const run = (action) => (event) => {
    event.stopPropagation();
    onClose();
    action(event);
  };
  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="工作空间操作菜单"
      className="chat-history-list__group-menu"
      style={{ left: position.x, top: position.y }}
      onKeyDown={(event) => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        const items = Array.from(menuRef.current.querySelectorAll('button:not(:disabled)'));
        const index = items.indexOf(document.activeElement);
        items[(index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }}
    >
      {!isWeChat && <button type="button" role="menuitem" aria-label="重命名" onClick={run(onRename)}>
        <Pencil size={13} strokeWidth={1.9} aria-hidden="true" />
        <span>重命名</span>
      </button>}
      <button type="button" role="menuitem" aria-label={OPEN_IN_FILE_MANAGER_LABEL} onClick={run(onOpenFolder)}>
        <FolderOpen size={13} strokeWidth={1.9} aria-hidden="true" />
        <span>{OPEN_IN_FILE_MANAGER_LABEL}</span>
      </button>
      {isWeChat && <button type="button" role="menuitem"
        aria-label={weChatConnected ? '取消连接' : '连接'}
        disabled={weChatConnected === null || !(weChatConnected ? onDisconnect : onConnect)}
        title={weChatStatusError || (weChatConnected === null ? '正在读取微信连接状态' : undefined)}
        onClick={run(weChatConnected ? onDisconnect : onConnect)}>
        {weChatConnected ? <Unplug size={13} strokeWidth={1.9} aria-hidden="true" />
          : <Plug size={13} strokeWidth={1.9} aria-hidden="true" />}
        <span>{weChatConnected ? '取消连接' : '连接'}</span>
      </button>}
      {isWeChat && <button type="button" role="menuitem" aria-label="使用说明" onClick={run(openWeChatGuide)}>
        <BookOpen size={13} strokeWidth={1.9} aria-hidden="true" />
        <span>使用说明</span>
      </button>}
      {!isWeChat && <button type="button" role="menuitem" aria-label={isPinned ? '取消置顶' : '置顶'} onClick={run(onTogglePin)}>
        {isPinned
          ? <PinOff size={13} strokeWidth={1.9} aria-hidden="true" />
          : <Pin size={13} strokeWidth={1.9} aria-hidden="true" />}
        <span>{isPinned ? '取消置顶' : '置顶'}</span>
      </button>}
      {!isWeChat && <button
        type="button"
        role="menuitem"
        className="chat-history-list__group-menu-danger"
        aria-label="删除"
        title={isActiveWorkspace ? '当前对话正在使用该工作空间，无法删除' : undefined}
        disabled={isActiveWorkspace}
        onClick={run(onDelete)}
      >
        <Trash2 size={13} strokeWidth={1.9} aria-hidden="true" />
        <span>删除</span>
      </button>}
    </div>,
    document.body
  );
};

const WorkspaceGroup = memo(function WorkspaceGroup({
  entry, collapsed, activeSessionId, isActiveWorkspace, isPinned, isRenameTarget,
  renameName, renameError, renaming, renameInputRef, composingRef, renameSubmittingRef,
  setRenameName, setRenameError, saveRename, cancelRename, handleRenameWorkspace,
  toggleGroup, onCreateSession, onSelectSession, onDeleteSession, onDeleteWorkspace, onTogglePinWorkspace,
  dragKey, topIndex, rowDragStart, rowDragOver, rowDragDrop, rowDragEnd,
}) {
  const isWeChat = isWeChatWorkspace(entry.key);
  const headerDnd = {
    kind: 'group-header', key: entry.key, containerKey: TOP_LEVEL_CONTAINER,
    sessionCount: entry.sessions.length, index: topIndex,
    onStart: rowDragStart, onOver: rowDragOver, onDrop: rowDragDrop, onEnd: rowDragEnd,
  };
  const collapsedStatus = collapsed ? getCollapsedGroupStatus(entry.sessions) : '';
  const [menuAnchor, setMenuAnchor] = useState(null);
  const moreButtonRef = useRef(null);
  const closeMenu = useCallback(() => setMenuAnchor(null), []);
  const openInFileManager = useCallback(() => {
    const openPath = window.api?.file?.openPath;
    if (!openPath) return;
    Promise.resolve(openPath(entry.key)).catch(() => {
      window.toast?.error?.('打开文件夹失败');
    });
  }, [entry.key]);
  return (
    <div key={entry.key} className="chat-history-list__group">
      <div
        className={`chat-history-list__item chat-history-list__group-toggle ${isWeChat ? 'is-wechat' : ''} ${collapsed ? 'is-collapsed' : 'is-expanded'} ${dragKey === entry.key ? 'is-dragging' : ''} ${menuAnchor ? 'is-menu-open' : ''}`}
        draggable={!isRenameTarget && !isWeChat}
        onDragStart={isWeChat ? undefined : (event) => headerDnd.onStart(headerDnd, event)}
        onDragOver={(event) => headerDnd.onOver(headerDnd, event)}
        onDrop={(event) => headerDnd.onDrop(headerDnd, event)}
        onDragEnd={headerDnd.onEnd}
        onClick={() => {
          if (isWeChat && entry.sessions.length === 0) {
            onCreateSession?.({ source: 'wechat-connect', workspacePath: entry.key });
          } else {
            toggleGroup(entry.key);
          }
        }}
      >
        <div className="chat-history-list__item-top">
          <span className="chat-history-list__status-slot chat-history-list__group-icon-slot">
              {isWeChat
                ? <WechatFilled className="chat-history-list__group-icon chat-history-list__wechat-icon" aria-label="微信" />
                : isPinned
                ? <Pin size={14} strokeWidth={2} className="chat-history-list__group-icon" aria-label="已置顶工作空间" />
                : collapsed
                  ? <Folder size={14} strokeWidth={2} className="chat-history-list__group-icon" />
                  : <FolderOpen size={14} strokeWidth={2} className="chat-history-list__group-icon" />}
          </span>
          {isRenameTarget ? (
            <div className="chat-history-list__rename-editor">
            <input
              ref={renameInputRef}
              className="chat-history-list__rename-input"
              aria-invalid={Boolean(renameError)}
              aria-describedby={renameError ? `rename-error-${entry.sessions[0].id}` : undefined}
              aria-label="工作空间名称"
              type="text"
              value={renameName}
              readOnly={renaming}
              aria-busy={renaming}
              autoComplete="off"
              onCompositionStart={() => { composingRef.current = true; }}
              onCompositionEnd={(event) => {
                composingRef.current = false;
                setRenameName(Array.from(event.currentTarget.value).slice(0, 20).join(''));
              }}
              onChange={(event) => {
                setRenameError('');
                setRenameName(composingRef.current ? event.target.value : Array.from(event.target.value).slice(0, 20).join(''));
              }}
              onClick={(event) => event.stopPropagation()}
              onBlur={saveRename}
              onKeyUp={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  if (!renameSubmittingRef.current) cancelRename();
                } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void saveRename();
                }
              }}
            />
            {renameError && <div id={`rename-error-${entry.sessions[0].id}`} className="chat-history-list__rename-error" role="alert" title={renameError}>{renameError}</div>}
            </div>
          ) : (
            <div className="chat-history-list__item-title chat-history-list__group-title">
              <span className="chat-history-list__group-title-text"
                title={isWeChat ? '通过微信直接下发指令，结果实时回传至微信聊天窗口。' : undefined}>{entry.label}</span>
              {collapsedStatus === 'awaiting' && (
                <span className="chat-history-list__confirmation-badge">等待确认</span>
              )}
              {collapsedStatus === 'unseen' && (
                <span className="chat-history-list__status-dot is-fulfilled" aria-label="分组有未读任务结果" />
              )}
              {collapsedStatus === 'failed' && (
                <span className="chat-history-list__status-dot is-failed" aria-label="分组有失败任务" />
              )}
              {collapsedStatus === 'pending' && (
                <span className="chat-history-list__status-dot is-pending" aria-label="分组有任务进行中" />
              )}
            </div>
          )}
          <div className="chat-history-list__group-actions">
            <button
              type="button"
              ref={moreButtonRef}
              className="chat-history-list__group-action"
              aria-label="更多工作空间操作"
              aria-haspopup="menu"
              aria-expanded={Boolean(menuAnchor)}
              title="更多操作"
              onClick={(event) => {
                event.stopPropagation();
                if (menuAnchor) { closeMenu(); return; }
                setMenuAnchor(moreButtonRef.current?.getBoundingClientRect() || { right: 0, bottom: 0 });
              }}
            >
              <MoreHorizontal size={14} strokeWidth={1.9} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="chat-history-list__group-action"
              aria-label="在当前工作空间新建对话"
              title="在当前工作空间新建对话"
              onClick={(event) => {
                event.stopPropagation();
                onCreateSession && onCreateSession({
                  source: isWeChat ? 'wechat-connect' : 'chat-history-group-new',
                  workspacePath: entry.key
                });
              }}
            >
              <img className="chat-history-list__group-action-icon" src={NewChatIcon} alt="" aria-hidden="true" />
            </button>
          </div>
        </div>
        {isWeChat && <div className="chat-history-list__wechat-hint">通过微信直接下发指令，结果实时回传至微信聊天窗口。</div>}
      </div>
      {menuAnchor && (
        <WorkspaceActionMenu
          anchor={menuAnchor}
          isActiveWorkspace={isActiveWorkspace}
          isPinned={isPinned}
          isWeChat={isWeChat}
          onClose={closeMenu}
          onRename={(event) => handleRenameWorkspace(event, entry.key)}
          onOpenFolder={openInFileManager}
          onConnect={onCreateSession ? () => onCreateSession({ source: 'wechat-menu-connect', workspacePath: entry.key }) : undefined}
          onDisconnect={onCreateSession ? () => onCreateSession({ source: 'wechat-disconnect', workspacePath: entry.key }) : undefined}
          onTogglePin={() => onTogglePinWorkspace && onTogglePinWorkspace(entry.key)}
          onDelete={() => onDeleteWorkspace && onDeleteWorkspace(entry.key)}
        />
      )}
      {!collapsed && entry.sessions.map((session, index) => (
        <SessionRow key={session.id} session={session} isActive={session.id === activeSessionId}
          isDragging={dragKey === session.id}
          dnd={{
            kind: 'session', key: session.id, containerKey: entry.key, index,
            onStart: rowDragStart, onOver: rowDragOver, onDrop: rowDragDrop, onEnd: rowDragEnd,
          }}
          onSelectSession={onSelectSession} onDeleteSession={onDeleteSession} />
      ))}
    </div>
  );
});

const HistoryList = memo(function HistoryList({
  listEntries, activeWorkspacePath, activeSessionId, visible, pinnedWorkspaces,
  onCreateSession, onSelectSession, onDeleteSession, onDeleteWorkspace, onRenameWorkspace, onTogglePinWorkspace, onReorder,
  onCreateWorkspace,
}) {
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);
  const [indicator, setIndicator] = useState(null);
  const bodyRef = useRef(null);

  const isBeforeHalf = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY < rect.top + rect.height / 2;
  };
  const resolveIndicatorRect = (row, before) => {
    const body = bodyRef.current;
    if (!body) return null;
    const rowRect = row.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    return {
      top: (before ? rowRect.top : rowRect.bottom) - bodyRect.top + body.scrollTop - 1,
      left: rowRect.left - bodyRect.left,
      width: rowRect.width,
    };
  };
  const updateIndicator = (rect) => setIndicator((prev) => (
    (prev || rect) && (!prev || !rect
      || prev.top !== rect.top || prev.left !== rect.left || prev.width !== rect.width) ? rect : prev
  ));

  const rowDragStart = useLatestCallback((descriptor, event) => {
    const kind = descriptor.kind === 'session' ? 'session' : 'entry';
    if (kind === 'entry' && isWeChatWorkspace(descriptor.key)) return;
    dragRef.current = { kind, key: descriptor.key, containerKey: descriptor.containerKey };
    setDrag(dragRef.current);
    if (event?.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      try { event.dataTransfer.setData('text/plain', descriptor.key); } catch { /* ignore */ }
    }
  });
  const rowDragEnd = useLatestCallback(() => {
    dragRef.current = null;
    setDrag(null);
    setIndicator(null);
  });

  const resolveDrop = useLatestCallback((descriptor, event) => {
    const dragState = dragRef.current;
    if (!dragState) { updateIndicator(null); return null; }
    const before = isBeforeHalf(event);
    let containerKey = null;
    let insertIndex = -1;
    if (dragState.kind === 'session') {
      if (descriptor.kind === 'session' && descriptor.containerKey === dragState.containerKey) {
        containerKey = dragState.containerKey;
        insertIndex = before ? descriptor.index : descriptor.index + 1;
      } else if (descriptor.kind === 'group-header' && descriptor.key === dragState.containerKey) {
        containerKey = dragState.containerKey;
        insertIndex = before ? 0 : descriptor.sessionCount;
      }
    } else if (descriptor.kind === 'group-header' || descriptor.kind === 'entry') {
      if (isWeChatWorkspace(descriptor.key)) { updateIndicator(null); return null; }
      containerKey = TOP_LEVEL_CONTAINER;
      insertIndex = before ? descriptor.index : descriptor.index + 1;
    }
    if (!containerKey) { updateIndicator(null); return null; }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    updateIndicator(resolveIndicatorRect(event.currentTarget, before));
    return { containerKey, insertIndex };
  });
  const rowDragOver = useLatestCallback((descriptor, event) => { resolveDrop(descriptor, event); });

  const commitReorder = useLatestCallback((dragState, containerKey, insertIndex) => {
    if (dragState.kind === 'session') {
      const group = listEntries.find((entry) => entry.type === 'group' && entry.key === containerKey);
      if (!group) return;
      const ids = group.sessions.map((session) => session.id);
      const from = ids.indexOf(dragState.key);
      if (from < 0) return;
      moveItem(ids, from, insertIndex);
      onReorder((prev) => ({
        groups: prev?.groups ?? null,
        sessions: { ...(prev?.sessions || {}), [containerKey]: ids },
      }));
    } else {
      const keys = listEntries.map(entryKeyOf);
      const from = keys.indexOf(dragState.key);
      if (from < 0) return;
      moveItem(keys, from, insertIndex);
      onReorder((prev) => ({ groups: keys, sessions: prev?.sessions || {} }));
    }
  });
  const rowDragDrop = useLatestCallback((descriptor, event) => {
    const dragState = dragRef.current;
    const target = resolveDrop(descriptor, event);
    if (!dragState || !target) return;
    commitReorder(dragState, target.containerKey, target.insertIndex);
    rowDragEnd();
  });

  const [collapsedGroups, setCollapsedGroups] = useState({});
  const pinnedSet = useMemo(() => new Set(pinnedWorkspaces), [pinnedWorkspaces]);
  const groupKeys = useMemo(
    () => listEntries.filter((entry) => entry.type === 'group').map((entry) => entry.key),
    [listEntries]
  );
  const allCollapsed = groupKeys.length > 0 && groupKeys.every((key) => collapsedGroups[key]);
  const toggleAllGroups = useLatestCallback(() => {
    setCollapsedGroups(allCollapsed ? {} : Object.fromEntries(groupKeys.map((key) => [key, true])));
  });
  const toggleGroup = useLatestCallback((groupKey) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupKey]: !prev[groupKey]
    }));
  });

  const [renameTarget, setRenameTarget] = useState('');
  const [renameName, setRenameName] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState('');
  const composingRef = useRef(false);
  const renameInputRef = useRef(null);
  const renameTargetRef = useRef('');
  const renameSubmittingRef = useRef(false);
  useEffect(() => {
    if (renameTarget) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renameTarget]);

  const cancelRename = useLatestCallback(() => {
    renameTargetRef.current = '';
    setRenameTarget('');
  });

  const saveRename = useLatestCallback(async () => {
    const target = renameTargetRef.current;
    if (!target || isWeChatWorkspace(target) || renameSubmittingRef.current || composingRef.current) return;
    const name = renameName.trim();
    if (!name) { setRenameError('请输入工作空间名称'); return; }
    if (Array.from(name).length > 20) { setRenameError('工作空间名称最多20字'); return; }
    if (name === '.' || name === '..' || /[<>:"/\\|?*\x00-\x1f\x7f]/.test(name)
      || /[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) {
      setRenameError('请输入有效的文件夹名称（不能包含路径或特殊字符）'); return;
    }
    if (name === getPathBasename(target)) {
      cancelRename();
      return;
    }
    renameSubmittingRef.current = true;
    setRenameError('');
    setRenaming(true);
    try {
      await onRenameWorkspace(target, name);
      cancelRename();
    } catch (error) {
      const message = error?.message;
      setRenameError(typeof message === 'string' && message.length <= 80 && !/[\/\\]|ENOENT|lstat|rename '/.test(message)
        ? message : '重命名失败，请刷新后重试');
    } finally {
      renameSubmittingRef.current = false;
      setRenaming(false);
    }
  });

  const handleRenameWorkspace = useLatestCallback((event, workspacePath) => {
    event.stopPropagation();
    if (isWeChatWorkspace(workspacePath) || renameSubmittingRef.current || renameTargetRef.current === workspacePath) return;
    renameTargetRef.current = workspacePath;
    setRenameTarget(workspacePath);
    setRenameError('');
    composingRef.current = false;
    setRenameName(getPathBasename(workspacePath));
  });

  return (
    <div className={`chat-history-list ${visible ? 'is-visible' : 'is-hidden'}`}>
      <div className="chat-history-list__header">
        <div className="chat-history-list__title">任务列表</div>
        <div className="chat-history-list__header-actions">
          <button
            type="button"
            className="chat-history-list__toggle-all"
            aria-label={allCollapsed ? '展开全部' : '折叠全部'}
            title={allCollapsed ? '展开全部' : '折叠全部'}
            onClick={toggleAllGroups}
            disabled={groupKeys.length === 0}
          >
            {allCollapsed
              ? <ListChevronsUpDown size={14} strokeWidth={1.9} aria-hidden="true" />
              : <ListChevronsDownUp size={14} strokeWidth={1.9} aria-hidden="true" />}
          </button>
          {onCreateWorkspace && (
            <button
              type="button"
              className="chat-history-list__create-workspace"
              aria-label="新建工作空间"
              title="新建工作空间"
              onClick={onCreateWorkspace}
            >
              <Plus size={16} strokeWidth={1.9} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div
        className="chat-history-list__body"
        ref={bodyRef}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) updateIndicator(null);
        }}
      >
        {indicator && (
          <div
            className="chat-history-list__drop-indicator"
            style={{ top: `${indicator.top}px`, left: `${indicator.left}px`, width: `${indicator.width}px` }}
          />
        )}
        {listEntries.length === 0 ? (
          <div className="chat-history-list__empty">暂无会话记录</div>
        ) : (
          listEntries.map((entry, index) => entry.type === 'session' ? (
            <SessionRow key={entry.key} session={entry.session}
              isActive={entry.session.id === activeSessionId}
              isDragging={drag?.key === entry.session.id}
              dnd={{
                kind: 'entry', key: entry.session.id, containerKey: TOP_LEVEL_CONTAINER, index,
                onStart: rowDragStart, onOver: rowDragOver, onDrop: rowDragDrop, onEnd: rowDragEnd,
              }}
              onSelectSession={onSelectSession} onDeleteSession={onDeleteSession} />
          ) : (
            <WorkspaceGroup key={entry.key} entry={entry} collapsed={Boolean(collapsedGroups[entry.key])}
              activeSessionId={activeWorkspacePath === entry.key ? activeSessionId : undefined}
              isActiveWorkspace={activeWorkspacePath === entry.key} isPinned={pinnedSet.has(entry.key)}
              isRenameTarget={renameTarget === entry.key}
              renameName={renameTarget === entry.key ? renameName : ''}
              renameError={renameTarget === entry.key ? renameError : ''}
              renaming={renameTarget === entry.key && renaming}
              renameInputRef={renameInputRef} composingRef={composingRef} renameSubmittingRef={renameSubmittingRef}
              setRenameName={setRenameName} setRenameError={setRenameError}
              saveRename={saveRename} cancelRename={cancelRename} handleRenameWorkspace={handleRenameWorkspace}
              toggleGroup={toggleGroup} onCreateSession={onCreateSession} onSelectSession={onSelectSession}
              onDeleteSession={onDeleteSession} onDeleteWorkspace={onDeleteWorkspace}
              onTogglePinWorkspace={onTogglePinWorkspace}
              dragKey={drag?.key ?? ''} topIndex={index}
              rowDragStart={rowDragStart} rowDragOver={rowDragOver}
              rowDragDrop={rowDragDrop} rowDragEnd={rowDragEnd} />
          ))
        )}
      </div>
    </div>
  );
});

const ChatHistoryList = ({
  sessions = EMPTY_SESSIONS, activeSessionId, visible = true,
  onCreateSession, onSelectSession, onDeleteSession, onDeleteWorkspace, onRenameWorkspace,
  onCreateWorkspace,
  weChatWorkspacePath = '',
}) => {
  const cacheRef = useRef(null);
  const [manualOrder, setManualOrder] = useState(loadManualOrder);
  const [pinnedWorkspaces, setPinnedWorkspaces] = useState(loadPinnedWorkspaces);
  const [weChatWorkspaces, setWeChatWorkspaces] = useState(loadWeChatWorkspaces);
  const model = useMemo(() => {
    const reservedPath = normalizePath(weChatWorkspacePath);
    const discoveredPaths = sessions.map(getSessionWorkspacePath).filter(isWeChatWorkspace);
    // The initial logical key is not a filesystem path. Replace it once the app path is known.
    const path = reservedPath === 'wechatclaw'
      ? discoveredPaths[0] || weChatWorkspaces.find((item) => item !== 'wechatclaw') || reservedPath
      : reservedPath;
    const retainedPaths = path && isWeChatWorkspace(path)
      ? [...new Set([path, ...weChatWorkspaces.filter((item) => item !== 'wechatclaw')])]
      : weChatWorkspaces;
    return buildListModel(sessions, cacheRef.current, manualOrder, pinnedWorkspaces, retainedPaths);
  }, [sessions, manualOrder, pinnedWorkspaces, weChatWorkspaces, weChatWorkspacePath]);
  useLayoutEffect(() => {
    cacheRef.current = model;
    const appeared = [...model.groups.keys()].filter(isWeChatWorkspace);
    const next = [...new Set([...weChatWorkspaces, ...appeared])];
    if (sameItems(weChatWorkspaces, next)) return;
    saveWeChatWorkspaces(next);
    setWeChatWorkspaces(next);
  }, [model, weChatWorkspaces]);
  useEffect(() => {
    const handleWorkspaceRenamed = (event) => {
      const source = normalizePath(event.detail?.source);
      const target = normalizePath(event.detail?.target);
      if (!source || !target || source === target) return;
      setPinnedWorkspaces((prev) => {
        const next = prev.map((path) => path === source || path.startsWith(`${source}/`)
          ? target + path.slice(source.length) : path);
        if (next.every((path, index) => path === prev[index])) return prev;
        savePinnedWorkspaces(next);
        return next;
      });
    };
    window.addEventListener('workspace-renamed', handleWorkspaceRenamed);
    return () => window.removeEventListener('workspace-renamed', handleWorkspaceRenamed);
  }, []);
  const togglePinWorkspace = useLatestCallback((workspacePath) => {
    if (isWeChatWorkspace(workspacePath)) return;
    setPinnedWorkspaces((prev) => {
      const next = prev.includes(workspacePath)
        ? prev.filter((path) => path !== workspacePath)
        : [...prev, workspacePath];
      savePinnedWorkspaces(next);
      return next;
    });
  });
  const reorderManualOrder = useCallback((updater) => {
    setManualOrder((prev) => {
      const next = updater(prev);
      if (!next) return prev;
      saveManualOrder(next);
      return next;
    });
  }, []);
  const createSession = useLatestCallback(onCreateSession);
  const createWorkspace = useLatestCallback(onCreateWorkspace);
  const selectSession = useLatestCallback(onSelectSession);
  const deleteSession = useLatestCallback(onDeleteSession);
  const deleteWorkspace = useLatestCallback((path) => {
    if (!isWeChatWorkspace(path)) return onDeleteWorkspace?.(path);
  });
  const renameWorkspace = useLatestCallback((path, name) => {
    if (!isWeChatWorkspace(path)) return onRenameWorkspace?.(path, name);
  });
  return (
    <HistoryList listEntries={model.entries} activeSessionId={activeSessionId} visible={visible}
      activeWorkspacePath={model.byId.get(activeSessionId)?.workspacePath || ''}
      pinnedWorkspaces={pinnedWorkspaces}
      onCreateSession={createSession} onSelectSession={selectSession} onDeleteSession={deleteSession}
      onDeleteWorkspace={deleteWorkspace} onRenameWorkspace={renameWorkspace}
      onTogglePinWorkspace={togglePinWorkspace} onReorder={reorderManualOrder}
      onCreateWorkspace={onCreateWorkspace ? createWorkspace : undefined} />
  );
};

export default ChatHistoryList;
