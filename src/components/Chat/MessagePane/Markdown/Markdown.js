import React from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { ChatTaskContext } from '../../ChatShell/ChatTaskContext';
import CodeBlock from './CodeBlock';
import { hasMarkdownArtifactScheme, parseMarkdownArtifactLink } from '../../../../shared/markdownArtifactLinks';
import { markdownUrlTransform, openMarkdownFileLink } from '../../../../shared/markdownFileLinks';
import './Markdown.css';

const normalizeLatexBrackets = (text) => {
  const source = String(text || '');
  // Support \\( inline \\) and \\[ block \\] forms that many models output.
  return source
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, expr) => `\n$$\n${String(expr || '').trim()}\n$$\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, expr) => `$${String(expr || '').trim()}$`);
};

const Markdown = ({ content, components }) => {
  const { openWebUrl, openFilePath, openArtifactById } = React.useContext(ChatTaskContext);
  const normalizedContent = React.useMemo(() => normalizeLatexBrackets(content), [content]);
  const overrideLink = components?.a;
  const Link = React.useCallback(({ href, children, node, ...props }) => {
    if (hasMarkdownArtifactScheme(href)) {
      const id = parseMarkdownArtifactLink(href);
      if (!id) return <span>{children}</span>;
      const available = typeof openArtifactById === 'function';
      const activate = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (available) openArtifactById(id);
      };
      return (
        <a
          role="link"
          title={available ? props.title : '当前页面不支持产物预览'}
          aria-disabled={!available}
          tabIndex={available ? 0 : undefined}
          onClick={activate}
          onKeyDown={(event) => { if (event.key === 'Enter') activate(event); }}>
          {children}
        </a>
      );
    }
    if (overrideLink) return React.createElement(overrideLink, { ...props, href, node }, children);
    const normalizedHref = String(href || '').trim();
    const isHashUrl = normalizedHref.startsWith('#');
    const isWebUrl = (() => {
      try {
        const protocol = new URL(normalizedHref).protocol;
        return protocol === 'http:' || protocol === 'https:';
      } catch (_error) {
        return false;
      }
    })();

    return (
      <a
        {...props}
        href={normalizedHref || undefined}
        target={isWebUrl ? undefined : '_blank'}
        rel="noreferrer"
        onClick={(event) => {
          if (isHashUrl) {
            event.stopPropagation();
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          if (isWebUrl && typeof openWebUrl === 'function') {
            openWebUrl(normalizedHref, props.title || '');
            return;
          }
          if (openMarkdownFileLink(normalizedHref, openFilePath)) return;
          if (normalizedHref) {
            window.open(normalizedHref, '_blank', 'noopener,noreferrer');
          }
        }}>
        {children}
      </a>
    );
  }, [openWebUrl, openFilePath, openArtifactById, overrideLink]);
  const mergedComponents = React.useMemo(() => ({
    code: (props) => <CodeBlock {...props} />,
    pre: ({ children }) => <>{children}</>,
    ...components,
    a: Link
  }), [Link, components]);

  return (
    <div className="chat-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={mergedComponents}
        urlTransform={markdownUrlTransform}
      >
        {normalizedContent}
      </ReactMarkdown>
    </div>
  );
};

export default Markdown;
