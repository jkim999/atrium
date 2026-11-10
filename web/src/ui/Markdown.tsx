import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { cx } from './cx';
import './markdown.css';

export type MarkdownProps = {
  /** Untrusted markdown (transcript or visual text). */
  text: string;
  className?: string;
};

const EXTERNAL = { target: '_blank', rel: 'noreferrer noopener' } as const;

/*
 * Transcript content is untrusted (spec §9):
 *  - no rehype-raw, so raw HTML arrives as visible text, never as elements;
 *  - link targets pass react-markdown's default URL filter (http, https, mailto, …);
 *  - images are never fetched: each becomes a link showing its alt text.
 */
const components: Components = {
  a({ node: _node, href, children, ...rest }) {
    if (!href) return <span>{children}</span>;
    return <a {...rest} href={href} {...EXTERNAL}>{children}</a>;
  },
  img({ src, alt }) {
    const text = alt?.trim() || 'image';
    if (typeof src !== 'string' || src === '') return <span>{text}</span>;
    return <a href={src} {...EXTERNAL}>{text}</a>;
  },
  table({ node: _node, ...rest }) {
    return (
      <div className="md__table">
        <table {...rest} />
      </div>
    );
  },
};

const remarkPlugins = [remarkGfm];
const rehypePlugins = [[rehypeHighlight, { detect: false }] as [typeof rehypeHighlight, { detect: boolean }]];

/** Sanitised GitHub-flavoured markdown with highlighted code fences. */
export const Markdown = memo(function Markdown({ text, className }: MarkdownProps) {
  return (
    <div className={cx('md', className)}>
      <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
