import { Extension, getTextBetween, getTextSerializersFromSchema } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { findColorLiterals, findPresetMarkers, formatPresetMarker } from '../../../packages/shared/presetMarkers';
import { REFERENCE_RESOLVE_BATCH_SIZE } from '../../../packages/shared/referenceCatalog';
import { toReferenceItem } from './referenceCatalog';

const markerKey = ({ category, id }) => formatPresetMarker(category, id);

export const presetClipboardText = (attrs) => markerKey(attrs) || attrs.insertText;

// A legacy phrase keeps its exact spelling when saving. A newly copied reference
// always uses the portable marker, irrespective of the current display language.
export function memoryText(doc) {
  return doc.textBetween(0, doc.content.size, '\n', (node) => {
    if (node.type.name === 'presetReference') return node.attrs.sourceText || presetClipboardText(node.attrs);
    return node.type.name === 'hardBreak' ? '\n' : '';
  });
}

function presetClipboardSerializer(_slice, view) {
  const { doc, selection, schema } = view.state;
  return getTextBetween(doc, selection, {
    blockSeparator: '\n',
    textSerializers: {
      ...getTextSerializersFromSchema(schema),
      presetReference: ({ node }) => presetClipboardText(node.attrs),
    },
  });
}

export const plainParagraphs = (text) => text.replace(/\r\n?/g, '\n').split('\n').map(line => ({
  type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [],
}));

// Insert synchronously so normal selection mapping and undo still work while
// metadata is being resolved. Do not trust clipboard HTML for asset locations.
function pastePresetText(view, event, plainOnly = false) {
  const text = event.clipboardData?.getData?.('text/plain');
  if (!text || (!plainOnly && !findPresetMarkers(text).length)) return false;
  const { schema, tr } = view.state;
  const blocks = plainParagraphs(text).map(block => schema.nodeFromJSON(block));
  event.preventDefault();
  view.dispatch(tr.replaceSelection(Slice.maxOpen(Fragment.fromArray(blocks))).setMeta('paste', true).scrollIntoView());
  return true;
}

export async function resolvePresetMarkers(markers, t) {
  const refs = new Map(markers.map(({ category, id }) => [markerKey({ category, id }), { category, id }]));
  const result = new Map();
  const resolve = window.api?.reference?.resolvePresets;
  if (!resolve || !refs.size) return result;
  const unique = [...refs.values()];
  for (let offset = 0; offset < unique.length; offset += REFERENCE_RESOLVE_BATCH_SIZE) {
    try {
      const entries = await resolve(unique.slice(offset, offset + REFERENCE_RESOLVE_BATCH_SIZE));
      for (const entry of entries) {
        const key = markerKey(entry);
        if (!refs.has(key)) continue;
        const label = entry.category === 'mediaAnimation'
          ? { in: 'mediaIn', out: 'mediaOut', loop: 'mediaLoop', combo: 'mediaCombo' }[entry.tags?.[0]]
          : entry.category;
        result.set(key, toReferenceItem(entry.category, entry, t(`referencePanel.tabs.${label || entry.category}`)));
      }
    } catch {
      // A missing catalog must not make pasted text disappear or prevent saving it.
    }
  }
  return result;
}

function textMarkers(doc) {
  const matches = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    for (const marker of findPresetMarkers(node.text)) {
      matches.push({ ...marker, from: pos + marker.from, to: pos + marker.to });
    }
  });
  return matches;
}

function colorDecorations(doc) {
  const decorations = [];
  doc.descendants((node, pos) => {
    if (!node.isText || !node.text.includes('#')) return;
    for (const color of findColorLiterals(node.text)) {
      decorations.push(Decoration.inline(pos + color.from, pos + color.to, {
        class: 'chat-panel__preset-color', style: `--preset-color: ${color.raw}`,
      }));
    }
  });
  return DecorationSet.create(doc, decorations);
}

// Resolve only plain text nodes. Existing file references, selections and undo
// history remain untouched; late IPC responses never replace a newer document.
export const PresetText = Extension.create({
  name: 'presetText',
  priority: 110,
  addProseMirrorPlugins() {
    const { t } = this.options;
    return [new Plugin({
      props: {
        clipboardTextSerializer: presetClipboardSerializer,
        handlePaste: (view, event) => pastePresetText(view, event, this.options.plainOnly),
        decorations: state => colorDecorations(state.doc),
      },
      view(view) {
        let disposed = false;
        const hydrate = async () => {
          const { doc } = view.state;
          const matches = textMarkers(doc);
          if (!matches.length) return;
          const items = await resolvePresetMarkers(matches, t);
          if (disposed || view.state.doc !== doc || !items.size) return;
          const { tr, schema } = view.state;
          for (const match of matches.reverse()) {
            const item = items.get(markerKey(match));
            if (!item) continue;
            tr.replaceWith(match.from, match.to, schema.nodes.presetReference.create({ ...item, sourceText: match.raw }));
          }
          if (tr.docChanged) view.dispatch(tr.setMeta('addToHistory', false));
        };
        void hydrate();
        return {
          update: (_, previous) => {
            if (view.state.doc !== previous.doc && !view.composing) void hydrate();
          },
          destroy: () => { disposed = true; },
        };
      },
    })];
  },
});
