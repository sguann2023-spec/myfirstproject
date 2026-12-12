import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React, { act, useMemo, useSyncExternalStore } from 'react';
import { configureStore } from '@reduxjs/toolkit';
import permissionsReducer, { toolPermissionsActions as permissions } from '../../renderer/src/store/toolPermissions';
import { isChatSessionAwaitingConfirmation, isChatSessionCompleted } from '../../shared/chatSessionCompletion';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ChatHistoryList, { formatChatSessionTime, isWeChatWorkspace } from './ChatHistoryList';
import { getWorkspaceActivityPaths, isWorkspaceRunning, workspaceActivity, workspacePathsOverlap } from '../../main/services/agents/services/workspaceRename';

const renderCounts = vi.hoisted(() => ({ group: vi.fn(), row: vi.fn() }));
vi.mock('lucide-react', async (importOriginal) => {
  const icons = await importOriginal();
  return {
    ...icons,
    Folder: (props) => { renderCounts.group(); return <icons.Folder {...props} />; },
    FolderOpen: (props) => { renderCounts.group(); return <icons.FolderOpen {...props} />; },
    X: (props) => { renderCounts.row(); return <icons.X {...props} />; },
  };
});

describe('waiting for AskUserQuestion confirmation', () => {
  const request = { requestId: 'q1', toolName: 'AskUserQuestion', toolCallId: 'runtime-1:call', input: {}, createdAt: 1 };

  it.each(['pending', 'submitting-allow', 'submitting-deny', 'invoking'])('derives %s without changing busy/completion semantics', (status) => {
    const current = { runtimeSessionId: 'runtime-1', isPending: true, isFulfilled: true };
    const requests = { q1: { ...request, status } };
    expect(isChatSessionAwaitingConfirmation(current, requests)).toBe(status !== 'invoking');
    expect(isChatSessionCompleted(current)).toBe(false);
    expect(current.isPending).toBe(true);
    expect(isChatSessionAwaitingConfirmation({ ...current, isPending: false }, requests)).toBe(false);
  });

  it('matches only the exact runtime namespace, not the selected chat or raw IDs', () => {
    const requests = { q1: { ...request, status: 'pending' } };
    for (const runtimeSessionId of ['', 'runtime', 'runtime-10', 'other']) {
      expect(isChatSessionAwaitingConfirmation({ runtimeSessionId, isPending: true }, requests)).toBe(false);
    }
    for (const override of [{ toolName: 'Bash' }, { autoApprove: true }, { toolCallId: 'call' }]) {
      expect(isChatSessionAwaitingConfirmation({ runtimeSessionId: 'runtime-1', isPending: true }, { q1: { ...requests.q1, ...override } })).toBe(false);
    }
  });

  it('reacts to real Redux transitions through the HomePage subscription and list projection', async () => {
    const store = configureStore({ reducer: { toolPermissions: permissionsReducer } });
    // Run the actual HomePage hooks/projection rather than a parallel test implementation.
    const home = fs.readFileSync(`${process.cwd()}/src/page/HomePage/HomePage.jsx`, 'utf8');
    const hookStart = home.indexOf('  const toolPermissionRequests = useSyncExternalStore(');
    const projection = home.slice(hookStart, home.indexOf('  const deferActiveChatHistoryHydration', hookStart))
      + home.slice(home.indexOf('  const chatSessionsWithStatus ='), home.indexOf('\n\n  useLayoutEffect(() => {\n    chatSessionsRef.current = chatSessions;', hookStart));
    const derive = new Function('useSyncExternalStore', 'useMemo', 'appStore', 'chatSessions', 'chatSessionInFlightMap', 'chatSessionFulfilledMap', 'isChatSessionAwaitingConfirmation', 'isChatSessionCompleted', 'chatSessionUnreadMap', `${projection}; return chatSessionsWithStatus;`);
    const chats = [
      { ...session, runtimeSessionId: 'runtime-1' },
      { id: 's2', title: '另一个会话', runtimeSessionId: 'runtime-10' }
    ];
    let busy = { s1: true, s2: true };
    let activeId = 's2';
    const select = vi.fn(), remove = vi.fn();
    function ConnectedList() {
      const sessions = derive(useSyncExternalStore, useMemo, store, chats, busy, {}, isChatSessionAwaitingConfirmation, isChatSessionCompleted, {});
      return <ChatHistoryList sessions={sessions} activeSessionId={activeId} onSelectSession={select} onDeleteSession={remove} />;
    }
    const render = () => act(async () => root.render(<ConnectedList />));
    const dispatch = (action) => act(async () => { store.dispatch(action); });
    const badge = () => container.querySelector('.chat-history-list__confirmation-badge');
    await render(); expect(badge()).toBeNull();
    await dispatch(permissions.requestReceived(request));
    expect(badge().textContent).toBe('等待确认');
    expect(badge().previousElementSibling.textContent).toBe('会话');
    expect(container.querySelectorAll('.chat-history-list__confirmation-badge')).toHaveLength(1);
    expect(container.querySelectorAll('[aria-label="对话中"]')).toHaveLength(1);
    expect(container.querySelectorAll('[aria-label="等待确认"]')).toHaveLength(1);
    activeId = 's1'; await render(); expect(badge()).not.toBeNull();
    await click(badge()); expect(select).toHaveBeenLastCalledWith('s1');
    await click(badge().parentElement.querySelector('[aria-label="删除会话"]'));
    expect(remove).toHaveBeenCalledWith('s1'); expect(select).toHaveBeenCalledTimes(1);
    await dispatch(permissions.submissionSent({ requestId: 'q1', behavior: 'allow' })); expect(badge()).not.toBeNull();
    await dispatch(permissions.submissionFailed({ requestId: 'q1' })); expect(badge()).not.toBeNull();
    await dispatch(permissions.submissionSent({ requestId: 'q1', behavior: 'allow' }));
    await dispatch(permissions.requestResolved({ requestId: 'q1', behavior: 'allow', reason: 'response' }));
    expect(badge()).toBeNull(); expect(container.querySelectorAll('[aria-label="对话中"]')).toHaveLength(2);
    await dispatch(permissions.requestReceived(request));
    busy = { s1: false, s2: true }; await render(); expect(badge()).toBeNull();
    busy = { s1: true, s2: true }; await render();
    await dispatch(permissions.requestResolved({ requestId: 'q1', behavior: 'deny', reason: 'aborted' })); expect(badge()).toBeNull();
    await dispatch(permissions.requestReceived(request));
    await dispatch(permissions.clearPending()); expect(badge()).toBeNull();
    await dispatch(permissions.requestReceived(request));
    await dispatch(permissions.removeByToolCallId({ toolCallId: request.toolCallId })); expect(badge()).toBeNull();
  });
});

let container, root, rename;
const session = { id: 's1', title: '会话', accessible_paths: ['/work/old'], configuration: { selected_workspace_path: '/work/old' } };
const click = async (element) => act(async () => element.click());
const input = () => container.querySelector('input[aria-label="工作空间名称"]');
const key = async (value, extra = {}, element = input()) => act(async () => {
  element.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...extra }));
});
const blur = async (element = input()) => act(async () => {
  element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
});
async function change(value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input(), value);
    input().dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function open() {
  await click(container.querySelector('[aria-label="更多工作空间操作"]'));
  await click(document.querySelector('.chat-history-list__group-menu [aria-label="重命名"]'));
}
beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.removeItem('chat-history:wechat-workspaces');
  window.toast = { error: vi.fn() };
  rename = vi.fn().mockResolvedValue(undefined);
  container = document.createElement('div'); document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<ChatHistoryList sessions={[session]} onRenameWorkspace={rename} />));
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); delete window.toast;
  workspaceActivity.runPaths.clear(); workspaceActivity.runs = 0; workspaceActivity.renaming = false;
});

