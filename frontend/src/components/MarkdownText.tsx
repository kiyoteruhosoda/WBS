import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { parseMarkdown } from '../markdown/parseMarkdown';
import type { Block, Inline } from '../markdown/parseMarkdown';
import { safeUrl } from '../markdown/safeUrl';

/** Show Markdown as React elements. Text is escaped by React; no HTML string is ever inserted. */
export default function MarkdownText({ children }: { children: string }) {
  return <>{parseMarkdown(children).map((block, index) => renderBlock(block, index))}</>;
}

function renderBlock(block: Block, key: number, tight = false): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Heading = `h${block.level}` as const;
      return <Heading key={key}>{renderInlines(block.children)}</Heading>;
    }
    case 'paragraph':
      return tight ? <Fragment key={key}>{renderInlines(block.children)}</Fragment> : <p key={key}>{renderInlines(block.children)}</p>;
    case 'code':
      return <pre key={key}><code>{block.text}</code></pre>;
    case 'quote':
      return <blockquote key={key}>{block.children.map((child, index) => renderBlock(child, index))}</blockquote>;
    case 'rule':
      return <hr key={key} />;
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={index}>{item.map((child, position) => renderBlock(child, position, !block.loose))}</li>
      ));
      return block.ordered ? <ol key={key} start={block.start}>{items}</ol> : <ul key={key}>{items}</ul>;
    }
  }
}

const renderInlines = (nodes: Inline[]) => nodes.map((node, index) => renderInline(node, index));

function renderInline(node: Inline, key: number): ReactNode {
  switch (node.kind) {
    case 'text':
      return node.text;
    case 'code':
      return <code key={key}>{node.text}</code>;
    case 'break':
      return <br key={key} />;
    case 'strong':
      return <strong key={key}>{renderInlines(node.children)}</strong>;
    case 'emphasis':
      return <em key={key}>{renderInlines(node.children)}</em>;
    case 'link': {
      const href = safeUrl(node.href);
      return href === undefined
        ? <span key={key}>{renderInlines(node.children)}</span>
        : <a key={key} href={href} title={node.title}>{renderInlines(node.children)}</a>;
    }
    case 'image': {
      const src = safeUrl(node.src);
      return src === undefined ? node.alt : <img key={key} src={src} alt={node.alt} title={node.title} />;
    }
  }
}
