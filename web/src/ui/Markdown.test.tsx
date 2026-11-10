import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from './Markdown';

describe('Markdown', () => {
  it('renders script markup as text and creates no script element', () => {
    const { container } = render(<Markdown text={'before <script>alert(1)</script> after'} />);
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('renders other raw HTML inert', () => {
    const { container } = render(
      <Markdown text={'<img src=x onerror="alert(1)">\n\n<iframe src="https://example.com"></iframe>\n\n<a href="javascript:alert(1)">x</a>'} />,
    );
    expect(container.querySelector('img, iframe, a')).toBeNull();
  });

  it('opens links in a new tab without leaking the opener', () => {
    render(<Markdown text="[docs](https://example.com/docs)" />);
    const link = screen.getByRole('link', { name: 'docs' });
    expect(link).toHaveAttribute('href', 'https://example.com/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer noopener');
  });

  it('drops javascript: link targets', () => {
    const { container } = render(<Markdown text="[click](javascript:alert(1))" />);
    const href = container.querySelector('a')?.getAttribute('href') ?? '';
    expect(href).not.toContain('javascript');
  });

  it('replaces images with a link carrying the alt text', () => {
    const { container } = render(<Markdown text="![a chart](https://example.com/c.png)" />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link', { name: 'a chart' })).toHaveAttribute('href', 'https://example.com/c.png');
  });

  it('renders GFM tables and highlights fenced code', () => {
    const text = '| a | b |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst x: number = 1;\n```';
    const { container } = render(<Markdown text={text} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(container.querySelector('pre code.hljs .hljs-keyword')?.textContent).toBe('const');
  });
});
