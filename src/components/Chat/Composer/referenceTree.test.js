import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { scheduleReferenceRoots, collectVisibleReferenceNodes, flatReferencePathsToTree, filterTreeNodesByQuery, replaceLazyTreeChildren, loadReferenceRoots } from './referenceTree.js';

describe('reference menu group order', () => {
  const source = readFileSync(`${process.cwd()}/src/components/Chat/Composer/Composer.js`, 'utf8');

  it('renders local files before workspace and presets', () => {
    const menu = source.slice(source.indexOf('<ReferencePanelContent'), source.indexOf('</ReferencePanelContent>'));
    expect(menu).toContain('>本地文件</span>');
    expect(menu.indexOf('>本地文件</span>')).toBeLessThan(menu.indexOf('>工作空间</div>'));
    expect(menu.indexOf('>工作空间</div>')).toBeLessThan(menu.indexOf('>剪映预设</div>'));
  });

  it('collects workspace roots before skill roots', () => {
    const start = source.indexOf('  const filteredLocalReferenceFiles = React.useMemo(() => {');
    const body = source.slice(start, source.indexOf('    return localFiles;', start));
    expect(body.indexOf('const workspaceRootNodeKey')).toBeLessThan(body.indexOf('localFiles.push(...presetReferenceFiles)'));
  });

  it.each([true, false])('keeps highlighted and keyboard-selected items in the same order (local files: %s)', (hasLocal) => {
    const local = hasLocal ? [{ uid: 'local', name: 'image.png' }] : [];
    const references = [{ uid: 'workspace' }, { uid: 'skill' }];
    const activeStart = source.indexOf('  const activeSuggestionItems =');
    const activeEnd = source.indexOf(';', activeStart);
    const active = new Function('mentionState', 'filteredUploadedFiles', 'filteredLocalReferenceFiles', 'filteredSkills', 'referencePresetTab', 'referencePresetItems',
      `${source.slice(activeStart, activeEnd + 1)} return activeSuggestionItems;`);
    const liveStart = source.indexOf('        const liveSuggestionItems =');
    const liveEnd = source.indexOf(';\n\n', liveStart);
    const live = new Function('liveMentionState', 'latestUploadedFileMetaRef', 'latestReferenceSuggestionItemsRef', 'liveFilteredSkills', 'latestReferenceTabRef', 'latestReferencePresetItemsRef',
      `${source.slice(liveStart, liveEnd + 1)} return liveSuggestionItems;`);
    const expected = [...local, ...references];
    expect(active({ symbol: '#' }, local, references, [], false, [])).toEqual(expected);
    expect(live({ symbol: '#', query: '' }, { current: local }, { current: references }, [], { current: 'files' }, { current: [] })).toEqual(expected);
  });

  it('switches the suggestion list to preset items on a preset tab', () => {
    const presets = [{ uid: 'reference:font:huninn' }];
    const activeStart = source.indexOf('  const activeSuggestionItems =');
    const activeEnd = source.indexOf(';', activeStart);
    const active = new Function('mentionState', 'filteredUploadedFiles', 'filteredLocalReferenceFiles', 'filteredSkills', 'referencePresetTab', 'referencePresetItems',
      `${source.slice(activeStart, activeEnd + 1)} return activeSuggestionItems;`);
    const liveStart = source.indexOf('        const liveSuggestionItems =');
    const liveEnd = source.indexOf(';\n\n', liveStart);
    const live = new Function('liveMentionState', 'latestUploadedFileMetaRef', 'latestReferenceSuggestionItemsRef', 'liveFilteredSkills', 'latestReferenceTabRef', 'latestReferencePresetItemsRef',
      `${source.slice(liveStart, liveEnd + 1)} return liveSuggestionItems;`);
    expect(active({ symbol: '#' }, [{ uid: 'local' }], [{ uid: 'workspace' }], [], true, presets)).toEqual(presets);
    expect(live({ symbol: '#', query: '' }, { current: [{ uid: 'local' }] }, { current: [{ uid: 'workspace' }] }, [], { current: 'font' }, { current: presets })).toEqual(presets);
  });
});

