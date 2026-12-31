import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Notice } from './Notice';

describe('Notice', () => {
  it('a one-line notice is a line of text', () => {
    const { container } = render(<Notice level="info" text="Context compacted" />);
    expect(container.querySelector('p.ses-notice')?.textContent).toBe('Context compacted');
    expect(container.querySelector('pre')).toBeNull();
  });

  it('output of several lines keeps its lines, set as the terminal printed it', () => {
    const { container } = render(<Notice level="info" text={'PEOPLE\n  Jane\n  John'} />);
    const pre = container.querySelector('pre.ses-notice__output');
    expect(pre?.textContent).toBe('PEOPLE\n  Jane\n  John');
    expect(pre?.getAttribute('tabindex')).toBe('0');
  });

  it('an error stays a sentence with its mark, however many lines it has', () => {
    const { container } = render(<Notice level="error" text={'overloaded\ntry again'} />);
    expect(container.querySelector('p.ses-notice')?.textContent).toBe('Error: overloaded\ntry again');
    expect(container.querySelector('pre')).toBeNull();
  });
});
