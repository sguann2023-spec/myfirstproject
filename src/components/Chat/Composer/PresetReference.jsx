import React from 'react';
import { Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { PresetPreview, PresetThumbnail } from './PresetPreview';

function PresetReferenceView({ node, selected }) {
  const item = node.attrs;
  return (
    <NodeViewWrapper
      as="span"
      contentEditable={false}
      className={`chat-panel__file-ref-node${selected ? ' is-selected' : ''}`}
    >
      <PresetPreview item={item} placement="top">
        <span className="chat-panel__file-ref-chip chat-panel__preset-ref-chip">
          <PresetThumbnail item={item} compact />
          <span className="chat-panel__file-ref-label">{item.name}</span>
        </span>
      </PresetPreview>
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
      fontUrl: { default: '' },
      tags: { default: [] },
      imageUrl: { default: '' },
      gifUrl: { default: '' },
      sheetUrl: { default: '' },
    };
  },

  // Keep local preview paths in the editor document only, never in clipboard HTML.
  renderHTML({ node }) {
    return ['span', node.attrs.insertText];
  },

  renderText({ node }) {
    return node.attrs.insertText;
  },

  addNodeView() {
    return ReactNodeViewRenderer(PresetReferenceView);
  },
});
