import { useEffect, useRef } from 'react';
import { isTextField } from './format';

export type SessionKeys = {
  onHome: () => void;
  onStep: (direction: -1 | 1) => void;
  onTab: (tab: 'brief' | 'canvas') => void;
  onTogglePanel: () => void;
  onRename: () => void;
};

const CHORD_MS = 1200;

/**
 * Single-key shortcuts for the Session view: `g h` home, `[` `]` previous and
 * next turn, `b` `c` Brief and Canvas, `\` toggle the panel, `F2` rename.
 * None fire while a text field has focus or a modifier is held.
 */
export function useSessionKeys(keys: SessionKeys): void {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    let chordAt = 0;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTextField(event.target)) return;
      const handlers = latest.current;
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
      else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
