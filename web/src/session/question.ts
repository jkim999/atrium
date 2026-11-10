/**
 * Reading an `AskUserQuestion` call out of the timeline: what was asked, the
 * options offered, and (from the tool's result text) what was answered. The
 * input and the result are external data; every reader tolerates odd shapes.
 */
import type { TimelineItem } from '@shared/schema';

export const ASK_TOOL = 'AskUserQuestion';

export type AskedOption = { label: string; description?: string };
export type Asked = { question: string; header?: string; multiSelect: boolean; options: AskedOption[] };
type ToolCall = Extract<TimelineItem, { type: 'tool' }>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);

function optionOf(value: unknown): AskedOption[] {
  if (!isRecord(value)) return [];
  const label = text(value.label);
  if (label === undefined) return [];
  const description = text(value.description);
  return [{ label, ...(description !== undefined && { description }) }];
}

/** The questions of an `AskUserQuestion` input; empty when it has none that can be read. */
export function questionsOf(input: unknown): Asked[] {
  const list = isRecord(input) && Array.isArray(input.questions) ? input.questions : [];
  return list.flatMap((value: unknown): Asked[] => {
    if (!isRecord(value)) return [];
    const question = text(value.question);
    if (question === undefined) return [];
    const header = text(value.header);
    const options = Array.isArray(value.options) ? value.options.flatMap(optionOf) : [];
    return [{ question, ...(header !== undefined && { header }), multiSelect: value.multiSelect === true, options }];
  });
}

export function isQuestionTool(item: TimelineItem): item is ToolCall {
  return item.type === 'tool' && item.name === ASK_TOOL;
}

/**
 * The answers in a result of the form `"question"="answer", "question"="answer". …`.
 * Each answer runs from its question's marker to the next marker (or the end)
 * and stops at its last closing quote, so an answer may itself contain quotes.
 */
export function answersIn(result: string | undefined, questions: readonly Asked[]): Record<string, string> {
  if (result === undefined) return {};
  const marks = questions
    .map(({ question }) => ({ question, at: result.indexOf(`"${question}"="`), skip: question.length + 4 }))
    .filter((mark) => mark.at >= 0)
    .sort((a, b) => a.at - b.at);
  return Object.fromEntries(marks.flatMap((mark, i) => {
    const span = result.slice(mark.at + mark.skip, marks[i + 1]?.at ?? result.length);
    const close = span.lastIndexOf('"');
    return close < 0 ? [] : [[mark.question, span.slice(0, close)] as const];
  }));
}

/** The question the conversation is left waiting on: the last `AskUserQuestion` call, if it has no result. */
export function waitingQuestion(items: readonly TimelineItem[]): ToolCall | null {
  const last = items.findLast(isQuestionTool);
  return last !== undefined && last.result === undefined && last.status === 'running' ? last : null;
}

/** The first question of every answered `AskUserQuestion` call held, to tell which requests the turn already records. */
export function answeredQuestions(items: readonly TimelineItem[]): ReadonlySet<string> {
  return new Set(items.flatMap((item) => {
    if (!isQuestionTool(item) || item.result === undefined) return [];
    const first = questionsOf(item.input)[0]?.question;
    return first === undefined ? [] : [first];
  }));
}
