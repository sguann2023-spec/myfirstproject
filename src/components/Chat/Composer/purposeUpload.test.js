import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { buildAttachmentPurposeGroups, buildPurposeAttachmentReferences, normalizeAttachmentPurpose } from './attachmentPurpose';

const sourceText = readFileSync(resolve(process.cwd(), 'src/components/Chat/Composer/Composer.js'), 'utf8');
const source = ts.createSourceFile('Composer.jsx', sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX);
const find = (predicate) => {
  let result;
  const visit = (node) => {
    if (!result && predicate(node)) result = node;
    if (!result) ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
};
const handler = find((node) => ts.isVariableDeclaration(node) && node.name.getText(source) === 'handleBeforeUpload');
const callback = handler.initializer.arguments[0].getText(source);
const createHandler = (queueFilesForUpload) => runInNewContext(`(${callback})`, {
  queueFilesForUpload,
  AntUpload: { LIST_IGNORE: 'ignore' },
});

const requestedPurposeExpression = find((node) => ts.isVariableDeclaration(node) && node.name.getText(source) === 'requestedPurpose').initializer.getText(source);
const attachmentPurposeExpression = find((node) => ts.isVariableDeclaration(node) && node.name.getText(source) === 'attachmentPurpose'
  && node.initializer?.getText(source).includes('requestedPurpose')).initializer.getText(source);
const resolveUploadPurpose = (options = {}, state = {}) => {
  const context = {
    purpose: '', followActivePurpose: false, activeAttachmentPurposeGroup: '', attachmentPurposeGroups: null,
    activeTool: '', skillExample: null, skillExampleGroups: [], normalizeAttachmentPurpose,
    ...options, ...state,
  };
  context.requestedPurpose = runInNewContext(requestedPurposeExpression, context);
  return runInNewContext(attachmentPurposeExpression, context);
};
const dropCallback = find((node) => ts.isVariableDeclaration(node) && node.name.getText(source) === 'handleInputDrop').initializer.arguments[0].getText(source);
const pasteCallback = find((node) => ts.isPropertyAssignment(node) && node.name.getText(source) === 'handlePaste').initializer.getText(source);

describe('drop and paste attachment purposes', () => {
  it.each(['drop', 'paste', 'paste-files-fallback'])('%s attaches plainly without auto-opening the dual purpose input', (entrypoint) => {
    const files = [{ uid: 'new', name: 'new.mp4' }];
    const queue = vi.fn();
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() };
    if (entrypoint === 'drop') {
      event.dataTransfer = { types: ['Files'], files };
      runInNewContext(`(${dropCallback})`, {
        hasDraggedFiles: () => true, resetDragState: vi.fn(), queueFilesForUpload: queue,
      })(event);
    } else {
      event.clipboardData = {
        items: entrypoint === 'paste' ? [{ kind: 'file', getAsFile: () => files[0] }] : [], files,
      };
      expect(runInNewContext(`(${pasteCallback})`, { queueFilesForUploadRef: { current: queue } })(null, event)).toBe(true);
    }
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(queue).toHaveBeenCalledExactlyOnceWith(files, { followActivePurpose: true });
    const purpose = resolveUploadPurpose(queue.mock.calls[0][1]);
    expect(purpose).toBe('');
    const addedFiles = [{ uid: 'existing', name: 'existing.mp4' }, { ...files[0], purpose }];
    expect(buildAttachmentPurposeGroups(addedFiles)).toBeNull();
    expect(buildPurposeAttachmentReferences(addedFiles, { buildReference: (file) => `#${file.name}` })).toEqual([
      '#existing.mp4', '#new.mp4',
    ]);
  });

  it.each(['drop', 'paste'])('%s keeps adding into the active tab once the dual purpose input exists', (entrypoint) => {
    const purpose = resolveUploadPurpose({ followActivePurpose: true }, {
      attachmentPurposeGroups: buildAttachmentPurposeGroups([{ purpose: 'material' }]),
      activeAttachmentPurposeGroup: 'attachment-purpose:material',
    });
    expect(purpose).toBe('material');
    const addedFiles = [{ uid: 'existing', name: 'existing.mp4', purpose: 'material' }, { uid: 'new', name: 'new.mp4', purpose }];
    expect(buildAttachmentPurposeGroups(addedFiles).map((group) => group.count)).toEqual([0, 2]);
    expect(buildPurposeAttachmentReferences(addedFiles, { buildReference: (file) => `#${file.name}` })).toEqual([
      '【素材】\n以下文件用于实际制作或编辑：\n- #existing.mp4\n- #new.mp4',
    ]);
  });

  it.each(['reference', 'material'])('follows the selected %s tab', (purpose) => {
    expect(resolveUploadPurpose({ followActivePurpose: true }, {
      attachmentPurposeGroups: buildAttachmentPurposeGroups([{ purpose: 'material' }]),
      activeAttachmentPurposeGroup: `attachment-purpose:${purpose}`,
    })).toBe(purpose);
  });

  it('uses the first populated tab when no tab is explicitly selected', () => {
    expect(resolveUploadPurpose({ followActivePurpose: true }, {
      attachmentPurposeGroups: buildAttachmentPurposeGroups([{ purpose: 'reference' }]),
    })).toBe('reference');
  });

  it('attaches plainly after all groups are removed even if the old reference tab is retained', () => {
    expect(resolveUploadPurpose({ followActivePurpose: true }, {
      activeAttachmentPurposeGroup: 'attachment-purpose:reference',
    })).toBe('');
  });

  it.each([{ activeTool: 'ai-video' }, { skillExample: {} }, { skillExampleGroups: [{ slotId: 'example' }] }])('keeps specialized slots unclassified: %j', (state) => {
    expect(resolveUploadPurpose({ followActivePurpose: true }, state)).toBe('');
  });

  it('preserves explicit picker purposes and ordinary slot uploads', () => {
    expect(resolveUploadPurpose({ purpose: 'reference' })).toBe('reference');
    expect(resolveUploadPurpose()).toBe('');
  });

  it('leaves text-only paste to the editor', () => {
    const queue = vi.fn();
    const event = { clipboardData: { items: [{ kind: 'string' }], files: [] }, preventDefault: vi.fn() };
    expect(runInNewContext(`(${pasteCallback})`, { queueFilesForUploadRef: { current: queue } })(null, event)).toBe(false);
    expect(queue).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe('purpose upload batch integration', () => {
  it.each(['reference', 'material'])('captures %s for a whole multi-file selection exactly once', (purpose) => {
    const queue = vi.fn();
    const beforeUpload = createHandler(queue);
    const files = [{ uid: 'a', name: 'a.png' }, { uid: 'b', name: 'b.mp4' }];
    for (const file of files) expect(beforeUpload(file, files, purpose)).toBe('ignore');
    expect(queue).toHaveBeenCalledExactlyOnceWith(files, { purpose });
  });

  it('does not leak the previous purpose into the next ordinary upload', () => {
    const queue = vi.fn();
    const beforeUpload = createHandler(queue);
    const reference = { uid: 'r' }, material = { uid: 'm' }, ordinary = { uid: 'o' };
    beforeUpload(reference, [reference], 'reference');
    beforeUpload(material, [material], 'material');
    beforeUpload(ordinary);
    expect(queue.mock.calls).toEqual([
      [[reference], { purpose: 'reference' }],
      [[material], { purpose: 'material' }],
      [[ordinary], { purpose: '' }],
    ]);
  });

  it('binds separate file pickers without storing purpose in a shared pending slot', () => {
    expect(sourceText).toContain("['reference', referenceUploadTriggerRef]");
    expect(sourceText).toContain("['material', materialUploadTriggerRef]");
    expect(sourceText).toContain('handleBeforeUpload(file, batch, purpose)');
    expect(sourceText).toContain("const isDefaultAttachmentMode = !activeTool && !skillExample && skillExampleGroups.length === 0");
    expect(sourceText).toContain('const showAttachmentUploadCards = uploadCardsEligible && isDefaultAttachmentMode && !attachmentPurposeGroups');
    expect(sourceText).toContain('fileGroups={attachmentPurposeGroups || skillExampleFileGroups}');
    expect(sourceText).toContain('enabled: isDefaultAttachmentMode && attachmentPromptSessionReady');
    expect(sourceText).toContain("const pendingSlotId = attachmentPurpose ? '' : String(pendingTemplateSlotAutoReferenceRef.current || '').trim()");
    expect(sourceText).not.toMatch(/pendingTemplateSlotAutoReferenceRef\.current\s*=\s*purpose/);
  });

  const uploadCardsCondition = find((node) => ts.isVariableDeclaration(node) && node.name.getText(source) === 'showAttachmentUploadCards').initializer.getText(source);
  const showUploadCards = (overrides = {}) => runInNewContext(uploadCardsCondition, {
    uploadCardsEligible: true,
    isDefaultAttachmentMode: true,
    attachmentPurposeGroups: null,
    uploadFileList: [],
    uploadedFileMeta: [],
    templatePickerOpen: false,
    partSplitDialogOpen: false,
    ...overrides,
  });

  it.each(['image/png', 'video/mp4', 'audio/mpeg', 'application/pdf', 'text/plain'])('hides upload cards for an ordinary %s attachment without a purpose', (fileType) => {
    expect(showUploadCards({ uploadedFileMeta: [{ uid: 'ordinary', fileType }] })).toBe(false);
  });

  it('hides upload cards as soon as a local upload item exists', () => {
    expect(showUploadCards({ uploadFileList: [{ uid: 'pending', status: 'uploading' }] })).toBe(false);
  });

  it('restores upload cards after removing all attachments only while still eligible', () => {
    const attachments = { uploadedFileMeta: [{ uid: 'ordinary', fileType: 'image/png' }] };
    expect(showUploadCards()).toBe(true);
    expect(showUploadCards(attachments)).toBe(false);
    expect(showUploadCards()).toBe(true);
    expect(showUploadCards({ uploadCardsEligible: false })).toBe(false);
  });

  it('keeps purpose in reference nodes, multimodal previews and deferred uploads', () => {
    expect(sourceText).toContain('purpose: normalizeAttachmentPurpose(overrides.purpose ?? file.purpose)');
    expect(sourceText).toContain("purpose: { default: '' }");
    expect(sourceText).toContain('purpose: normalizeAttachmentPurpose(item?.purpose)');
    const homepage = readFileSync(resolve(process.cwd(), 'src/page/HomePage/HomePage.jsx'), 'utf8');
    expect(homepage).toContain('purpose: normalizeAttachmentPurpose(item?.purpose)');
    expect(homepage).toContain('purpose: normalizeAttachmentPurpose(item.purpose || persisted.purpose)');
  });
});