describe('independent root refresh', () => {
  const deferred = () => {
    let resolve;
    let reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
  };

  it('publishes workspace before another root settles and isolates its failure', async () => {
    const workspace = deferred();
    const skill = deferred();
    const published = [];
    const failures = [];
    let completed = false;
    const run = loadReferenceRoots([
      { key: 'workspace', load: () => workspace.promise },
      { key: 'removed-skill', load: () => skill.promise },
    ], {
      isCurrent: () => true,
      publish: (key, nodes) => published.push([key, nodes]),
      fail: (key) => failures.push(key),
      complete: () => { completed = true; },
    });
    workspace.resolve(['file.txt']);
    await Promise.resolve();
    expect(published).toEqual([['workspace', ['file.txt']]]);
    expect(completed).toBe(false);
    skill.reject(new Error('ENOENT'));
    await run;
    expect(failures).toEqual(['removed-skill']);
    expect(published).toEqual([['workspace', ['file.txt']]]);
    expect(completed).toBe(true);
  });

  it('ignores late success, errors, and aggregate completion after reopening', async () => {
    const success = deferred();
    const failure = deferred();
    let current = true;
    const events = [];
    const run = loadReferenceRoots([
      { key: 'success', load: () => success.promise },
      { key: 'failure', load: () => failure.promise },
    ], {
      isCurrent: () => current,
      publish: () => events.push('publish'),
      fail: () => events.push('fail'),
      complete: () => events.push('complete'),
    });
    current = false;
    success.resolve([]);
    failure.reject(new Error('stale'));
    await run;
    expect(events).toEqual([]);
  });
});

const tree = [
  {
    name: 'chat',
    path: 'chat',
    type: 'directory',
    children: [
      { name: 'app.py', path: 'chat/app.py', type: 'file' },
      { name: 'helpers.py', path: 'chat/helpers.py', type: 'file' },
    ],
  },
  {
    name: 'other',
    path: 'other',
    type: 'directory',
    children: [
      { name: 'app.py', path: 'other/app.py', type: 'file' },
    ],
  },
];

describe('lazy reference trees', () => {
  it('loads only the requested folder and preserves unloaded siblings', () => {
    const nodes = [{ path: 'a', name: 'a', type: 'directory' }, { path: 'b', type: 'directory' }];
    const loaded = replaceLazyTreeChildren(nodes, 'a', [{ path: 'nested', type: 'directory' }]);
    expect(loaded[0].children).toEqual([{ path: 'a/nested', type: 'directory' }]);
    expect(loaded[1]).toBe(nodes[1]);
    expect(nodes[0].children).toBeUndefined();
    const nested = replaceLazyTreeChildren(loaded, 'a/nested', []);
    expect(nested[0].children[0].children).toEqual([]);
  });

  it('replaces stale children and keeps sibling paths isolated', () => {
    const loaded = replaceLazyTreeChildren(tree, 'chat', [{ path: 'new.txt', type: 'file' }]);
    expect(loaded[0].children).toEqual([{ path: 'chat/new.txt', type: 'file' }]);
    expect(loaded[1]).toEqual(tree[1]);
    expect(replaceLazyTreeChildren(loaded, 'chat', [])[0].children).toEqual([]);
    expect(tree[0].children).toHaveLength(2);
  });

  it('searches loaded data without inventing children for unloaded folders', () => {
    const nodes = [{ name: 'empty', path: 'empty', type: 'directory' }];
    expect(filterTreeNodesByQuery(nodes, 'empty')[0].type).toBe('directory');
    expect(nodes[0].children).toBeUndefined();
    expect(filterTreeNodesByQuery(nodes, 'unknown')).toEqual([]);
  });
});

