import { describe, expect, it } from 'vitest';
import { TIER, matchText } from './palette-match';

describe('matchText', () => {
  it('ranks a prefix above a word start above a subsequence', () => {
    expect(matchText('rate', 'Rate limits for the public API')?.tier).toBe(TIER.prefix);
    expect(matchText('limits', 'Rate limits for the public API')?.tier).toBe(TIER.word);
    expect(matchText('rtlm', 'Rate limits for the public API')?.tier).toBe(TIER.subsequence);
  });

  it('matches several query words at word starts, in order', () => {
    expect(matchText('pub api', 'Rate limits for the public API')?.tier).toBe(TIER.word);
    expect(matchText('api pub', 'Rate limits for the public API')?.tier).not.toBe(TIER.word);
  });

  it('treats punctuation as a word boundary', () => {
    expect(matchText('api', 'harbor-api')?.tier).toBe(TIER.word);
  });

  it('is case-insensitive and ignores spaces in a subsequence query', () => {
    expect(matchText('DOCS NAV', 'Rework the docs navigation')?.tier).toBe(TIER.word);
    expect(matchText('rwk dcs', 'Rework the docs navigation')?.tier).toBe(TIER.subsequence);
  });

  it('scores an unbroken run above scattered letters', () => {
    const run = matchText('edger', 'Nightly ledger import');
    const scattered = matchText('nlgi', 'Nightly ledger import');
    expect(run?.tier).toBe(TIER.subsequence);
    expect(scattered?.tier).toBe(TIER.subsequence);
    expect(run?.score ?? 0).toBeGreaterThan(scattered?.score ?? 1);
  });

  it('rejects letters that are out of order, missing, or spread across the whole text', () => {
    expect(matchText('tar', 'Rate')).toBeNull();
    expect(matchText('xyz', 'Rate limits')).toBeNull();
    expect(matchText('ay', 'a b c d e f g h i j k l m n o p q r s t u v w x y')).toBeNull();
  });

  it('matches nothing for an empty query', () => {
    expect(matchText('  ', 'Rate limits')).toBeNull();
  });
});
