import React from 'react';
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { PresetPreview, PresetThumbnail } from './PresetPreview';
import { presetClipboardText } from './presetText';

export function PresetChip({ item }) {
  return (
    <PresetPreview item={item} placement="top">
      <span className="chat-panel__file-ref-chip chat-panel__preset-ref-chip">
        <PresetThumbnail item={item} compact />
        <span className="chat-panel__file-ref-label">{item.name}</span>
      </span>
    </PresetPreview>
  );
}

function PresetReferenceView({ node, selected }) {
  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className={`chat-panel__file-ref-node${selected ? ' is-selected' : ''}`}
    >
      <PresetChip item={node.attrs} />
    </NodeViewWrapper>
  );
}

export const PresetReference = Node.create({
  name: 'presetReference',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      category: { default: '' },
      id: { default: '' },
      name: { default: '' },
      insertText: { default: '' },
      sourceText: { default: '' },
      fontUrl: { default: '' },
      tags: { default: [] },
      imageUrl: { default: '' },
      gifUrl: { default: '' },
      sheetUrl: { default: '' },
    };
  },

  // Keep local preview paths in the editor document only, never in clipboard HTML.
  renderHTML({ node }) {
    return ['span', presetClipboardText(node.attrs)];
  },

  renderText({ node }) {
    return node.attrs.insertText;
  },

  addNodeView() {
    return ReactNodeViewRenderer(PresetReferenceView);
  },
});
