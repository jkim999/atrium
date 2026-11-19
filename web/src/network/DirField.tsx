/**
 * Directory combobox: a text field that accepts any path and suggests recent
 * directories, from the moment it has focus. Standard ARIA combobox with a listbox; the field keeps focus.
 */
import { type KeyboardEvent, type Ref, useId, useState } from 'react';

const MAX_SUGGESTIONS = 8;

export type DirFieldProps = {
  value: string;
  onChange: (value: string) => void;
  recent: readonly string[];
  /** Id of the element holding this field's error, when there is one. */
  errorId?: string;
  hintId?: string;
  inputRef?: Ref<HTMLInputElement>;
};

function suggestionsFor(recent: readonly string[], value: string): string[] {
  const needle = value.trim().toLowerCase();
  const matches = needle === '' ? recent : recent.filter((dir) => dir.toLowerCase().includes(needle) && dir !== value);
  return matches.slice(0, MAX_SUGGESTIONS);
}

export function DirField({ value, onChange, recent, errorId, hintId, inputRef }: DirFieldProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const suggestions = suggestionsFor(recent, value);
  const showing = open && suggestions.length > 0;

  const close = () => {
    setOpen(false);
    setHighlighted(-1);
  };
  const pick = (dir: string) => {
    onChange(dir);
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (suggestions.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setOpen(true);
      setHighlighted((at) => (showing ? (at + step + suggestions.length) % suggestions.length : step === 1 ? 0 : suggestions.length - 1));
      return;
    }
    const chosen = showing ? suggestions[highlighted] : undefined;
    if (event.key === 'Enter' && chosen !== undefined) {
      event.preventDefault(); // choose the suggestion; do not submit the form
      pick(chosen);
    } else if (event.key === 'Escape' && showing && (highlighted >= 0 || value.trim() !== '')) {
      // The first Escape closes a list the owner is using, not the panel. A list that only
      // opened with the field (nothing typed, nothing highlighted) does not cost a second Escape.
      event.stopPropagation();
      close();
    }
  };

  return (
    <div className="dir-field">
      <input
        ref={inputRef}
        className="net-field mono"
        type="text"
        role="combobox"
        aria-label="Directory"
        aria-autocomplete="list"
        aria-expanded={showing}
        aria-controls={listId}
        aria-activedescendant={showing && highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={[errorId, hintId].filter(Boolean).join(' ') || undefined}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder="/path/to/project"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setHighlighted(-1);
        }}
        onClick={() => setOpen(true)}
        // Shown as soon as the field has focus: the recent directories are the likely answer.
        onFocus={() => setOpen(true)}
        onBlur={close}
        onKeyDown={onKeyDown}
      />
      {showing && (
        <ul id={listId} className="dir-field__list" role="listbox" aria-label="Recent directories">
          {suggestions.map((dir, i) => (
            <li
              key={dir}
              id={`${listId}-${i}`}
              className="dir-field__option mono"
              role="option"
              aria-selected={i === highlighted}
              // Keep focus in the field: choose on press, before blur closes the list.
              onPointerDown={(event) => {
                event.preventDefault();
                pick(dir);
              }}
              onPointerMove={() => setHighlighted(i)}
            >
              {dir}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
