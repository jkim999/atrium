import {
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject,
  useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { cx } from './cx';
import { DUR, usePresence } from './motion';
import { type AnchorRect, type Placement, placePopover } from './popover-position';
import './ui.css';

export type PopoverTriggerProps = {
  ref: (element: HTMLElement | null) => void;
  onClick: () => void;
  'aria-haspopup': 'dialog';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
};

export type PopoverProps = {
  /** Accessible name of the panel. */
  label: string;
  /** Renders the control that opens the popover; spread the props onto a button. */
  trigger?: (props: PopoverTriggerProps) => ReactNode;
  /** Anchor without a trigger: an element or a viewport rectangle (e.g. a canvas node). */
  anchor?: Element | AnchorRect | null;
  /** Controlled open state. Omit to let the popover manage itself. */
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Preferred side; flips when there is no room. Default bottom-start. */
  placement?: Placement;
  className?: string;
  /** Panel content, or a function given `close` (which also returns focus). */
  children: ReactNode | ((close: () => void) => ReactNode);
};

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function rectOf(anchor: Element | AnchorRect): AnchorRect {
  if (!(anchor instanceof Element)) return anchor;
  const { left, top, width, height } = anchor.getBoundingClientRect();
  return { left, top, width, height };
}

function useOpenState(props: Pick<PopoverProps, 'open' | 'defaultOpen' | 'onOpenChange'>) {
  const [inner, setInner] = useState(props.defaultOpen ?? false);
  const open = props.open ?? inner;
  const { onOpenChange } = props;
  const setOpen = useCallback((next: boolean) => {
    setInner(next);
    onOpenChange?.(next);
  }, [onOpenChange]);
  return [open, setOpen] as const;
}

type Position = { left: number; top: number; placement: Placement };

/** Keeps the panel beside its anchor while open, through scroll and resize. */
const samePosition = (a: Position, b: Position) => a.left === b.left && a.top === b.top && a.placement === b.placement;

function usePosition(
  open: boolean,
  present: boolean,
  getAnchor: () => Element | AnchorRect | null,
  panel: RefObject<HTMLDivElement | null>,
  placement: Placement,
) {
  const [position, setPosition] = useState<Position | null>(null);
  const current = getAnchor();
  const anchorKey = current && !(current instanceof Element)
    ? `${current.left},${current.top},${current.width},${current.height}`
    : '';
  useLayoutEffect(() => {
    if (!open) {
      // While the panel is leaving it stays where it was; the position is dropped once it has gone.
      if (!present) setPosition(null);
      return;
    }
    const update = () => {
      const anchor = getAnchor();
      const el = panel.current;
      if (!anchor || !el) return;
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const next = placePopover(rectOf(anchor), size, viewport, placement);
      setPosition((prev) => (prev && samePosition(prev, next) ? prev : next));
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
    // getAnchor reads refs; `anchorKey` reruns this when a rectangle anchor moves.
  }, [open, present, placement, anchorKey]);
  return position;
}

type Dismiss = { open: boolean; close: () => void; dismiss: () => void };
type Refs = { panel: RefObject<HTMLDivElement | null>; trigger: RefObject<HTMLElement | null> };

/** While open: move focus in, close on Escape (returning focus) and on a press outside (leaving focus where it lands). */
function useDismiss({ open, close, dismiss }: Dismiss, { panel, trigger }: Refs) {
  useEffect(() => {
    if (!open) return;
    (panel.current?.querySelector<HTMLElement>(FOCUSABLE) ?? panel.current)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Escape belongs to the popover while it is open; nothing behind it should also react.
      event.stopPropagation();
      event.preventDefault();
      close();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panel.current?.contains(target) || trigger.current?.contains(target)) return;
      dismiss();
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, close, dismiss, panel, trigger]);
}

/**
 * A non-modal anchored panel. Rendered in a portal with `position: fixed`, so
 * no scrolling or clipping ancestor can cut it off. Escape, an outside press,
 * or tabbing past either end closes it; Escape, tabbing out and `close()`
 * return focus to the trigger (or to whatever had focus, when anchored).
 */
export function Popover(props: PopoverProps) {
  const { label, trigger, anchor = null, placement = 'bottom-start', className, children } = props;
  const [open, setOpen] = useOpenState(props);
  const id = useId();
  const triggerRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const returnFocusTo = useRef<HTMLElement | null>(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;

  // The exit is shorter than the entrance. A panel that is leaving is out of reach and out of the accessibility tree.
  const { present, closing } = usePresence(open, DUR.exit);
  const position = usePosition(open, present, () => anchorRef.current ?? triggerRef.current, panelRef, placement);

  // Remember what had focus before the panel takes it (layout effects run before useDismiss moves focus).
  useLayoutEffect(() => {
    if (open) returnFocusTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [open]);

  const dismiss = useCallback(() => setOpen(false), [setOpen]);
  const close = useCallback(() => {
    setOpen(false);
    (triggerRef.current ?? returnFocusTo.current)?.focus();
  }, [setOpen]);
  useDismiss({ open, close, dismiss }, { panel: panelRef, trigger: triggerRef });

  /* The panel lives at the end of the document, so tabbing past either end closes it and returns to the trigger. */
  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab') return;
    const focusable = [...(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const edge = event.shiftKey ? focusable[0] : focusable.at(-1);
    if (focusable.length > 0 && document.activeElement !== edge) return;
    event.preventDefault();
    close();
  };

  const triggerProps: PopoverTriggerProps = {
    ref: (element) => {
      triggerRef.current = element;
    },
    onClick: () => setOpen(!open),
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
  };
  const style: CSSProperties = { position: 'fixed', left: position?.left ?? 0, top: position?.top ?? 0 };

  return (
    <>
      {trigger?.(triggerProps)}
      {present && createPortal(
        <div
          ref={panelRef}
          id={id}
          role="dialog"
          aria-label={label}
          aria-hidden={closing || undefined}
          inert={closing}
          tabIndex={-1}
          className={cx('popover', className)}
          data-placement={position?.placement ?? placement}
          data-closing={closing || undefined}
          style={style}
          onKeyDown={onPanelKeyDown}
        >
          {typeof children === 'function' ? children(close) : children}
        </div>,
        document.body,
      )}
    </>
  );
}
