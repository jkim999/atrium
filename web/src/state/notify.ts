/**
 * Desktop notifications for the moments a session wants the owner back: it needs them, it
 * stopped on an error, or it finished a turn. Shown only while Atrium is not the focused window;
 * with the tab in front, the Network already says it. Off until the owner turns it on, since the
 * browser asks for permission and that has to follow a click.
 */
import type { SessionEntry } from '@shared/schema';
import { create } from 'zustand';
import { type SessionsState, useSessions } from './sessions';

export const NOTIFY_KEY = 'atrium.notify';
/** A turn counts as finished once the session has stayed idle this long (the busy flag can flicker). */
export const FINISH_SETTLE_MS = 5000;

export type NotifyStatus = 'unsupported' | 'blocked' | 'off' | 'on';
export type Notice = { title: string; body: string };

const supported = (): boolean => typeof Notification !== 'undefined';
const worthTelling = (e: SessionEntry): boolean => e.origin !== 'programmatic' && !e.archived;
const plain = (s: string): string => s.replaceAll('`', '');

/** What to tell the owner about a session's change from `prev` to `next`, right away; null for nothing. */
export function noticeFor(prev: SessionEntry | undefined, next: SessionEntry): Notice | null {
  if (prev === undefined || !worthTelling(next) || prev.attention === next.attention) return null;
  if (next.attention === 'needs_you') return { title: `Needs you: ${next.title}`, body: plain(next.standing) };
  if (next.attention === 'failed') return { title: `Stopped: ${next.title}`, body: plain(next.standing) };
  return null;
}

/** True when `next` just stopped working without needing the owner or failing: a turn may have ended. */
export function finishedWorking(prev: SessionEntry | undefined, next: SessionEntry): boolean {
  return prev?.attention === 'working' && worthTelling(next) && (next.attention === 'ready' || next.attention === 'quiet');
}

export const finishedNotice = (e: SessionEntry): Notice => ({ title: `Finished: ${e.title}`, body: plain(e.standing) });

function readEnabled(): boolean {
  try {
    return localStorage.getItem(NOTIFY_KEY) === 'on';
  } catch {
    return false;
  }
}

function saveEnabled(on: boolean): void {
  try {
    localStorage.setItem(NOTIFY_KEY, on ? 'on' : 'off');
  } catch (error) {
    console.warn('[notify] could not save the preference; it will apply to this tab only', error);
  }
}

type NotifyState = {
  enabled: boolean;
  /** Bumped when the browser permission may have changed, so `status` is read again. */
  asked: number;
  /** Ask the browser if needed, then turn on. Resolves with the resulting status. */
  enable(): Promise<NotifyStatus>;
  disable(): void;
};

export function statusOf(enabled: boolean): NotifyStatus {
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return enabled && Notification.permission === 'granted' ? 'on' : 'off';
}

export const useNotify = create<NotifyState>()((set, get) => ({
  enabled: readEnabled(),
  asked: 0,
  async enable() {
    if (!supported()) return 'unsupported';
    const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    const enabled = permission === 'granted';
    saveEnabled(enabled);
    set({ enabled, asked: get().asked + 1 });
    return statusOf(enabled);
  },
  disable() {
    saveEnabled(false);
    set({ enabled: false });
  },
}));

/** For rendering: the current status, re-read after the owner answers the browser's prompt. */
export function useNotifyStatus(): NotifyStatus {
  const enabled = useNotify((state) => state.enabled);
  useNotify((state) => state.asked);
  return statusOf(enabled);
}

const away = (): boolean => document.visibilityState === 'hidden' || !document.hasFocus();

function show(notice: Notice, id: string, open: (id: string) => void): void {
  if (statusOf(useNotify.getState().enabled) !== 'on' || !away()) return;
  try {
    // One notification per session: a newer one replaces the older.
    const shown = new Notification(notice.title, { body: notice.body, tag: id });
    shown.onclick = () => {
      window.focus();
      open(id);
      shown.close();
    };
  } catch (error) {
    console.warn('[notify] the browser refused the notification', error);
  }
}

/**
 * Watch the session index and notify on changes. `open` navigates to a session when its
 * notification is clicked. Returns the stop function.
 */
export function startNotifications(open: (id: string) => void): () => void {
  const settling = new Map<string, ReturnType<typeof setTimeout>>();
  const cancel = (id: string): void => {
    clearTimeout(settling.get(id));
    settling.delete(id);
  };
  const onChange = (state: SessionsState, before: SessionsState): void => {
    // The first load is not news, and neither is a list that only gained rows from a wider filter.
    if (!before.loaded || state.entries === before.entries) return;
    for (const next of Object.values(state.entries)) {
      const prev = before.entries[next.id];
      if (prev === next) continue;
      const now = noticeFor(prev, next);
      if (now !== null || next.attention === 'working') cancel(next.id);
      if (now !== null) show(now, next.id, open);
      else if (finishedWorking(prev, next)) {
        cancel(next.id);
        settling.set(next.id, setTimeout(() => {
          settling.delete(next.id);
          const current = useSessions.getState().entries[next.id];
          if (current !== undefined && current.attention !== 'working') show(finishedNotice(current), next.id, open);
        }, FINISH_SETTLE_MS));
      }
    }
  };
  const stop = useSessions.subscribe(onChange);
  return () => {
    stop();
    [...settling.keys()].forEach(cancel);
  };
}
