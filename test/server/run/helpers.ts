import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerEvent, TimelineItem } from '../../../shared/schema';
import type { AgentDriver } from '../../../server/run/driver';
import { FakeDriver } from '../../../server/run/fake-driver';
import { startTestServer, until, type StartOptions, type TestServer } from '../http/helpers';

export type RunServer = TestServer & {
  events: ServerEvent[];
  cwd: string;
  /** Wait for a hub event matching `pred` (default 5 s). */
  waitFor<T extends ServerEvent['type']>(type: T, pred?: (e: Extract<ServerEvent, { type: T }>) => boolean, ms?: number): Promise<Extract<ServerEvent, { type: T }>>;
};

export type RunStartOptions = StartOptions & { stepMs?: number; slowMs?: number };

/** A test server whose hub runs the FakeDriver against the server's temp Claude home. */
export async function startRunServer(opts: RunStartOptions = {}): Promise<RunServer> {
  const { stepMs = 5, slowMs = 1500, setup, ...rest } = opts;
  let inner: FakeDriver | null = null;
  const driver: AgentDriver = {
    start: (o) => (inner as FakeDriver).start(o),
    oneShot: (o) => (inner as FakeDriver).oneShot(o),
  };
  const s = await startTestServer({
    ...rest,
    driver: opts.driver ?? driver,
    setup: async (homes, ids) => {
      inner = new FakeDriver({ claudeHome: homes.claudeHome, stepMs, slowMs });
      await setup?.(homes, ids);
    },
  });
  const events: ServerEvent[] = [];
  s.runner.on('event', (e: ServerEvent) => events.push(e));
  const cwd = mkdtempSync(join(tmpdir(), 'atrium-cwd-'));
  const waitFor: RunServer['waitFor'] = (type, pred = () => true, ms = 5000) =>
    until(() => events.find((e) => e.type === type && pred(e as never)) as never, ms);
  return {
    ...s,
    events,
    cwd,
    waitFor,
    stop: async () => {
      await s.stop();
      rmSync(cwd, { recursive: true, force: true });
    },
  };
}

/** Last version of each streamed item for a session, in first-seen order. */
export function streamedItems(events: ServerEvent[], sessionId: string): TimelineItem[] {
  const byId = new Map<string, TimelineItem>();
  for (const e of events) if (e.type === 'timeline.items' && e.sessionId === sessionId) for (const i of e.items) byId.set(i.id, i);
  return [...byId.values()];
}

export function deltasOf(events: ServerEvent[], sessionId: string): string {
  return events.flatMap((e) => (e.type === 'timeline.delta' && e.sessionId === sessionId ? [e.text] : [])).join('');
}
