import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { withCode } from './with-code';

describe('withCode', () => {
  it('sets backticked spans as code and leaves the rest as text', () => {
    const { container } = render(<p>{withCode('Wants to run `npm test` now')}</p>);
    expect(container.querySelector('code')).toHaveTextContent('npm test');
    expect(container).toHaveTextContent('Wants to run npm test now');
    expect(container.textContent).not.toContain('`');
  });

  it('leaves a sentence without backticks alone', () => {
    const { container } = render(<p>{withCode('Util updated.')}</p>);
    expect(container.querySelector('code')).toBeNull();
    expect(container).toHaveTextContent('Util updated.');
  });
});