describe('confirmation indicators', () => {
  it('prioritizes waiting over pending and unread, then restores the original indicators', async () => {
    const render = async (flags) => act(async () => root.render(<ChatHistoryList sessions={[{ ...session, isUnseen: true, ...flags }]} />));
    await render({ isPending: true, isAwaitingConfirmation: true });
    expect(container.querySelectorAll('.chat-history-list__status-dot')).toHaveLength(1);
    expect(container.querySelector('[aria-label="等待确认"]')).not.toBeNull();
    await click(container.querySelector('.chat-history-list__group-toggle'));
    expect(container.querySelector('.chat-history-list__confirmation-badge').textContent).toBe('等待确认');
    expect(container.querySelector('[aria-label="分组有未读任务结果"]')).toBeNull();
    await render({ isPending: true });
    expect(container.querySelector('.chat-history-list__confirmation-badge')).toBeNull();
    expect(container.querySelector('[aria-label="分组有未读任务结果"]')).not.toBeNull();
    await click(container.querySelector('.chat-history-list__group-toggle'));
    expect(container.querySelector('[aria-label="对话中"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="未读任务结果"]')).toBeNull();
    await render({ isPending: false });
    expect(container.querySelector('[aria-label="未读任务结果"]')).not.toBeNull();
  });
});

describe('collapsed workspace status aggregation', () => {
  const failedMessages = [{ role: 'assistant', content: '', error: { message: 'boom' } }];
  const makeSession = (id, flags = {}) => ({
    id, title: id, accessible_paths: ['/work/old'],
    configuration: { selected_workspace_path: '/work/old' }, ...flags,
  });
  const renderSessions = async (sessions) => act(async () => root.render(<ChatHistoryList sessions={sessions} />));
  const collapse = async () => click(container.querySelector('.chat-history-list__group-toggle'));
  const groupStatus = () => ({
    badge: container.querySelector('.chat-history-list__group-title .chat-history-list__confirmation-badge'),
    unseen: container.querySelector('[aria-label="分组有未读任务结果"]'),
    failed: container.querySelector('[aria-label="分组有失败任务"]'),
    pending: container.querySelector('[aria-label="分组有任务进行中"]'),
  });

  it('shows one status by priority: awaiting > unseen > failed > pending', async () => {
    const pending = makeSession('p', { isPending: true });
    const failed = makeSession('f', { messages: failedMessages });
    const unseen = makeSession('u', { isUnseen: true });
    const awaiting = makeSession('a', { isPending: true, isAwaitingConfirmation: true });
    await renderSessions([pending]);
    await collapse();
    expect(groupStatus().pending).not.toBeNull();
    await renderSessions([pending, failed]);
    expect(groupStatus().failed).not.toBeNull();
    expect(groupStatus().pending).toBeNull();
    await renderSessions([pending, failed, unseen]);
    expect(groupStatus().unseen).not.toBeNull();
    expect(groupStatus().failed).toBeNull();
    await renderSessions([pending, failed, unseen, awaiting]);
    expect(groupStatus().badge?.textContent).toBe('等待确认');
    expect(groupStatus().unseen).toBeNull();
    await renderSessions([pending, failed, unseen]);
    expect(groupStatus().badge).toBeNull();
    expect(groupStatus().unseen).not.toBeNull();
  });

  it('counts a failed unread task as failed, not as completed-unread', async () => {
    await renderSessions([makeSession('f', { messages: failedMessages, isUnseen: true })]);
    await collapse();
    expect(groupStatus().failed).not.toBeNull();
    expect(groupStatus().unseen).toBeNull();
    await collapse();
    expect(container.querySelector('[aria-label="任务失败"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="未读任务结果"]')).toBeNull();
  });

  it('ignores cancelled turns and clears failure while a retry is running', async () => {
    const cancelled = makeSession('c', { messages: [{ role: 'assistant', error: { category: 'aborted' }, aborted: true }] });
    const abortedFlag = makeSession('b', { messages: [{ role: 'assistant', error: { message: 'x' }, aborted: true }] });
    await renderSessions([cancelled, abortedFlag]);
    await collapse();
    expect(groupStatus().failed).toBeNull();
    await renderSessions([makeSession('f', { messages: failedMessages, isPending: true })]);
    expect(groupStatus().failed).toBeNull();
    expect(groupStatus().pending).not.toBeNull();
  });

  it('centers the collapsed badge through a flex title row', () => {
    const css = fs.readFileSync(`${process.cwd()}/src/components/ChatHistoryList/ChatHistoryList.css`, 'utf8');
    const rule = css.match(/__group-title\s*\{([^}]+)\}/)?.[1];
    expect(rule).toContain('display: flex');
    expect(rule).toContain('align-items: center');
  });
});

describe('history render isolation', () => {
  const makeSessions = () => Array.from({ length: 100 }, (_, index) => ({
    id: `perf-${index}`, title: `Chat ${index}`, createdAt: index + 1,
    lastUserMessageAt: index + 1, accessible_paths: [`/work/group-${index}`],
    isPending: false, isFulfilled: false,
  }));
  const resetCounts = () => { renderCounts.group.mockClear(); renderCounts.row.mockClear(); };

  it('skips groups and rows for message-only changes while using the latest callbacks', async () => {
    const sessions = makeSessions();
    const oldSelect = vi.fn(), newSelect = vi.fn(), newDelete = vi.fn();
    await act(async () => root.render(<ChatHistoryList sessions={sessions} onSelectSession={oldSelect} />));
    resetCounts();
    await act(async () => root.render(<ChatHistoryList
      sessions={sessions.map(item => ({ ...item, messages: [{ role: 'assistant', content: 'updated' }] }))}
      onSelectSession={newSelect} onDeleteSession={newDelete} />));
    expect(renderCounts.group).not.toHaveBeenCalled();
    expect(renderCounts.row).not.toHaveBeenCalled();
    await click(container.querySelector('.chat-history-list__item:not(.chat-history-list__group-toggle)'));
    expect(newSelect).toHaveBeenCalledExactlyOnceWith('perf-99');
    expect(oldSelect).not.toHaveBeenCalled();
    await click(container.querySelector('[aria-label="删除会话"]'));
    expect(newDelete).toHaveBeenCalledExactlyOnceWith('perf-99');
    expect(newSelect).toHaveBeenCalledTimes(1);
  });

  it('renders only the changed workspace and row when a session completes', async () => {
    const sessions = makeSessions();
    await act(async () => root.render(<ChatHistoryList sessions={sessions.map(item => ({ ...item, isPending: item.id === 'perf-50' }))} />));
    resetCounts();
    await act(async () => root.render(<ChatHistoryList sessions={sessions.map(item => ({ ...item, isFulfilled: item.id === 'perf-50', isUnseen: item.id === 'perf-50' }))} />));
    expect(renderCounts.group).toHaveBeenCalledTimes(1);
    expect(renderCounts.row).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[aria-label="对话中"]')).toBeNull();
    expect(container.querySelectorAll('[aria-label="未读任务结果"]')).toHaveLength(1);
  });

  it('shows the completed dot only for unseen background completions', async () => {
    const completed = makeSessions().slice(0, 2).map(item => ({ ...item, isFulfilled: true }));
    // 刚在眼前看完的会话（fulfilled 但未标 unseen）切走后不应显示待查看圆点。
    await act(async () => root.render(<ChatHistoryList sessions={completed} />));
    expect(container.querySelectorAll('[aria-label="未读任务结果"]')).toHaveLength(0);
    // 后台完成的会话标为 unseen 后显示圆点；查看后 unseen 清除则圆点消失。
    await act(async () => root.render(<ChatHistoryList sessions={completed.map((item, index) => ({ ...item, isUnseen: index === 0 }))} />));
    expect(container.querySelectorAll('[aria-label="未读任务结果"]')).toHaveLength(1);
    await act(async () => root.render(<ChatHistoryList sessions={completed} />));
    expect(container.querySelectorAll('[aria-label="未读任务结果"]')).toHaveLength(0);
  });

  it('shows unread failures on the active row and aggregates collapsed groups', async () => {
    const unread = [{ ...session, isUnseen: true, isFulfilled: false }];
    await act(async () => root.render(<ChatHistoryList sessions={unread} activeSessionId="s1" />));
    expect(container.querySelectorAll('[aria-label="未读任务结果"]')).toHaveLength(1);
    await click(container.querySelector('.chat-history-list__group-toggle'));
    expect(container.querySelector('[aria-label="分组有未读任务结果"]')).not.toBeNull();
    await act(async () => root.render(<ChatHistoryList sessions={[{ ...unread[0], isUnseen: false }]} activeSessionId="s1" />));
    expect(container.querySelector('[aria-label="分组有未读任务结果"]')).toBeNull();
  });

  it('does not rerender session rows while editing a workspace name', async () => {
    await act(async () => root.render(<ChatHistoryList sessions={makeSessions()} onRenameWorkspace={rename} />));
    await open();
    resetCounts();
    await change('new workspace');
    expect(renderCounts.group).toHaveBeenCalledTimes(1);
    expect(renderCounts.row).not.toHaveBeenCalled();
    await key('Enter');
    expect(rename).toHaveBeenCalledWith('/work/group-99', 'new workspace');
  });
});

