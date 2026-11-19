import { describe, expect, it } from 'vitest';
import { reviewSentence, withReview, type AttentionResult, type ReviewNeed } from '../../../server/brief/attention';

const need = (over: Partial<ReviewNeed> = {}): ReviewNeed => ({ reviewer: 'codex', blockers: 2, majors: 1, others: 0, ...over });
const base = (attention: AttentionResult['attention'], standing = 'Base sentence'): AttentionResult => ({
  attention, standing, standingSource: 'label',
});

describe('reviewSentence', () => {
  it('counts what weighs most and sums the rest', () => {
    expect(reviewSentence(need())).toBe('Codex review: 2 blockers, 1 major to triage');
    expect(reviewSentence(need({ blockers: 1, majors: 0, others: 3 }))).toBe('Codex review: 1 blocker, 3 more to triage');
    expect(reviewSentence(need({ blockers: 0, majors: 2 }))).toBe('Codex review: 2 majors to triage');
    expect(reviewSentence(need({ reviewer: 'claude', blockers: 0, majors: 0, others: 1 }))).toBe('Claude review: 1 finding to triage');
    expect(reviewSentence(need({ blockers: 0, majors: 0, others: 4 }))).toBe('Codex review: 4 findings to triage');
  });
});

describe('withReview', () => {
  it('leaves a session alone when no findings wait', () => {
    expect(withReview(base('quiet'), null)).toEqual(base('quiet'));
    expect(withReview(base('working'), undefined)).toEqual(base('working'));
  });

  it('raises a working, ready or quiet session', () => {
    for (const attention of ['working', 'ready', 'quiet'] as const) {
      expect(withReview(base(attention), need())).toEqual({
        attention: 'needs_you', standing: 'Codex review: 2 blockers, 1 major to triage', standingSource: 'review',
      });
    }
  });

  it('raises a stopped session and says it stopped', () => {
    expect(withReview(base('failed'), need()).standing).toBe('Codex review: 2 blockers, 1 major to triage · last turn failed');
  });

  it('lets a question or permission keep the sentence', () => {
    const asking: AttentionResult = { attention: 'needs_you', standing: 'Asked: per key or per IP?', standingSource: 'pending' };
    expect(withReview(asking, need())).toEqual(asking);
  });
});
