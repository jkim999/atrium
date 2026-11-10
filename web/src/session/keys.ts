import { useEffect, useRef } from 'react';
import { inDialog, shortcutBlocked } from '../ui/keys';

export type SessionKeys = {
  onHome: () => void;
  onStep: (direction: -1 | 1) => void;
  onTab: (tab: 'brief' | 'canvas') => void;
  onTogglePanel: () => void;
  onRename: () => void;
  /** Move focus to the card that is waiting on the owner, if there is one. */
  onAnswer: () => void;
};

const CHORD_MS = 1200;

/** `⌥A`: the one shortcut that also works from a text field, because that is where a card finds the owner. */
function isAnswerChord(event: KeyboardEvent): boolean {
  return event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && event.code === 'KeyA';
}

/**
 * Single-key shortcuts for the Session view: `g h` home, `[` `]` previous and
 * next turn, `b` `c` Brief and Canvas, `\` toggle the panel, `F2` rename, `a`
 * the card that needs an answer. None fire while a text field, anything
 * editable or a dialog has focus, or while a modifier is held. `⌥A` reaches
 * the card from anywhere but a dialog, text fields included.
 */
export function useSessionKeys(keys: SessionKeys): void {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    let chordAt = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      const handlers = latest.current;
      if (isAnswerChord(event) && !event.defaultPrevented && !inDialog(event.target) && !inDialog(document.activeElement)) {
        event.preventDefault();
        handlers.onAnswer();
        return;
      }
      if (shortcutBlocked(event)) return;
      const chord = Date.now() - chordAt < CHORD_MS;
      chordAt = 0;
      if (event.key === 'g') chordAt = Date.now();
      else if (event.key === 'h' && chord) handlers.onHome();
      else if (event.key === '[') handlers.onStep(-1);
      else if (event.key === ']') handlers.onStep(1);
      else if (event.key === 'b') handlers.onTab('brief');
      else if (event.key === 'c') handlers.onTab('canvas');
      else if (event.key === '\\') handlers.onTogglePanel();
      else if (event.key === 'F2') handlers.onRename();
      else if (event.key === 'a') handlers.onAnswer();
      else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