describe('workspace action menu', () => {
  const moreButton = () => container.querySelector('[aria-label="更多工作空间操作"]');
  const menu = () => document.querySelector('.chat-history-list__group-menu');
  const menuItem = (label) => menu()?.querySelector(`[aria-label="${label}"]`);

  afterEach(() => { delete window.api; });

  it('collects rename, reveal, pin and delete without collapsing the group', async () => {
    await click(moreButton());
    expect(menu()).not.toBeNull();
    expect(menuItem('重命名')).not.toBeNull();
    expect(menuItem('在 Finder 中打开')).not.toBeNull();
    expect(menuItem('置顶')).not.toBeNull();
    expect(menuItem('删除')).not.toBeNull();
    expect(container.querySelector('.chat-history-list__group-toggle').classList.contains('is-expanded')).toBe(true);
    expect(moreButton().getAttribute('aria-expanded')).toBe('true');
  });

  it('opens the workspace folder through the file API and toasts on failure', async () => {
    const openPath = vi.fn().mockResolvedValue(undefined);
    window.api = { file: { openPath } };
    await click(moreButton());
    await click(menuItem('在 Finder 中打开'));
    expect(openPath).toHaveBeenCalledExactlyOnceWith('/work/old');
    expect(menu()).toBeNull();
    window.api = { file: { openPath: vi.fn().mockRejectedValue(new Error('nope')) } };
    await click(moreButton());
    await click(menuItem('在 Finder 中打开'));
    await act(async () => {});
    expect(window.toast.error).toHaveBeenCalledWith('打开文件夹失败');
  });

  it('disables delete for the active workspace', async () => {
    await act(async () => root.render(<ChatHistoryList sessions={[session]} activeSessionId="s1" onRenameWorkspace={rename} />));
    await click(moreButton());
    expect(menuItem('删除').disabled).toBe(true);
    expect(menuItem('删除').title).toContain('无法删除');
  });

  it('closes on Escape and outside mousedown', async () => {
    await click(moreButton());
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    expect(menu()).toBeNull();
    await click(moreButton());
    await act(async () => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(menu()).toBeNull();
  });

  it('routes rename and delete through the menu', async () => {
    const removeWorkspace = vi.fn();
    await act(async () => root.render(<ChatHistoryList sessions={[session]} onRenameWorkspace={rename} onDeleteWorkspace={removeWorkspace} />));
    await click(moreButton());
    await click(menuItem('删除'));
    expect(removeWorkspace).toHaveBeenCalledWith('/work/old');
    expect(menu()).toBeNull();
    await click(moreButton());
    await click(menuItem('重命名'));
    expect(input().value).toBe('old');
  });
});

describe('workspace inline rename', () => {
  it('replaces the original title in its row, focuses and selects without a portal', async () => {
    const title = container.querySelector('.chat-history-list__group-title');
    const row = title.parentElement;
    await open();
    expect(row.contains(input())).toBe(true);
    expect(container.querySelector('.chat-history-list__group-title')).toBeNull();
    expect(document.querySelector('[role="dialog"], .chat-history-rename__mask')).toBeNull();
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe('old');
    expect(input().selectionStart).toBe(0);
    expect(input().selectionEnd).toBe(3);
    expect(container.querySelector('.chat-history-list__group-toggle').classList.contains('is-expanded')).toBe(true);
  });

  it('saves a trimmed new name through the backend callback on Enter', async () => {
    await open(); await change('  renamed  '); await key('Enter');
    expect(rename).toHaveBeenCalledExactlyOnceWith('/work/old', 'renamed');
    expect(input()).toBeNull();
  });

  it('saves on blur', async () => {
    await open(); await change('new'); await blur();
    expect(rename).toHaveBeenCalledExactlyOnceWith('/work/old', 'new');
    expect(input()).toBeNull();
  });

  it('guards Enter plus blur in the same event batch and disables while pending', async () => {
    let resolve;
    rename.mockImplementation(() => new Promise((done) => { resolve = done; }));
    await open(); await change('new');
    const editor = input();
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(rename).toHaveBeenCalledExactlyOnceWith('/work/old', 'new');
    expect(input().readOnly).toBe(true);
    await key('Escape');
    expect(input()).not.toBeNull();
    await act(async () => resolve());
    expect(input()).toBeNull();
  });

  it('cancels on Escape before a following blur can submit', async () => {
    await open(); await change('discard');
    const editor = input();
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      editor.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(rename).not.toHaveBeenCalled();
    expect(input()).toBeNull();
    expect(container.querySelector('.chat-history-list__group-title').textContent).toBe('old');
    await open(); expect(input().value).toBe('old');
  });

  it.each(['Enter', 'blur'])('rejects whitespace-only names on %s', async (action) => {
    await open(); await change('   ');
    if (action === 'blur') await blur(); else await key(action);
    expect(rename).not.toHaveBeenCalled();
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(container.querySelector('[role=alert]').textContent).toContain('请输入');
  });

  it('does not submit unchanged names', async () => {
    await open(); await key('Enter');
    expect(rename).not.toHaveBeenCalled();
    expect(input()).toBeNull();
  });

  it('shows inline failures, retains the draft and allows for a successful retry', async () => {
    rename.mockRejectedValueOnce(new Error('同名目录已存在'));
    await open(); await change('new'); await key('Enter');
    expect(container.querySelector('[role=alert]').textContent).toContain('同名目录已存在');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().disabled).toBe(false);
    expect(input().value).toBe('new');
    expect(document.activeElement).toBe(input());
    await change('retry'); await key('Enter');
    expect(rename).toHaveBeenLastCalledWith('/work/old', 'retry');
    expect(rename).toHaveBeenCalledTimes(2);
    expect(input()).toBeNull();
  });

  it('handles non-Error rejection with a fallback toast and allows cancelling', async () => {
    rename.mockRejectedValueOnce(null);
    await open(); await change('new'); await blur();
    expect(container.querySelector('[role=alert]').textContent).toContain('重命名失败');
    expect(input().disabled).toBe(false);
    await key('Escape'); expect(input()).toBeNull();
  });

  it('stops editing clicks and keyboard events from bubbling to the group', async () => {
    await open();
    const group = container.querySelector('.chat-history-list__group-toggle');
    const ancestorKey = vi.fn();
    document.addEventListener('keydown', ancestorKey);
    document.addEventListener('keyup', ancestorKey);
    await click(input()); await key(' ');
    await act(async () => input().dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true })));
    expect(ancestorKey).not.toHaveBeenCalled();
    expect(group.classList.contains('is-expanded')).toBe(true);
    expect(rename).not.toHaveBeenCalled();
    document.removeEventListener('keydown', ancestorKey);
    document.removeEventListener('keyup', ancestorKey);
  });

  it('does not submit Enter used to confirm an IME composition', async () => {
    await open(); await change('新名称'); await key('Enter', { isComposing: true });
    expect(rename).not.toHaveBeenCalled();
    expect(input()).not.toBeNull();
    await key('Enter'); expect(rename).toHaveBeenCalledExactlyOnceWith('/work/old', '新名称');
  });
});

