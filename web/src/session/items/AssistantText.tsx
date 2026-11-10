import { Markdown } from '../../ui/Markdown';

export type AssistantTextProps = { text: string; streaming?: boolean };

/** Claude's prose. Untrusted: it only ever goes through `Markdown`, which renders no raw HTML. */
export function AssistantText({ text, streaming = false }: AssistantTextProps) {
  return (
    <div className="ses-reply" data-streaming={streaming || undefined}>
      <Markdown text={text} />
      {streaming && <span className="ses-reply__caret" role="status" aria-label="Claude is writing" />}
    </div>
  );
}
