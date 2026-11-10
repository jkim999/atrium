/**
 * When a key press belongs to what has focus rather than to the app. Every
 * document-level shortcut asks here first, so none of them can fire into a
 * field the owner is typing in or over a dialog that is open.
 */

const FIELD_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'];
const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]';

/** True when keystrokes belong to a field: an input, textarea, select or anything editable. */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (FIELD_TAGS.includes(target.tagName) || target.isContentEditable) return true;
  // jsdom does not compute `isContentEditable`; the attribute says the same thing.
  const editable = target.closest('[contenteditable]')?.getAttribute('contenteditable');
  return editable !== null && editable !== undefined && editable !== 'false';
}

/** True inside a dialog or popover: its keys are its own. */
export function inDialog(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(DIALOG) !== null;
}

/** True when what has focus keeps its keystrokes: a text field, something editable, or a dialog. */
export function focusKeepsKeys(target: EventTarget | null = null): boolean {
  const active = typeof document === 'undefined' ? null : document.activeElement;
  return isTextField(target) || inDialog(target) || isTextField(active) || inDialog(active);
}

/**
 * True when a single-key shortcut must not fire for this event: something
 * already handled it, a modifier is held, or focus keeps its keys.
 */
export function shortcutBlocked(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return true;
  return focusKeepsKeys(event.target);
}