it('limits pasted astral Unicode to 20 codepoints without splitting surrogates', async () => {
  await open(); await change('😀'.repeat(21));
  expect(input().value).toBe('😀'.repeat(20));
  await key('Enter'); expect(rename).toHaveBeenCalledWith('/work/old', '😀'.repeat(20));
});
it.each(['a/b', 'CON', '..'])('shows an inline invalid-name error for %s', async (name) => {
  await open(); await change(name); await blur();
  expect(rename).not.toHaveBeenCalled();
  expect(input().getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelector('[role=alert]').textContent).toContain('有效');
});
it('does not steal focus on failed blur and retries the same draft', async () => {
  rename.mockRejectedValueOnce(new Error('后端失败'));
  await open(); await change('retry');
  const outside = document.createElement('button'); document.body.appendChild(outside);
  await act(async () => outside.focus());
  expect(document.activeElement).toBe(outside);
  expect(input().value).toBe('retry');
  expect(container.querySelector('[role=alert]').textContent).toContain('后端失败');
  await key('Enter'); expect(rename).toHaveBeenCalledTimes(2);
  outside.remove();
});
it('does not truncate IME mid-composition, submit or cancel it; caps on completion', async () => {
  await open();
  await act(async () => input().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await change('中'.repeat(21));
  expect(input().value).toBe('中'.repeat(21));
  await key('Enter'); await key('Escape'); await blur();
  expect(rename).not.toHaveBeenCalled(); expect(input()).not.toBeNull();
  await act(async () => input().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  expect(input().value).toBe('中'.repeat(20));
  await key('Enter', { keyCode: 229 }); expect(rename).not.toHaveBeenCalled();
  await key('Enter'); expect(rename).toHaveBeenCalledWith('/work/old', '中'.repeat(20));
});

// Execute the actual HomePage callback, preload method and IPC registration bodies.
// Only Electron transport/service boundaries are faked, not the rename callback.
function realRenameChain() {
  const read = (file) => fs.readFileSync(`${process.cwd()}/src/${file}`, 'utf8');
  const home = read('page/HomePage/HomePage.jsx');
  const ipc = read('main/services/agents/services/channels/sessionStreamIpc.ts');
  const preload = read('preload/index.ts');
  const handlers = new Map();
  const service = { renameWorkspace: vi.fn(async (source, name) => ({ source, target: `/work/${name}`, sessions: [] })) };
  const activity = workspaceActivity;
  const controllers = new Map();
  const state = { sessions: [session] };
  const requestHandler = vi.fn().mockResolvedValue({ ok: true });
  const resolveSession = vi.fn(async (id) => state.sessions.find(item => item.id === id));
  const context = { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    IpcChannel: { CherryChatStream_WorkspaceRename: 'rename' }, sessionService: service,
    workspaceActivity: activity, activeAbortControllers: controllers, broadcastSessionChanged: vi.fn(),
    getWorkspaceActivityPaths, isWorkspaceRunning, workspacePathsOverlap,
    resolveSessionById: resolveSession, requestHandler };
  const registration = ipc.slice(ipc.indexOf('  let workspaceMutationPending = false'), ipc.indexOf('  ipcMain.handle(LegacyChannels.SessionCreate, guardWorkspaceRequest'));
  vm.runInNewContext(ts.transpileModule(registration, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  vm.runInNewContext("ipcMain.handle('request', guardWorkspaceRequest(requestHandler))", context);
  const method = preload.match(/renameWorkspace: (.*),\n/)[1];
  const bridge = vm.runInNewContext(ts.transpileModule(`const rename = ${method}; rename`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
    { ipcRenderer: { invoke: (channel, payload) => handlers.get(channel)(null, payload) }, IpcChannel: context.IpcChannel });
  window.electronAPI = { cherryChatStream: { renameWorkspace: bridge } };
  const map = {};
  const inFlightMap = {};
  const version = { current: 0 };
  const callback = home.slice(home.indexOf('  const handleRenameWorkspace = async'), home.indexOf('  const handleDeleteWorkspace = async'));
  const handle = vm.runInNewContext(`${callback}; handleRenameWorkspace`, {
    window, CustomEvent, isWeChatWorkspace, workspaceRenameVersionRef: version, chatSessionSendingMap: map, chatSessionInFlightMap: inFlightMap,
    chatSessionsRef: { get current() { return state.sessions; } }, normalizeLocalPath: value => value || '',
    getSessionWorkspacePath: item => item.configuration?.selected_workspace_path || item.accessible_paths?.[0] || '',
    setChatSessions: (update) => { state.sessions = update(state.sessions); },
    readWorkspaceStore: () => ({ library: ['/work/old'], recent: [], accessTimes: {} }), writeWorkspaceStore: vi.fn()
  });
  return { handle, service, activity, map, inFlightMap, state, version, handlers, requestHandler, resolveSession, broadcast: context.broadcastSessionChanged };
}
it('broadcasts workspace rename as metadata for every affected session', async () => {
  const chain = realRenameChain();
  chain.service.renameWorkspace.mockResolvedValueOnce({ source: '/work/old', target: '/work/new',
    sessions: [{ id: 'runtime-1', agent_id: 'agent-1' }, { id: 'runtime-2', agent_id: 'agent-1' }] });
  await chain.handle('/work/old', 'new');
  expect(chain.broadcast.mock.calls).toEqual([
    ['agent-1', 'runtime-1', true, { reason: 'metadata' }],
    ['agent-1', 'runtime-2', true, { reason: 'metadata' }]
  ]);
  delete window.electronAPI;
});
it('submits through real HomePage/preload/IPC and remaps the frontend session', async () => {
  const chain = realRenameChain();
  await act(async () => root.render(<ChatHistoryList sessions={[session]} onRenameWorkspace={chain.handle} />));
  await open(); await change('新名字'); await key('Enter');
  expect(chain.service.renameWorkspace).toHaveBeenCalledWith('/work/old', '新名字', expect.any(Function));
  expect(chain.state.sessions[0].accessible_paths).toEqual(['/work/新名字']);
  expect(chain.activity.renaming).toBe(false); expect(input()).toBeNull();
  delete window.electronAPI;
});
it('surfaces frontend/backend locks and IPC errors inline and releases the gate for retry', async () => {
  const chain = realRenameChain();
  await act(async () => root.render(<ChatHistoryList sessions={[session]} onRenameWorkspace={chain.handle} />));
  await open(); await change('新名字');
  chain.map.s1 = true; await key('Enter');
  expect(chain.service.renameWorkspace).not.toHaveBeenCalled();
  expect(container.querySelector('[role=alert]').textContent).toContain('运行中');
  chain.map.s1 = false; chain.activity.runPaths.set('run', ['/work/old']); await blur();
  expect(chain.service.renameWorkspace).not.toHaveBeenCalled();
  expect(container.querySelector('[role=alert]').textContent).toContain('运行中');
  chain.activity.runPaths.clear();
  chain.service.renameWorkspace.mockRejectedValueOnce(new Error('同名文件或文件夹已存在'));
  await key('Enter'); expect(input().getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelector('[role=alert]').textContent).toContain('已存在');
  expect(chain.activity.renaming).toBe(false);
  await key('Enter'); expect(input()).toBeNull();
  delete window.electronAPI;
});

it('shows a Chinese error when the running preload does not expose renameWorkspace', async () => {
  const chain = realRenameChain();
  window.electronAPI = { cherryChatStream: {} };
  await act(async () => root.render(<ChatHistoryList sessions={[session]} onRenameWorkspace={chain.handle} />));
  await open(); await change('新名字'); await blur();
  expect(input().value).toBe('新名字');
  expect(container.querySelector('[role=alert]').textContent).toContain('重启或更新');
  delete window.electronAPI;
});
it('keeps the shared IPC rename gate until completion and rejects concurrent attempts', async () => {
  const chain = realRenameChain();
  let finish;
  chain.service.renameWorkspace.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const first = chain.handle('/work/old', 'new');
  expect(chain.activity.renaming).toBe(true);
  await expect(chain.handle('/work/old', 'other')).rejects.toThrow('运行中');
  expect(chain.service.renameWorkspace).toHaveBeenCalledTimes(1);
  finish({ source: '/work/old', target: '/work/new', sessions: [] });
  await first;
  expect(chain.activity.renaming).toBe(false);
  delete window.electronAPI;
});

it.each(['sending', 'inFlight'])('allows renaming an idle workspace while another workspace is %s', async (status) => {
  const chain = realRenameChain();
  const other = { id: 's2', accessible_paths: ['/work/other'], configuration: { selected_workspace_path: '/work/other' } };
  chain.state.sessions.push(other);
  (status === 'sending' ? chain.map : chain.inFlightMap).s2 = true;
  chain.activity.runPaths.set('other-run', ['/work/other']);
  await expect(chain.handle('/work/old', 'new')).resolves.toBeUndefined();
  expect(chain.service.renameWorkspace).toHaveBeenCalledTimes(1);
  expect(chain.state.sessions[1].accessible_paths).toEqual(['/work/other']);
  expect(chain.activity.runPaths.get('other-run')).toEqual(['/work/other']);
  delete window.electronAPI;
});

it('blocks another conversation in the target workspace, including in-flight-only state', async () => {
  const chain = realRenameChain();
  chain.state.sessions.push({ ...session, id: 's2' });
  chain.inFlightMap.s2 = true;
  await expect(chain.handle('/work/old', 'new')).rejects.toThrow('该工作空间');
  expect(chain.service.renameWorkspace).not.toHaveBeenCalled();
  delete window.electronAPI;
});

it('scopes pending IPC requests and retains their protection until the handler settles', async () => {
  const chain = realRenameChain();
  chain.state.sessions.push({ id: 's2', accessible_paths: ['/work/other'] });
  let finish;
  chain.requestHandler.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = chain.handlers.get('request')(null, { sessionId: 's2' });
  await Promise.resolve();
  await expect(chain.handle('/work/other', 'new')).rejects.toThrow('运行中');
  await expect(chain.handle('/work/old', 'new')).resolves.toBeUndefined();
  finish({ ok: true }); await pending;
  await expect(chain.handle('/work/other', 'renamed')).resolves.toBeUndefined();
  delete window.electronAPI;
});

it('protects unresolved requests and proposed workspace updates before invoking the handler', async () => {
  const chain = realRenameChain();
  let resolveSession, finish;
  chain.resolveSession.mockImplementationOnce(() => new Promise(resolve => { resolveSession = resolve; }));
  chain.requestHandler.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = chain.handlers.get('request')(null, { sessionId: 's1', accessible_paths: ['/work/other'] });
  await expect(chain.handle('/work/old', 'new')).rejects.toThrow('运行中');
  expect(chain.requestHandler).not.toHaveBeenCalled();
  resolveSession(session); await Promise.resolve();
  await expect(chain.handle('/work/other', 'new')).rejects.toThrow('运行中');
  finish({ ok: true }); await pending;
  await expect(chain.handle('/work/old', 'new')).resolves.toBeUndefined();
  delete window.electronAPI;
});

it('hides native paths even from an older backend', async () => {
  rename.mockRejectedValueOnce(new Error("ENOENT: lstat '/private/very/long/source10_28_5'"));
  await open(); await change('new'); await key('Enter');
  const alert = container.querySelector('[role=alert]');
  expect(alert.textContent).toBe('重命名失败，请刷新后重试');
  expect(alert.title).not.toContain('/private');
  const css = fs.readFileSync(`${process.cwd()}/src/components/ChatHistoryList/ChatHistoryList.css`, 'utf8');
  expect(css).toMatch(/__rename-error\s*\{[^}]*position: absolute/s);
  expect(css).toMatch(/__rename-error\s*\{[^}]*white-space: nowrap/s);
});

it('ignores late workspace hydration responses after rename, including queued state updates', async () => {
  const home = fs.readFileSync(`${process.cwd()}/src/page/HomePage/HomePage.jsx`, 'utf8');
  const start = home.indexOf('      const workspaceVersion = workspaceRenameVersionRef.current;');
  const body = home.slice(start, home.indexOf('\n    });', start));
  let resolve, queued;
  const chain = realRenameChain();
  const version = chain.version;
  const state = { ...session, runtimeSessionId: 'runtime-1' };
  const run = () => new Function('workspaceRenameVersionRef', 'chatId', 'runtimeSessionId', 'chatWorkspaceMetaHydratingRef', 'window', 'cancelled', 'normalizeLocalPath', 'chatWorkspaceHydrationSuppressedRef', 'logger', 'setChatSessions', body)(
    version, 's1', 'runtime-1', { current: new Set() },
    { electronAPI: { cherryChatStream: { getSession: () => new Promise(done => { resolve = done; }) } } },
    false, x => x || '', { current: new Set() }, { info() {}, debug() {} }, update => { queued = update; });
  run(); await chain.handle('/work/old', 'new');
  resolve({ session }); await Promise.resolve(); await Promise.resolve();
  expect(queued).toBeUndefined();
  run(); resolve({ session }); await Promise.resolve(); await Promise.resolve();
  expect(queued).toBeTypeOf('function');
  await chain.handle('/work/new', 'newer');
  const renamed = { ...state, accessible_paths: ['/work/new'] };
  expect(queued([renamed])[0]).toBe(renamed);
  delete window.electronAPI;
});

describe('session relative time', () => {
  const now = Date.parse('2026-11-04T12:00:00');
  it.each([
    [2 * 60 * 1000, '刚刚'],
    [3 * 60 * 1000, '3分'],
    [59 * 60 * 1000, '59分'],
    [60 * 60 * 1000, '1小时'],
    [23 * 60 * 60 * 1000, '23小时'],
    [24 * 60 * 60 * 1000, '1天'],
    [29 * 24 * 60 * 60 * 1000, '29天'],
    [30 * 24 * 60 * 60 * 1000, '1月'],
    [100 * 24 * 60 * 60 * 1000, '3月'],
    [5 * 60 * 1000 + 30 * 1000, '5分'],
  ])('formats %s ago as %s', (elapsed, expected) => {
    expect(formatChatSessionTime(now - elapsed, now)).toBe(expected);
  });

  it('treats missing, invalid and future timestamps as no label', () => {
    expect(formatChatSessionTime(0, now)).toBe('');
    expect(formatChatSessionTime(undefined, now)).toBe('');
    expect(formatChatSessionTime('not-a-time', now)).toBe('');
    expect(formatChatSessionTime(now + 10 * 60 * 1000, now)).toBe('刚刚');
  });

  it('renders the time label after the title in session rows', async () => {
    const at = Date.now() - 4 * 24 * 60 * 60 * 1000;
    await act(async () => root.render(<ChatHistoryList sessions={[{
      id: 'timed', title: '有时间戳的会话', lastUserMessageAt: at, accessible_paths: ['/work/timed'],
    }]} />));
    const row = container.querySelector('.chat-history-list__item:not(.chat-history-list__group-toggle) .chat-history-list__item-top');
    expect(row.querySelector('.chat-history-list__item-time').textContent).toBe('4天');
    expect(row.querySelector('.chat-history-list__item-time').previousElementSibling.textContent).toBe('有时间戳的会话');
  });
});

describe('drag reorder', () => {
  const ORDER_KEY = 'chat-history:manual-order';
  let mountSeq = 0;
  const grouped = (path, ids) => ids.map((id, i) => ({
    id, title: id, lastUserMessageAt: 1000 - i, accessible_paths: [path],
  }));
  const titles = () => [...container.querySelectorAll('.chat-history-list__item-title')].map((node) => node.textContent);
  const sessionRow = (title) => [...container.querySelectorAll('.chat-history-list__item:not(.chat-history-list__group-toggle)')]
    .find((node) => node.querySelector('.chat-history-list__item-title').textContent === title);
  const groupHeader = (label) => [...container.querySelectorAll('.chat-history-list__group-toggle')]
    .find((node) => node.querySelector('.chat-history-list__group-title')?.textContent === label
      || node.querySelector('.chat-history-list__rename-input'));
  const fire = (element, type) => act(async () => {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
  });
  // Fresh key per test forces a remount so manualOrder state is read after storage is cleared.
  const mount = (sessions) => {
    const mountKey = `drag-${++mountSeq}`;
    return (next) => act(async () => root.render(
      <ChatHistoryList key={mountKey} sessions={next || sessions} />
    ));
  };

  beforeEach(() => { window.localStorage.removeItem(ORDER_KEY); });

  it('reorders sessions within a group and persists the manual order', async () => {
    const render = mount([...grouped('/w/a', ['a1', 'a2', 'a3']), ...grouped('/w/b', ['b1'])]);
    await render();
    expect(titles()).toEqual(['a', 'a1', 'a2', 'a3', 'b', 'b1']);
    await fire(sessionRow('a1'), 'dragstart');
    expect(sessionRow('a1').className).toContain('is-dragging');
    await fire(sessionRow('a3'), 'dragover');
    await fire(sessionRow('a3'), 'drop');
    expect(titles()).toEqual(['a', 'a2', 'a3', 'a1', 'b', 'b1']);
    expect(JSON.parse(window.localStorage.getItem(ORDER_KEY)).sessions['/w/a']).toEqual(['a2', 'a3', 'a1']);
  });

  it('rejects drops into a different group and stores nothing', async () => {
    const render = mount([...grouped('/w/a', ['a1', 'a2']), ...grouped('/w/b', ['b1'])]);
    await render();
    await fire(sessionRow('a1'), 'dragstart');
    await fire(sessionRow('b1'), 'dragover');
    await fire(sessionRow('b1'), 'drop');
    expect(titles()).toEqual(['a', 'a1', 'a2', 'b', 'b1']);
    expect(window.localStorage.getItem(ORDER_KEY)).toBeNull();
  });

  it('moves a session to the end when dropped on its own group header', async () => {
    const render = mount([...grouped('/w/a', ['a1', 'a2', 'a3'])]);
    await render();
    await fire(sessionRow('a1'), 'dragstart');
    await fire(groupHeader('a'), 'dragover');
    await fire(groupHeader('a'), 'drop');
    expect(titles()).toEqual(['a', 'a2', 'a3', 'a1']);
  });

  it('reorders groups by dragging a folder header', async () => {
    const render = mount([...grouped('/w/a', ['a1']), ...grouped('/w/b', ['b1'])]);
    await render();
    await fire(groupHeader('a'), 'dragstart');
    await fire(groupHeader('b'), 'dragover');
    await fire(groupHeader('b'), 'drop');
    expect(titles()).toEqual(['b', 'b1', 'a', 'a1']);
    expect(JSON.parse(window.localStorage.getItem(ORDER_KEY)).groups).toEqual(['/w/b', '/w/a']);
  });

  it('restores manual order from storage and keeps new sessions on top', async () => {
    window.localStorage.setItem(ORDER_KEY, JSON.stringify({ sessions: { '/w/a': ['a2', 'a1'] } }));
    const sessions = grouped('/w/a', ['a1', 'a2']);
    const render = mount(sessions);
    await render();
    expect(titles()).toEqual(['a', 'a2', 'a1']);
    await render([{ id: 'a0', title: 'a0', lastUserMessageAt: 2000, accessible_paths: ['/w/a'] }, ...sessions]);
    expect(titles()).toEqual(['a', 'a0', 'a2', 'a1']);
  });
});

describe('workspace pinning', () => {
  const PIN_KEY = 'chat-history:pinned-workspaces';
  let mountSeq = 0;
  const grouped = (path, ids) => ids.map((id, i) => ({
    id, title: id, lastUserMessageAt: 1000 - i, accessible_paths: [path],
  }));
  const titles = () => [...container.querySelectorAll('.chat-history-list__item-title')].map((node) => node.textContent);
  const groupHeader = (label) => [...container.querySelectorAll('.chat-history-list__group-toggle')]
    .find((node) => node.querySelector('.chat-history-list__group-title')?.textContent === label);
  const moreButtonOf = (label) => groupHeader(label).querySelector('[aria-label="更多工作空间操作"]');
  const menuItem = (label) => document.querySelector(`.chat-history-list__group-menu [aria-label="${label}"]`);
  const mount = (sessions) => {
    const mountKey = `pin-${++mountSeq}`;
    return act(async () => root.render(<ChatHistoryList key={mountKey} sessions={sessions} />));
  };

  beforeEach(() => { window.localStorage.removeItem(PIN_KEY); });
  afterEach(() => { window.localStorage.removeItem(PIN_KEY); });

  it('pins a workspace to the top with a pin icon and restores it after remount', async () => {
    const sessions = [...grouped('/w/a', ['a1']), ...grouped('/w/b', ['b1'])];
    await mount(sessions);
    expect(titles()).toEqual(['a', 'a1', 'b', 'b1']);
    await click(moreButtonOf('b'));
    await click(menuItem('置顶'));
    expect(titles()).toEqual(['b', 'b1', 'a', 'a1']);
    expect(groupHeader('b').querySelector('[aria-label="已置顶工作空间"]')).not.toBeNull();
    expect(groupHeader('a').querySelector('[aria-label="已置顶工作空间"]')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(PIN_KEY))).toEqual(['/w/b']);
    await mount(sessions);
    expect(titles()).toEqual(['b', 'b1', 'a', 'a1']);
    expect(groupHeader('b').querySelector('[aria-label="已置顶工作空间"]')).not.toBeNull();
  });

  it('keeps multiple pinned workspaces in pin order and unpins back to time order', async () => {
    await mount([...grouped('/w/a', ['a1']), ...grouped('/w/b', ['b1']), ...grouped('/w/c', ['c1'])]);
    await click(moreButtonOf('c'));
    await click(menuItem('置顶'));
    await click(moreButtonOf('b'));
    await click(menuItem('置顶'));
    expect(titles()).toEqual(['c', 'c1', 'b', 'b1', 'a', 'a1']);
    expect(JSON.parse(window.localStorage.getItem(PIN_KEY))).toEqual(['/w/c', '/w/b']);
    await click(moreButtonOf('c'));
    expect(menuItem('取消置顶')).not.toBeNull();
    await click(menuItem('取消置顶'));
    expect(titles()).toEqual(['b', 'b1', 'a', 'a1', 'c', 'c1']);
    expect(JSON.parse(window.localStorage.getItem(PIN_KEY))).toEqual(['/w/b']);
  });

  it('keeps ungrouped sessions above pinned workspaces so a new chat stays outside', async () => {
    const sessions = [
      { id: 'loose', title: 'loose', lastUserMessageAt: 500 },
      ...grouped('/w/a', ['a1']),
      ...grouped('/w/b', ['b1']),
    ];
    await mount(sessions);
    expect(titles()).toEqual(['loose', 'a', 'a1', 'b', 'b1']);
    await click(moreButtonOf('b'));
    await click(menuItem('置顶'));
    expect(titles()).toEqual(['loose', 'b', 'b1', 'a', 'a1']);
    await mount([{ id: 'fresh', title: 'fresh', lastUserMessageAt: 0, createdAt: 2000 }, ...sessions]);
    expect(titles()).toEqual(['fresh', 'loose', 'b', 'b1', 'a', 'a1']);
  });

  it('keeps the pin when the workspace is renamed', async () => {
    await mount(grouped('/w/b', ['b1']));
    await click(moreButtonOf('b'));
    await click(menuItem('置顶'));
    await act(async () => {
      window.dispatchEvent(new CustomEvent('workspace-renamed', { detail: { source: '/w/b', target: '/w/renamed' } }));
    });
    expect(JSON.parse(window.localStorage.getItem(PIN_KEY))).toEqual(['/w/renamed']);
    await mount(grouped('/w/renamed', ['b1']));
    expect(groupHeader('renamed').querySelector('[aria-label="已置顶工作空间"]')).not.toBeNull();
  });
});

describe('toggle all groups', () => {
  it('collapses and expands every group from the header button', async () => {
    const sessions = [
      { id: 't1', title: '任务一', lastUserMessageAt: 3000, accessible_paths: ['/w/one'] },
      { id: 't2', title: '任务二', lastUserMessageAt: 2000, accessible_paths: ['/w/two'] },
    ];
    const button = () => container.querySelector('.chat-history-list__toggle-all');
    const visibleRows = () => [...container.querySelectorAll('.chat-history-list__item-title')]
      .map((node) => node.textContent);
    await act(async () => root.render(<ChatHistoryList sessions={sessions} />));
    expect(visibleRows()).toEqual(['one', '任务一', 'two', '任务二']);
    expect(button().getAttribute('aria-label')).toBe('折叠全部');
    await click(button());
    expect(visibleRows()).toEqual(['one', 'two']);
    expect(button().getAttribute('aria-label')).toBe('展开全部');
    await click(button());
    expect(visibleRows()).toEqual(['one', '任务一', 'two', '任务二']);
  });
});

describe('create workspace header button', () => {
  it('invokes the callback from the plus button and hides it without a handler', async () => {
    const create = vi.fn();
    const button = () => container.querySelector('.chat-history-list__create-workspace');
    await act(async () => root.render(<ChatHistoryList sessions={[]} onCreateWorkspace={create} />));
    expect(button().getAttribute('aria-label')).toBe('新建工作空间');
    await click(button());
    expect(create).toHaveBeenCalledOnce();
    await act(async () => root.render(<ChatHistoryList sessions={[]} />));
    expect(button()).toBeNull();
  });
});

describe('WeChat dedicated workspace UI', () => {
  const path = '/work/wechatclaw';
  const wechat = { id: 'wechat', title: '微信对话', lastUserMessageAt: 1, accessible_paths: [path] };
  const header = () => [...container.querySelectorAll('.chat-history-list__group-toggle')]
    .find((node) => node.querySelector('.chat-history-list__group-title-text')?.textContent === '微信助手');
  const item = (label) => document.querySelector(`.chat-history-list__group-menu [aria-label="${label}"]`);
  const fireDrag = (element, type) => act(async () => {
    element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
  });

  beforeEach(() => window.localStorage.clear());
  afterEach(() => { window.localStorage.clear(); delete window.api; });

  it.each(['/work/wechatclaw/', 'C:\\work\\WeChatClaw\\', 'wechatclaw'])('recognizes the exact workspace basename: %s', (value) => {
    expect(isWeChatWorkspace(value)).toBe(true);
    expect(isWeChatWorkspace(`${value.replace(/[\\/]+$/, '')}/child`)).toBe(false);
    expect(isWeChatWorkspace('/work/my-wechatclaw')).toBe(false);
  });

  it('keeps fresh loose chats first and WeChat above pinned folders despite stored manual order', async () => {
    window.localStorage.setItem('chat-history:pinned-workspaces', JSON.stringify(['/work/pinned', path]));
    window.localStorage.setItem('chat-history:manual-order', JSON.stringify({ groups: ['/work/pinned', '', path] }));
    const sessions = [wechat,
      { id: 'pinned', title: '置顶对话', lastUserMessageAt: 2000, accessible_paths: ['/work/pinned'] },
      { id: 'fresh', title: '新对话', createdAt: 3000 },
    ];
    await act(async () => root.render(<ChatHistoryList key="wechat-order" sessions={sessions} />));
    const titles = () => [...container.querySelectorAll('.chat-history-list__item-title')].map((node) => node.textContent);
    expect(titles()).toEqual(['新对话', '微信助手', '微信对话', 'pinned', '置顶对话']);
    expect(header().querySelector('[aria-label="微信"]')).not.toBeNull();
    expect(header().querySelector('[aria-label="已置顶工作空间"]')).toBeNull();
    await act(async () => root.render(<ChatHistoryList key="wechat-restored" sessions={sessions} />));
    expect(titles()).toEqual(['新对话', '微信助手', '微信对话', 'pinned', '置顶对话']);
  });

  it('shows the WeChat instruction hint at the workspace name even when collapsed', async () => {
    await act(async () => root.render(<ChatHistoryList key="wechat-hint" sessions={[wechat, session]} />));
    const text = '通过微信直接下发指令，结果实时回传至微信聊天窗口。';
    expect(header().querySelector('.chat-history-list__wechat-hint').textContent).toBe(text);
    expect(header().querySelector('.chat-history-list__group-title-text').title).toBe(text);
    await click(header());
    expect(header().classList.contains('is-collapsed')).toBe(true);
    expect(header().querySelector('.chat-history-list__wechat-hint').textContent).toBe(text);
    expect(container.querySelectorAll('.chat-history-list__wechat-hint')).toHaveLength(1);
  });

  it('hides rename/delete and pin toggling while retaining reveal and new chat', async () => {
    const remove = vi.fn(), create = vi.fn(), openPath = vi.fn().mockResolvedValue(undefined);
    window.api = { file: { openPath } };
    await act(async () => root.render(<ChatHistoryList key="wechat-actions" sessions={[wechat]}
      onRenameWorkspace={rename} onDeleteWorkspace={remove} onCreateSession={create} />));
    await click(header().querySelector('[aria-label="更多工作空间操作"]'));
    expect(item('重命名')).toBeNull();
    expect(item('删除')).toBeNull();
    expect(item('置顶')).toBeNull();
    expect(item('取消置顶')).toBeNull();
    expect(document.activeElement).toBe(item('在 Finder 中打开'));
    expect(input()).toBeNull(); expect(rename).not.toHaveBeenCalled(); expect(remove).not.toHaveBeenCalled();
    await click(item('在 Finder 中打开'));
    expect(openPath).toHaveBeenCalledExactlyOnceWith(path);
    await click(header().querySelector('[aria-label="在当前工作空间新建对话"]'));
    expect(create).toHaveBeenCalledExactlyOnceWith({ source: 'wechat-connect', workspacePath: path });
  });

  it.each(['连接', '取消连接'])('routes the WeChat menu action %s without collapsing or deleting chats', async label => {
    const create = vi.fn(), remove = vi.fn();
    window.electronAPI = { wechatSettings: {
      getStatus: vi.fn().mockResolvedValue({ ok: true, data: { connected: label === '取消连接' } }),
    } };
    await act(async () => root.render(<ChatHistoryList key={`wechat-menu-${label}`} sessions={[wechat, session]}
      onCreateSession={create} onDeleteWorkspace={remove} />));
    await click(header().querySelector('[aria-label="更多工作空间操作"]'));
    expect(item(label)).not.toBeNull();
    expect(item(label === '连接' ? '取消连接' : '连接')).toBeNull();
    await click(item(label));
    expect(create).toHaveBeenCalledExactlyOnceWith({
      source: label === '连接' ? 'wechat-menu-connect' : 'wechat-disconnect', workspacePath: path,
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(header().classList.contains('is-expanded')).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    const ordinary = [...container.querySelectorAll('.chat-history-list__group-toggle')].find(node => node !== header());
    await click(ordinary.querySelector('[aria-label="更多工作空间操作"]'));
    expect(item('连接')).toBeNull();
    expect(item('取消连接')).toBeNull();
    delete window.electronAPI;
  });

  it('refreshes the single connection action when the WeChat menu is reopened', async () => {
    const getStatus = vi.fn().mockResolvedValue({ ok: true, data: { connected: false } });
    window.electronAPI = { wechatSettings: { getStatus } };
    await act(async () => root.render(<ChatHistoryList key="wechat-menu-state" sessions={[wechat]}
      onCreateSession={vi.fn()} />));
    const more = () => header().querySelector('[aria-label="更多工作空间操作"]');
    await click(more());
    expect(item('连接')).not.toBeNull();
    expect(item('取消连接')).toBeNull();
    await key('Escape', {}, document.querySelector('[role="menu"]'));
    getStatus.mockResolvedValue({ ok: true, data: { connected: true } });
    await click(more());
    expect(item('连接')).toBeNull();
    expect(item('取消连接')).not.toBeNull();
    await key('Escape', {}, document.querySelector('[role="menu"]'));
    getStatus.mockResolvedValue({ ok: true, data: { connected: false } });
    await click(more());
    expect(item('连接')).not.toBeNull();
    expect(item('取消连接')).toBeNull();
    delete window.electronAPI;
  });

  it('prevents dragging the dedicated group or dropping another folder ahead of it', async () => {
    await act(async () => root.render(<ChatHistoryList key="wechat-drag" sessions={[wechat, session]} />));
    expect(header().draggable).toBe(false);
    await fireDrag(header(), 'dragstart');
    expect(header().classList.contains('is-dragging')).toBe(false);
    const other = [...container.querySelectorAll('.chat-history-list__group-toggle')].find((node) => node !== header());
    await fireDrag(other, 'dragstart'); await fireDrag(header(), 'dragover'); await fireDrag(header(), 'drop');
    expect(window.localStorage.getItem('chat-history:manual-order')).toBeNull();
    expect(container.querySelector('.chat-history-list__drop-indicator')).toBeNull();
    await fireDrag(other, 'dragend');
    await click(header());
    expect(header().classList.contains('is-collapsed')).toBe(true);
    await click(header());
    expect(header().classList.contains('is-expanded')).toBe(true);
  });

  it('retains the last deleted chat workspace below loose chats and above pins after remount', async () => {
    const create = vi.fn();
    const others = [session, { id: 'fresh', title: '新对话', createdAt: 3000 }];
    window.localStorage.setItem('chat-history:pinned-workspaces', JSON.stringify(['/work/old']));
    const render = (sessions, key = 'wechat-retained') => act(async () => root.render(
      <ChatHistoryList key={key} sessions={sessions} onCreateSession={create}
        onDeleteSession={(id) => { expect(id).toBe('wechat'); root.render(
          <ChatHistoryList key={key} sessions={others} onCreateSession={create} />
        ); }} />
    ));
    const titles = () => [...container.querySelectorAll('.chat-history-list__item-title')].map((node) => node.textContent);
    await render([wechat, ...others]);
    expect(JSON.parse(window.localStorage.getItem('chat-history:wechat-workspaces'))).toEqual([path]);
    await click(header().parentElement.querySelector('[aria-label="删除会话"]'));
    expect(titles()).toEqual(['新对话', '微信助手', 'old', '会话']);
    await render(others, 'wechat-empty-restored');
    expect(titles()).toEqual(['新对话', '微信助手', 'old', '会话']);
    await click(header().querySelector('[aria-label="在当前工作空间新建对话"]'));
    expect(create).toHaveBeenCalledExactlyOnceWith({ source: 'wechat-connect', workspacePath: path });
    await click(header().querySelector('[aria-label="更多工作空间操作"]'));
    expect(item('重命名')).toBeNull();
    expect(item('删除')).toBeNull();
    await click(item('在 Finder 中打开'));
    await render([wechat, ...others], 'wechat-empty-restored');
    expect(container.querySelectorAll('.chat-history-list__group-title-text')).toHaveLength(2);
    expect(titles()).toEqual(['新对话', '微信助手', '微信对话', 'old', '会话']);
  });

  it('keeps a completely empty dedicated group without retaining ordinary workspaces', async () => {
    await act(async () => root.render(<ChatHistoryList key="wechat-only" sessions={[wechat, session]} />));
    await act(async () => root.render(<ChatHistoryList key="wechat-only" sessions={[]} />));
    expect(header()).toBeDefined();
    expect(container.querySelectorAll('.chat-history-list__group')).toHaveLength(1);
    expect(container.querySelector('.chat-history-list__empty')).toBeNull();
    expect(header().draggable).toBe(false);
    await click(container.querySelector('[aria-label="折叠全部"]'));
    await click(container.querySelector('[aria-label="展开全部"]'));
    expect(header().classList.contains('is-expanded')).toBe(true);
    await act(async () => root.render(<ChatHistoryList key="wechat-only-remount" sessions={[]} />));
    expect(header()).toBeDefined();
    expect(container.querySelectorAll('.chat-history-list__group')).toHaveLength(1);
  });

  it('shows the reserved WeChat entry on first launch without messages or stored paths', async () => {
    const create = vi.fn();
    await act(async () => root.render(<ChatHistoryList sessions={[
      { id: 'fresh', title: '新对话', createdAt: 3000 }, session,
    ]} weChatWorkspacePath="wechatclaw" onCreateSession={create} />));
    expect(container.querySelector('.chat-history-list__item-title').textContent).toBe('新对话');
    expect(header().querySelector('[aria-label="微信"]')).not.toBeNull();
    await click(header());
    expect(create).toHaveBeenCalledExactlyOnceWith({ source: 'wechat-connect', workspacePath: 'wechatclaw' });
    expect(header().classList.contains('is-expanded')).toBe(true);
    create.mockClear();
    await click(header().querySelector('[aria-label="在当前工作空间新建对话"]'));
    expect(create).toHaveBeenCalledExactlyOnceWith({ source: 'wechat-connect', workspacePath: 'wechatclaw' });
  });

  it('only toggles the WeChat group header when it already contains chats', async () => {
    const create = vi.fn();
    await act(async () => root.render(<ChatHistoryList key="wechat-header-with-chats"
      sessions={[wechat]} onCreateSession={create} />));
    await click(header());
    expect(header().classList.contains('is-collapsed')).toBe(true);
    await click(header());
    expect(header().classList.contains('is-expanded')).toBe(true);
    expect(create).not.toHaveBeenCalled();
  });

  it('replaces the logical WeChat entry with the resolved path without duplicate groups', async () => {
    const render = (workspace, sessions = []) => act(async () => root.render(
      <ChatHistoryList sessions={sessions} weChatWorkspacePath={workspace} />
    ));
    await render('wechatclaw');
    await render(path, [wechat]);
    expect(container.querySelectorAll('[aria-label="微信"]')).toHaveLength(1);
    expect(header().parentElement.textContent).toContain('微信对话');
    await render(path);
    expect(container.querySelectorAll('[aria-label="微信"]')).toHaveLength(1);
    expect(header().querySelector('[aria-label="在当前工作空间新建对话"]')).not.toBeNull();
  });

  it.each(['invalid json', '{}', '[null,42,"/work/old","/work/wechatclaw/child"]'])('ignores invalid retained paths: %s', async (stored) => {
    window.localStorage.setItem('chat-history:wechat-workspaces', stored);
    await act(async () => root.render(<ChatHistoryList key={stored} sessions={[]} />));
    expect(header()).toBeUndefined();
    expect(container.querySelector('.chat-history-list__empty')).not.toBeNull();
  });

  it('normalizes stored paths and retains multiple previously seen dedicated groups without duplicates', async () => {
    window.localStorage.setItem('chat-history:wechat-workspaces', JSON.stringify([path, `${path}/`, 'C:\\work\\wechatclaw\\']));
    await act(async () => root.render(<ChatHistoryList key="wechat-paths" sessions={[wechat]} />));
    expect(container.querySelectorAll('.chat-history-list__group')).toHaveLength(2);
    await act(async () => root.render(<ChatHistoryList key="wechat-paths" sessions={[]} />));
    expect(container.querySelectorAll('.chat-history-list__group')).toHaveLength(2);
  });

  it('retains the empty group in memory when persistence is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage unavailable'); });
    await act(async () => root.render(<ChatHistoryList key="wechat-storage-error" sessions={[wechat]} />));
    await act(async () => root.render(<ChatHistoryList key="wechat-storage-error" sessions={[]} />));
    expect(header()).toBeDefined();
  });

  it('blocks direct HomePage workspace operations before invoking APIs or confirmation', async () => {
    const chain = realRenameChain();
    await expect(chain.handle(path, 'renamed')).rejects.toThrow('微信助手专用空间无法重命名');
    expect(chain.service.renameWorkspace).not.toHaveBeenCalled();
    const home = fs.readFileSync(`${process.cwd()}/src/page/HomePage/HomePage.jsx`, 'utf8');
    const start = home.indexOf('  const handleDeleteWorkspace = async');
    const guard = home.slice(start, home.indexOf('    const normalizedWorkspacePath', start));
    const warning = vi.fn();
    const remove = vm.runInNewContext(`${guard}\n}; handleDeleteWorkspace`, { isWeChatWorkspace, window: { toast: { warning } } });
    await remove('C:\\work\\wechatclaw\\');
    expect(warning).toHaveBeenCalledExactlyOnceWith('微信助手专用空间无法删除');
    delete window.electronAPI;
  });
});
