import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetSessionsForTests, useSessions } from '../state/sessions';
import { makeEntry } from '../test-fixtures';
import { Pond } from './Pond';
import { FOOD, GLYPHS, PELLET, RING, WATER, bodyPoints, girth, rasterize } from './render';
import {
  CRUISE, MAX_FOOD, MAX_KOI, RIPPLE_LIFE, SEGMENTS, STRAYS, choose, dropFood, emptyWorld, koiAt, resize, seedOf, startle, step, sync, turnTo,
  type World,
} from './sim';

const source = (id: string, over: Partial<{ title: string; attention: 'needs_you' | 'failed' | 'working' | 'ready' | 'quiet'; stationCount: number }> = {}) =>
  ({ id, title: `Session ${id}`, attention: 'working' as const, stationCount: 8, ...over });

function run(world: World, seconds: number): World {
  let w = world;
  for (let i = 0; i < seconds * 30; i += 1) w = step(w, 1 / 30);
  return w;
}
const pond = (...ids: string[]): World => sync(emptyWorld(1200, 800), ids.map((id) => source(id)));

describe('the pond simulation', () => {
  it('gives every session a koi, the same way each time', () => {
    const a = pond('one', 'two', 'three');
    const b = pond('one', 'two', 'three');
    expect(a.koi.map((k) => k.id)).toEqual(['one', 'two', 'three']);
    expect(a).toEqual(b);
    expect(run(a, 3)).toEqual(run(b, 3));
    expect(seedOf('one')).not.toBe(seedOf('two'));
    for (const k of a.koi) expect(k.spine).toHaveLength(SEGMENTS * 2);
  });

  it('keeps a koi where it is when the sessions change, and lets go of one whose session is gone', () => {
    const before = run(pond('one', 'two'), 2);
    const after = sync(before, [source('two', { attention: 'needs_you', title: 'Renamed' }), source('three')]);
    expect(after.koi.map((k) => k.id)).toEqual(['two', 'three']);
    const two = before.koi.find((k) => k.id === 'two');
    expect(after.koi[0]).toMatchObject({ x: two?.x, y: two?.y, attention: 'needs_you', title: 'Renamed' });
  });

  it('is never empty: strays swim when there are no sessions', () => {
    expect(sync(emptyWorld(800, 600), []).koi.map((k) => k.id)).toEqual(STRAYS.map((s) => s.id));
  });

  it('shows the sessions that matter most, and no more than it can hold', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...source(`s${i}`, { attention: i === 39 ? 'needs_you' : 'quiet' }), updatedAt: i }));
    const chosen = choose(many);
    expect(chosen).toHaveLength(MAX_KOI);
    expect(chosen[0]?.id).toBe('s39');
    expect(chosen[1]?.id).toBe('s38');
  });

  it('keeps the koi in the water, however long they swim', () => {
    const later = run(pond('a', 'b', 'c', 'd', 'e', 'f'), 90);
    for (const k of later.koi) {
      expect(k.x).toBeGreaterThan(-20);
      expect(k.x).toBeLessThan(1220);
      expect(k.y).toBeGreaterThan(-20);
      expect(k.y).toBeLessThan(820);
      expect(Number.isFinite(k.heading) && Number.isFinite(k.speed)).toBe(true);
    }
  });

  it('moves a working session faster than a quiet one, and a stopped one hardly at all', () => {
    const world = run(sync(emptyWorld(1200, 800), [source('w'), source('q', { attention: 'quiet' }), source('f', { attention: 'failed' })]), 6);
    const speed = (id: string): number => world.koi.find((k) => k.id === id)?.speed ?? 0;
    expect(speed('w')).toBeGreaterThan(speed('q'));
    expect(speed('q')).toBeGreaterThan(speed('f'));
    expect(speed('f')).toBeLessThan(CRUISE.failed * 1.5);
  });

  it('brings a koi to food, which it eats', () => {
    const start = pond('one');
    const k = start.koi[0];
    const fed = dropFood(start, (k?.x ?? 0) + 150, (k?.y ?? 0) + 40);
    expect(fed.food).toHaveLength(1);
    expect(fed.ripples).toHaveLength(1);
    const later = run(fed, 12);
    expect(later.food).toHaveLength(0);
  });

  it('holds only so much food, and lets ripples die away', () => {
    let world = pond('one');
    for (let i = 0; i < MAX_FOOD + 5; i += 1) world = dropFood(world, 600, 400 + i);
    expect(world.food).toHaveLength(MAX_FOOD);
    const far = { ...sync(emptyWorld(1200, 800), []), koi: [] };
    expect(run(dropFood(far, 600, 400), RIPPLE_LIFE + 0.5).ripples).toHaveLength(0);
  });

  it('sends the koi nearby darting away from a fright, and leaves a stopped one where it lies', () => {
    const world = sync(emptyWorld(1200, 800), [source('near'), source('still', { attention: 'failed' })]);
    const near = world.koi[0];
    const frightened = startle(world, (near?.x ?? 0) - 40, near?.y ?? 0);
    const after = frightened.koi[0];
    expect(after?.burst).toBeGreaterThan(0);
    expect(Math.abs(turnTo(after?.heading ?? 0, 0))).toBeLessThan(0.6);
    expect(run(frightened, 0.5).koi[0]?.speed).toBeGreaterThan(CRUISE.working * 1.5);
    const lying = world.koi[1];
    expect(startle(world, lying?.x ?? 0, lying?.y ?? 0).koi[1]?.burst).toBe(0);
  });

  it('finds the koi under a point', () => {
    const world = pond('one', 'two');
    const one = world.koi[0];
    expect(koiAt(world, (one?.x ?? 0) + 3, (one?.y ?? 0) - 2)?.id).toBe('one');
    expect(koiAt(emptyWorld(100, 100), 5, 5)).toBeNull();
  });

  it('keeps everything in proportion when the pond changes size, and survives a long pause', () => {
    const world = pond('one');
    const half = resize(world, 600, 400);
    expect(half.koi[0]?.x).toBeCloseTo((world.koi[0]?.x ?? 0) / 2);
    expect(resize(world, 1200, 800)).toBe(world);
    const k = world.koi[0];
    const jumped = step(world, 3600).koi[0];
    expect(Math.hypot((jumped?.x ?? 0) - (k?.x ?? 0), (jumped?.y ?? 0) - (k?.y ?? 0))).toBeLessThan(30);
  });
});

