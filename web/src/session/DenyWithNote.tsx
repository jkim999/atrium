import { Pencil } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';

export type DenyWithNoteProps = {
  /** The button's words: "Deny", "Keep planning". */
  label: string;
  /** The pencil's name: what opening the field is for. */
  addLabel: string;
  fieldLabel: string;
  loading: boolean;
  disabled: boolean;
  onDeny: (note?: string) => void;
};

/** Says no in one press. A word of why is a pencil away, not a field on every card. */
export function DenyWithNote({ label, addLabel, fieldLabel, loading, disabled, onDeny }: DenyWithNoteProps) {
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState('');
  const field = useRef<HTMLInputElement>(null);
  // The card has just grown by a row; at the foot of the conversation that row would be out of view.
  useLayoutEffect(() => {
    if (noting) field.current?.closest('.ses-card')?.scrollIntoView?.({ block: 'nearest' });
  }, [noting]);
  const deny = () => onDeny((noting && note.trim()) || undefined);
  return (
    <>
      <Button variant="quiet" size="sm" loading={loading} disabled={disabled} onClick={deny}>{label}</Button>
      <IconButton label={addLabel} size="sm" pressed={noting} disabled={disabled} onClick={() => setNoting(!noting)}>
        <Pencil size={12} aria-hidden="true" />
      </IconButton>
      {noting && (
        <input
          ref={field}
          className="ses-field ses-card__note"
          type="text"
          autoFocus
          aria-label={fieldLabel}
          placeholder={fieldLabel}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && note.trim() !== '' && !loading) deny();
          }}
        />
      )}
    </>
  );
}
