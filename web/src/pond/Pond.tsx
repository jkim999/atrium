import type { Attention, SessionEntry } from '@shared/schema';
import { ArrowLeft } from 'lucide-react';
import { type PointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSessions } from '../state/sessions';
import { shortcutBlocked } from '../ui/keys';
import { useReducedMotion } from '../ui/motion';
import { StateMark, attentionColor, attentionLabel } from '../ui/StateMark';
import './pond.css';
import { type Palette, paint, rasterize } from './render';
import { type World, choose, dropFood, emptyWorld, koiAt, resize, startle, step, sync } from './sim';

const CELL_H = 11;
const FONT_PX = 10;
const FRAME_MS = 1000 / 30;
/** Steps taken before a still pond is drawn, so the koi are mid-stroke and spread out, not on their marks. */
const SETTLE_STEPS = 240;

const ATTENTIONS: readonly Attention[] = ['needs_you', 'failed', 'working', 'ready', 'quiet'];

/** The pond's inks, read from the look's tokens so both looks and both schemes carry over. */
function readPalette(el: Element): Palette {
  const style = getComputedStyle(el);
  const token = (name: string, fallback: string): string => style.getPropertyValue(name).trim() || fallback;
  const ink = (a: Attention): string => {
    const ref = /var\((--[\w-]+)\)/.exec(attentionColor(a))?.[1];
    return ref === undefined ? token('--text', 'CanvasText') : token(ref, 'CanvasText');
  };
  return {
    body: token('--text-2', 'CanvasText'),
    marks: Object.fromEntries(ATTENTIONS.map((a) => [a, ink(a)])) as Palette['marks'],
    water: token('--rule-strong', 'GrayText'),
    ring: token('--text-3', 'GrayText'),
    food: token('--text', 'CanvasText'),
  };
}

function sentence(entries: readonly SessionEntry[]): string {
  const count = (a: Attention): number => entries.filter((e) => e.attention === a).length;
  const parts = [
    [count('needs_you'), 'need you'], [count('working'), 'working'], [count('failed'), 'stopped'],
  ].filter(([n]) => (n as number) > 0).map(([n, word]) => `${n} ${word}`);
  if (entries.length === 0) return 'No sessions yet. A few strays keep the water moving.';
  return parts.length === 0 ? `${entries.length} resting` : parts.join(' · ');
}

type Stage = { world: World; cw: number; cols: number; rows: number };

/**
 * The pond: every session as a koi, drawn in characters. How a koi moves says how its session
 * is doing; clicking one opens it. The canvas is decoration for the eye; the same sessions are
 * a list of links for the keyboard and for screen readers.
 */