describe('debounced recursive search', () => {
  it.each(['query change', 'root change', 'close'])('cancels pending and in-flight results on %s', async () => {
    vi.useFakeTimers();
    try {
      let resolve;
      const load = vi.fn(() => new Promise((done) => { resolve = done; }));
      const publish = vi.fn();
      const complete = vi.fn();
      const callbacks = { isCurrent: () => true, publish, complete, fail: vi.fn() };
      const cancelPending = scheduleReferenceRoots([{ key: 'root', load }], callbacks, 200);
      await vi.advanceTimersByTimeAsync(199);
      expect(load).not.toHaveBeenCalled();
      cancelPending();
      await vi.advanceTimersByTimeAsync(1);
      expect(load).not.toHaveBeenCalled();
      const cancelRunning = scheduleReferenceRoots([{ key: 'root', load }], callbacks, 200);
      await vi.advanceTimersByTimeAsync(200);
      expect(load).toHaveBeenCalledTimes(1);
      cancelRunning();
      resolve(['stale/app.py']);
      await vi.advanceTimersByTimeAsync(0);
      expect(publish).not.toHaveBeenCalled();
      expect(complete).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});

describe('recursive search results', () => {
  it('materializes unexpanded nested matches for filename and relative-path searches', () => {
    const nodes = flatReferencePathsToTree(['chat/app.py', 'other/app.py']);
    expect(nodes).toEqual(tree.map((node) => ({ ...node, children: node.children.filter((child) => child.name === 'app.py') })));
    expect(filterTreeNodesByQuery(nodes, 'app.py')).toHaveLength(2);
    // Query results are force-expanded in both the UI and keyboard suggestion list.
    expect(collectVisibleReferenceNodes(nodes, 'root', new Set(), true).map((node) => node.path))
      .toEqual(['chat', 'chat/app.py', 'other', 'other/app.py']);
    expect(collectVisibleReferenceNodes(nodes, 'root', new Set()).map((node) => node.path))
      .toEqual(['chat', 'other']);
    expect(filterTreeNodesByQuery(nodes, 'CHAT\\APP.PY')).toEqual([nodes[0]]);
    expect(filterTreeNodesByQuery(nodes, 'missing/app.py')).toEqual([]);
  });

  it('normalizes flat separators, deduplicates and rejects non-relative paths', () => {
    expect(flatReferencePathsToTree(['chat\\app.py', 'chat/app.py', '../bad', '/absolute'])).toEqual([{
      name: 'chat', path: 'chat', type: 'directory', children: [{ name: 'app.py', path: 'chat/app.py', type: 'file' }],
    }]);
    expect(flatReferencePathsToTree([])).toEqual([]);
  });
});

describe('filterTreeNodesByQuery', () => {
  it('keeps basename matching behavior', () => {
    const result = filterTreeNodesByQuery(tree, 'app.py');

    expect(result).toHaveLength(2);
    expect(result[0].children).toEqual([
      { name: 'app.py', path: 'chat/app.py', type: 'file' },
    ]);
    expect(result[1].children).toEqual([
      { name: 'app.py', path: 'other/app.py', type: 'file' },
    ]);
  });

  it('matches a workspace-relative path without including duplicate basenames', () => {
    const result = filterTreeNodesByQuery(tree, 'chat/app.py');

    expect(result).toEqual([
      {
        name: 'chat',
        path: 'chat',
        type: 'directory',
        children: [
          { name: 'app.py', path: 'chat/app.py', type: 'file' },
        ],
      },
    ]);
  });

  it('normalizes path separators and ignores case', () => {
    const result = filterTreeNodesByQuery(tree, 'CHAT\\APP.PY');

    expect(result[0].children).toEqual([
      { name: 'app.py', path: 'chat/app.py', type: 'file' },
    ]);
  });

  it('returns no matches for an unknown relative path', () => {
    expect(filterTreeNodesByQuery(tree, 'missing/app.py')).toEqual([]);
  });
});
