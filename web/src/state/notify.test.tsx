import type { SessionEntry } from '@shared/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FINISH_SETTLE_MS, NOTIFY_KEY, finishedWorking, noticeFor, startNotifications, statusOf, useNotify,
} from './notify';
import { resetSessionsForTests, useSessions } from './sessions';

const entry = (over: Partial<SessionEntry> = {}): SessionEntry => ({
  id: 'a', title: 'Upload worker', cwd: '/w', project: 'w', createdAt: 0, updatedAt: 0, sortAt: 0, origin: 'terminal',
  live: 'external', attention: 'working', standing: 'Wants to run `npm test`', standingSource: 'activity',
  stationCount: 2, unseenStations: 0, tail: [], pinned: false, archived: false, ...over,
});

describe('noticeFor', () => {
  it('tells when a session starts needing the owner or stops on an error', () => {
    expect(noticeFor(entry(), entry({ attention: 'needs_you' }))).toEqual({ title: 'Needs you: Upload worker', body: 'Wants to run npm test' });
    expect(noticeFor(entry(), entry({ attention: 'failed', standing: 'Stopped on an error: 529' })))
      .toEqual({ title: 'Stopped: Upload worker', body: 'Stopped on an error: 529' });
  });

  it('says nothing for a first sighting, no change of state, batch runs or archived sessions', () => {
    expect(noticeFor(undefined, entry({ attention: 'needs_you' }))).toBeNull();
    expect(noticeFor(entry({ attention: 'needs_you' }), entry({ attention: 'needs_you', standing: 'other' }))).toBeNull();
    expect(noticeFor(entry(), entry({ attention: 'needs_you', origin: 'programmatic' }))).toBeNull();
    expect(noticeFor(entry(), entry({ attention: 'needs_you', archived: true }))).toBeNull();
    expect(noticeFor(entry(), entry({ attention: 'quiet' }))).toBeNull();
  });

  it('finishedWorking is a working session going quiet or ready', () => {
    expect(finishedWorking(entry(), entry({ attention: 'quiet' }))).toBe(true);
    expect(finishedWorking(entry(), entry({ attention: 'ready' }))).toBe(true);
    expect(finishedWorking(entry({ attention: 'quiet' }), entry({ attention: 'ready' }))).toBe(false);
    expect(finishedWorking(entry(), entry({ attention: 'needs_you' }))).toBe(false);
  });
});

describe('startNotifications', () => {
  const shown: Array<{ title: string; body?: string; tag?: string; onclick: (() => void) | null; close: () => void }> = [];
  let permission: NotificationPermission;
  let focused: boolean;
  let stop: () => void;
  const opened: string[] = [];

  class FakeNotification {
    static get permission() { return permission; }
    static requestPermission = vi.fn(async () => (permission = 'granted'));
    onclick: (() => void) | null = null;
    close = vi.fn();
    constructor(readonly title: string, readonly options: { body?: string; tag?: string } = {}) {
      shown.push({ title, ...options, get onclick() { return self.onclick; }, close: this.close });
      // eslint-disable-next-line @typescript-eslint/no-this-alias
      const self = this;
    }
  }

  const put = (e: SessionEntry) => useSessions.setState({ entries: { ...useSessions.getState().entries, [e.id]: e } });

  beforeEach(() => {
    vi.useFakeTimers();
    shown.length = 0;
    opened.length = 0;
    permission = 'granted';
    focused = false;
    localStorage.clear();
    vi.stubGlobal('Notification', FakeNotification);
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    resetSessionsForTests();
    useNotify.setState({ enabled: true });
    useSessions.setState({ loaded: true, entries: { a: entry() } });
    stop = startNotifications((id) => opened.push(id));
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('notifies at once when a session needs the owner; clicking opens it', () => {
    put(entry({ attention: 'needs_you' }));
    expect(shown.map((n) => [n.title, n.tag])).toEqual([['Needs you: Upload worker', 'a']]);
    shown[0]?.onclick?.();
    expect(opened).toEqual(['a']);
  });

  it('waits for a finished turn to settle, and drops it if work resumes', () => {
    put(entry({ attention: 'quiet', standing: 'Tests pass.' }));
    expect(shown).toEqual([]);
    vi.advanceTimersByTime(FINISH_SETTLE_MS);
    expect(shown.map((n) => [n.title, n.body])).toEqual([['Finished: Upload worker', 'Tests pass.']]);
    put(entry({ attention: 'working' }));
    put(entry({ attention: 'quiet' }));
    put(entry({ attention: 'working' }));
    vi.advanceTimersByTime(FINISH_SETTLE_MS * 2);
    expect(shown).toHaveLength(1);
  });

  it('stays silent while Atrium is the focused window, when turned off, and for the first load', () => {
    focused = true;
    put(entry({ attention: 'needs_you' }));
    focused = false;
    useNotify.setState({ enabled: false });
    put(entry({ attention: 'failed' }));
    useNotify.setState({ enabled: true });
    useSessions.setState({ loaded: false, entries: {} });
    useSessions.setState({ loaded: true, entries: { b: entry({ id: 'b', attention: 'needs_you' }) } });
    expect(shown).toEqual([]);
  });

  it('enable asks the browser once, remembers the answer, and reports blocked', async () => {
    permission = 'default';
    useNotify.setState({ enabled: false });
    expect(await useNotify.getState().enable()).toBe('on');
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(NOTIFY_KEY)).toBe('on');
    useNotify.getState().disable();
    expect(statusOf(useNotify.getState().enabled)).toBe('off');
    permission = 'denied';
    expect(await useNotify.getState().enable()).toBe('blocked');
  });
});
