import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

const home = fs.readFileSync(`${process.cwd()}/src/page/HomePage/HomePage.jsx`, 'utf8');
const source = home.slice(
  home.indexOf('  const handleDeleteWorkspace = async'),
  home.indexOf('  const handleRenameActiveChatTitle')
);

const findInput = (node) => {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'input') return node;
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) {
    const found = findInput(child);
    if (found) return found;
  }
  return null;
};

function buildChain(confirmImpl) {
  const state = {
    sessions: [
      { id: 's1', configuration: { selected_workspace_path: '/w/old' } },
      { id: 's2', configuration: { selected_workspace_path: '/w/other' } },
    ],
  };
  const deleteExternalDir = vi.fn().mockResolvedValue(undefined);
  const deleted = [];
  const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() };
  const modal = confirmImpl ? { confirm: vi.fn(confirmImpl) } : undefined;
  const writeWorkspaceStore = vi.fn();
  const context = {
    React,
    window: { modal, api: { file: { deleteExternalDir } }, toast, confirm: vi.fn(() => true) },
    normalizeLocalPath: (value) => value || '',
    getSessionWorkspacePath: (session) => session?.configuration?.selected_workspace_path || '',
    activeChatSession: null,
    chatSessionsRef: { get current() { return state.sessions; } },
    deleteChatSessionsByIds: (ids) => { deleted.push(...ids); },
    readWorkspaceStore: () => ({ library: ['/w/old'], recent: [], accessTimes: {} }),
    writeWorkspaceStore,
    removeWorkspacePathFromStore: (store) => store,
  };
  const handle = vm.runInNewContext(
    ts.transpileModule(`${source}; handleDeleteWorkspace`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
    }).outputText,
    context
  );
  return { handle, deleteExternalDir, deleted, modal, toast, writeWorkspaceStore };
}

describe('delete workspace folder opt-in', () => {
  it('keeps the local folder and removes sessions when the checkbox stays unchecked', async () => {
    const chain = buildChain((options) => { options.onOk(); });
    await chain.handle('/w/old');
    expect(chain.modal.confirm).toHaveBeenCalledTimes(1);
    expect(findInput(chain.modal.confirm.mock.calls[0][0].content)).not.toBeNull();
    expect(chain.deleteExternalDir).not.toHaveBeenCalled();
    expect(chain.deleted).toEqual(['s1']);
    expect(chain.writeWorkspaceStore).toHaveBeenCalledTimes(1);
    expect(chain.toast.success).toHaveBeenCalled();
  });

  it('deletes the local folder only when the checkbox is checked', async () => {
    const chain = buildChain((options) => {
      const input = findInput(options.content);
      input.props.onChange({ target: { checked: true } });
      options.onOk();
    });
    await chain.handle('/w/old');
    expect(chain.deleteExternalDir).toHaveBeenCalledExactlyOnceWith('/w/old');
    expect(chain.deleted).toEqual(['s1']);
  });

  it('does nothing when the confirmation is cancelled', async () => {
    const chain = buildChain((options) => { options.onCancel(); });
    await chain.handle('/w/old');
    expect(chain.deleteExternalDir).not.toHaveBeenCalled();
    expect(chain.deleted).toEqual([]);
    expect(chain.writeWorkspaceStore).not.toHaveBeenCalled();
  });

  it('keeps the folder in the window.confirm fallback path', async () => {
    const chain = buildChain(null);
    await chain.handle('/w/old');
    expect(chain.deleteExternalDir).not.toHaveBeenCalled();
    expect(chain.deleted).toEqual(['s1']);
  });
});