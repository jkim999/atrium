import { CornerDownLeft } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { Popover } from '../ui/Popover';
import type { AskRequest } from './Stage';
import './ask.css';

export const ASK_PLACEHOLDER = 'Ask or tell Claude about this';
const MAX_ASK = 4000;

export type AskPopoverProps = {
  /** The selected element, or null when nothing is selected. */
  request: AskRequest | null;
  /** View only: show the element's detail without the ask field or actions. */
  readOnly: boolean;
  /** Resolves true when the message was accepted. */
  onSubmit: (request: AskRequest, text: string) => Promise<boolean>;
  onClose: () => void;
};

type AskFormProps = { request: AskRequest; onSubmit: AskPopoverProps['onSubmit']; close: () => void };

function AskForm({ request, onSubmit, close }: AskFormProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const hintId = useId();
  const ready = text.trim().length > 0 && !sending;

  const send = async () => {
    if (!ready) return;
    setSending(true);
    const sent = await onSubmit(request, text.trim());
    setSending(false);
    if (sent) close();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  };
  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };

  return (
    <form className="ask__form" onSubmit={onFormSubmit}>
      <textarea
        className="ask__field" rows={2} maxLength={MAX_ASK} value={text}
        aria-label={ASK_PLACEHOLDER} aria-describedby={hintId} placeholder={ASK_PLACEHOLDER}
        onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown}
      />
      <div className="ask__row">
        <span id={hintId} className="ask__hint">Enter to send, Shift+Enter for a new line</span>
        <Button type="submit" size="sm" variant="primary" loading={sending} disabled={!ready && !sending} icon={<CornerDownLeft size={14} aria-hidden="true" />}>
          Send
        </Button>
      </div>
    </form>
  );
}

/**
 * The popover on a selected element: its name and detail, a field to ask or
 * tell Claude about it, and any actions the renderer offers for it. Escape
 * closes it and returns focus to the element.
 */
export function AskPopover({ request: asked, readOnly, onSubmit, onClose }: AskPopoverProps) {
  // The last element asked about stays in the panel while it closes, so it leaves with its content instead of emptying.
  const lastAsked = useRef(asked);
  if (asked) lastAsked.current = asked;
  const request = asked ?? lastAsked.current;
  return (
    <Popover
      key={request ? `${request.target.kind}:${request.target.id ?? ''}` : 'none'}
      label={request ? `About ${request.label}` : 'About this'}
      anchor={request?.anchor ?? null}
      open={asked !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className="ask"
    >
      {(close) => request && (
        <>
          <div className="ask__head">
            <strong className="ask__label">{request.label}</strong>
            {request.kindLabel && <span className="ask__kind">{request.kindLabel}</span>}
          </div>
          {request.detail && <p className="ask__detail">{request.detail}</p>}
          {readOnly
            ? <p className="ask__readonly">View only. Continue this session in Atrium to ask about it.</p>
            : <AskForm request={request} onSubmit={onSubmit} close={close} />}
          {!readOnly && request.actions && request.actions.length > 0 && (
            <div className="ask__actions">
              {request.actions.map((action) => (
                <Button
                  key={action.label} size="sm" variant="quiet"
                  onClick={() => {
                    close();
                    action.run();
                  }}
                >
                  {action.label}
                </Button>
              ))}
            </div>
          )}
        </>
      )}
    </Popover>
  );
}
