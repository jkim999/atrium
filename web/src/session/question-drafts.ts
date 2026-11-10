/**
 * The answer being composed for each open question request. A question can be
 * answered from its card in the conversation or from the Brief; both show the
 * same draft, so a choice made in one is made in the other.
 */
import { create } from 'zustand';

export type AnswerDraft = { picked: string[]; other: boolean; otherText: string };
export const EMPTY_ANSWER: AnswerDraft = { picked: [], other: false, otherText: '' };

type Drafts = { byRequest: Record<string, Record<string, AnswerDraft>> };

const useDrafts = create<Drafts>(() => ({ byRequest: {} }));
const NONE: Record<string, AnswerDraft> = {};

/** The draft answers of one request, by question text, and a setter for one of them. */
export function useAnswerDrafts(requestId: string) {
  const answers = useDrafts((state) => state.byRequest[requestId] ?? NONE);
  const setAnswer = (question: string, answer: AnswerDraft) =>
    useDrafts.setState((state) => ({
      byRequest: { ...state.byRequest, [requestId]: { ...state.byRequest[requestId], [question]: answer } },
    }));
  return { answers, setAnswer };
}

export function resetAnswerDraftsForTests(): void {
  useDrafts.setState({ byRequest: {} });
}
