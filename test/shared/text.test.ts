import { describe, expect, it } from 'vitest';
import { SESSION_ID_RE, collapseWhitespace, stripControl, truncateWords } from '@shared/text';

describe('text helpers', () => {
  it('truncates at the last word boundary', () => {
    expect(truncateWords('alpha beta gamma', 11)).toBe('alpha beta…');
  });
  it('leaves short strings alone', () => {
    expect(truncateWords('short', 60)).toBe('short');
  });
  it('hard-cuts when there is no boundary', () => {
    expect(truncateWords('abcdefghijklmnop', 8)).toBe('abcdefg…');
  });
  it('backs up to a boundary when the cut lands mid-word', () => {
    expect(truncateWords('alpha beta gamma', 13)).toBe('alpha beta…');
  });
  it('collapses whitespace', () => {
    expect(collapseWhitespace(' a\n\n b\t')).toBe('a b');
  });
  it('strips control characters but keeps newline and tab', () => {
    expect(stripControl('a\u0007b\n')).toBe('ab\n');
    expect(stripControl('a\tb\u0000')).toBe('a\tb');
  });
  it('matches session ids', () => {
    expect(SESSION_ID_RE.test('0b3e1c9a-1111-4222-8333-444455556666')).toBe(true);
    expect(SESSION_ID_RE.test('../etc/passwd')).toBe(false);
  });
});