describe('the pond in characters', () => {
  const CW = 8;
  const CH = 15;
  const grid = (world: World) => rasterize(world, Math.ceil(world.w / CW), Math.ceil(world.h / CH), CW, CH);

  it('draws a koi where it is, densest along its back, and nothing else as a koi', () => {
    const world = pond('one');
    const raster = grid(world);
    const k = world.koi[0];
    const at = Math.floor((k?.y ?? 0) / CH) * raster.cols + Math.floor((k?.x ?? 0) / CW);
    expect(raster.owner[at]).toBe(0);
    expect(raster.glyph[at]).toBeGreaterThanOrEqual(7);
    const owned = [...raster.owner].filter((o) => o === 0).length;
    expect(owned).toBeGreaterThan(20);
    expect(owned).toBeLessThan(600);
    expect([...raster.owner].some((o) => o > 0)).toBe(false);
    expect([...raster.glyph].every((code) => code < GLYPHS.length)).toBe(true);
  });

  it('gives each koi markings of its own', () => {
    const marks = (id: string): string => {
      const raster = grid(pond(id));
      return [...raster.patch].filter((_, i) => raster.owner[i] === 0).join('');
    };
    expect(marks('one')).toContain('1');
    expect(marks('one')).not.toBe(marks('another'));
  });

  it('draws food and a ripple on open water, and a ripple thins out as it ages', () => {
    const empty = { ...emptyWorld(1200, 800) };
    const fed = dropFood(empty, 600, 400);
    const now = grid(fed);
    expect([...now.owner].filter((o) => o === PELLET)).toHaveLength(1);
    expect(now.glyph[Math.floor(400 / CH) * now.cols + Math.floor(600 / CW)]).toBe(FOOD);
    const fresh = [...grid(step(fed, 0.1)).owner].filter((o) => o === RING).length;
    const old = [...grid(run(fed, RIPPLE_LIFE - 0.3)).owner].filter((o) => o === RING).length;
    expect(fresh).toBeGreaterThan(6);
    expect(old).toBeGreaterThan(0);
    // Larger, but with most of its points gone.
    expect(old).toBeLessThan(fresh * 12);
    expect(grid(empty).owner.every((o) => o === WATER || o === -4)).toBe(true);
  });

  it('shapes a body that is thickest behind the head and thin at the tail, and bends it as it swims', () => {
    expect(girth(0.25)).toBeGreaterThan(girth(0));
    expect(girth(0.25)).toBeGreaterThan(girth(0.6));
    expect(girth(1)).toBeLessThan(0.04);
    const k = run(pond('one'), 2).koi[0];
    const pts = bodyPoints(k as NonNullable<typeof k>);
    expect(pts).toHaveLength(SEGMENTS);
    expect(pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });
});

describe('the Pond view', () => {
  function Where() {
    return <output data-testid="where">{useLocation().pathname}</output>;
  }
  const mount = () => render(
    <MemoryRouter initialEntries={['/pond']}>
      <Routes>
        <Route path="/pond" element={<Pond />} />
        <Route path="*" element={<p>elsewhere</p>} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
  const asked = makeEntry({ title: 'Rate limits', attention: 'needs_you' });
  const busy = makeEntry({ title: 'Docs rework', attention: 'working' });
  const batch = makeEntry({ title: 'Batch run', origin: 'programmatic' });
  const filed = makeEntry({ title: 'Filed away', archived: true });

  beforeEach(() => {
    resetSessionsForTests();
    useSessions.getState().apply({ type: 'sessions.changed', entries: [busy, asked, batch, filed], removed: [] });
  });

  it('says how the sessions stand and offers each as a link, the one that needs the owner first', () => {
    mount();
    expect(screen.getByText('1 need you · 1 working')).toBeInTheDocument();
    const links = screen.getByRole('navigation', { name: 'Sessions in the pond' }).querySelectorAll('a');
    expect([...links].map((a) => a.textContent)).toEqual(['Rate limits, Needs you', 'Docs rework, Working']);
    expect(links[0]).toHaveAttribute('href', `/s/${asked.id}`);
    expect(document.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true');
  });

  it('names the koi of the session in focus, and opens it', async () => {
    const user = userEvent.setup();
    mount();
    await user.tab();
    await user.tab();
    expect(document.activeElement?.textContent).toBe('Rate limits, Needs you');
    expect(document.querySelector('.pond__label')).not.toHaveAttribute('hidden');
    expect(document.querySelector('.pond__label-title')?.textContent).toBe('Rate limits');
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('where').textContent).toBe(`/s/${asked.id}`);
  });

  it('goes back to the Network on Escape', async () => {
    mount();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByTestId('where').textContent).toBe('/');
  });

  it('still has water when there are no sessions', () => {
    resetSessionsForTests();
    mount();
    expect(screen.getByText(/A few strays keep the water moving/)).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Sessions in the pond' }).querySelectorAll('a')).toHaveLength(0);
  });
});