export function Pond() {
  const entries = useSessions((state) => state.entries);
  const shown = useMemo(() => choose(Object.values(entries).filter((e) => !e.archived && e.origin !== 'programmatic')), [entries]);
  const navigate = useNavigate();
  const still = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const label = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const litRef = useRef<string | null>(null);
  litRef.current = lit;
  const shownRef = useRef(shown);
  shownRef.current = shown;

  // One frame: where the label goes, then the characters.
  const draw = useRef<() => void>(() => undefined);
  draw.current = () => {
    const el = canvas.current;
    const s = stage.current;
    const ctx = el?.getContext?.('2d') ?? null;
    if (!el || !s || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const family = getComputedStyle(el).fontFamily || 'monospace';
    paint(ctx, rasterize(s.world, s.cols, s.rows, s.cw, CELL_H), {
      cw: s.cw, ch: CELL_H, font: `${FONT_PX}px ${family}`, palette: readPalette(el), koi: s.world.koi, lit: litRef.current,
    });
    const k = s.world.koi.find((koi) => koi.id === litRef.current);
    if (label.current && k) {
      const x = Math.min(Math.max(k.x, 172), s.world.w - 172);
      label.current.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.max(8, k.y - k.length * 0.2 - 44))}px) translateX(-50%)`;
    }
  };

  // Size the canvas to its box and keep the world the same size.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const fit = () => {
      const box = el.getBoundingClientRect();
      const w = Math.max(320, Math.round(box.width));
      const h = Math.max(240, Math.round(box.height));
      const dpr = window.devicePixelRatio || 1;
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      const ctx = el.getContext?.('2d') ?? null;
      const family = getComputedStyle(el).fontFamily || 'monospace';
      if (ctx) ctx.font = `${FONT_PX}px ${family}`;
      const cw = Math.max(6, ctx?.measureText('M').width ?? 8);
      const was = stage.current?.world;
      let world = sync(was ? resize(was, w, h) : emptyWorld(w, h), shownRef.current);
      if (!was) for (let i = 0; i < SETTLE_STEPS; i += 1) world = step(world, 1 / 30);
      stage.current = { world, cw, cols: Math.ceil(w / cw), rows: Math.ceil(h / CELL_H) };
      draw.current();
    };
    fit();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, []);

  // Sessions come and go, and change state: the koi follow.
  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    stage.current = { ...s, world: sync(s.world, shown) };
    draw.current();
  }, [shown]);

  useEffect(() => draw.current(), [lit]);

  // The loop: thirty frames a second, and none at all while the tab is hidden or motion is unwanted.
  useEffect(() => {
    if (still) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (document.hidden || now - last < FRAME_MS) return;
      const s = stage.current;
      if (s) stage.current = { ...s, world: step(s.world, (now - last) / 1000) };
      last = now;
      draw.current();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [still]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || shortcutBlocked(event)) return;
      event.preventDefault();
      navigate('/');
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [navigate]);

  const at = (event: PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const change = (next: (world: World) => World) => {
    const s = stage.current;
    if (s) stage.current = { ...s, world: next(s.world) };
  };
  const isSession = (id: string): boolean => shown.some((e) => e.id === id);

  const onMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const p = at(event);
    change((world) => ({ ...world, pointer: p }));
    const over = stage.current ? koiAt(stage.current.world, p.x, p.y) : null;
    setLit(over !== null && isSession(over.id) ? over.id : null);
  };
  const onLeave = () => {
    change((world) => ({ ...world, pointer: null }));
    setLit(null);
  };
  const onClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const p = at(event);
    const over = stage.current ? koiAt(stage.current.world, p.x, p.y) : null;
    if (over !== null && isSession(over.id)) navigate(`/s/${over.id}`);
    else if (!still) change((world) => dropFood(world, p.x, p.y));
  };
  const onDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const p = at(event);
    if (!still) change((world) => startle(world, p.x, p.y));
  };

  const litEntry = shown.find((e) => e.id === lit);
  return (
    <div className="pond" role="region" aria-label="Pond">
      <header className="pond__bar">
        <Link className="pond__back" to="/">
          <ArrowLeft size={14} aria-hidden="true" />
          Network
        </Link>
        <h1 className="pond__title">Pond</h1>
        <p className="pond__count">{sentence(shown)}</p>
        <p className="pond__hint">
          {still ? 'Each koi is a session. Click one to open it.' : 'Each koi is a session. Click one to open it, click the water to feed them, double-click to startle them.'}
        </p>
      </header>
      <div className="pond__water">
        <canvas
          ref={canvas} className="pond__canvas" data-lit={lit !== null || undefined} aria-hidden="true"
          onPointerMove={onMove} onPointerLeave={onLeave} onClick={onClick} onDoubleClick={onDoubleClick}
        />
        <div ref={label} className="pond__label" hidden={litEntry === undefined}>
          {litEntry && (
            <>
              <span className="pond__label-title">
                <StateMark attention={litEntry.attention} size="sm" decorative />
                <span className="truncate">{litEntry.title}</span>
              </span>
              <span className="pond__label-standing truncate">{litEntry.standing}</span>
            </>
          )}
        </div>
        {/* The same sessions for the keyboard and for screen readers: focusing one lights its koi. */}
        <nav className="pond__list" aria-label="Sessions in the pond">
          <ul>
            {shown.map((e) => (
              <li key={e.id}>
                <Link to={`/s/${e.id}`} onFocus={() => setLit(e.id)} onBlur={() => setLit(null)}>
                  {`${e.title}, ${attentionLabel(e.attention)}`}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}
