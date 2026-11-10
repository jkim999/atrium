/**
 * The drawn part of a Line: one SVG holding the origin cap, the segments, the
 * seen notch and a glyph per station. Decorative — the buttons and labels that
 * carry meaning to assistive tech are HTML laid over it by `Line`.
 */
import { type CSSProperties, type ReactElement, useId } from 'react';
import { GLYPH_RADIUS, type Glyph, LINE_HEIGHT, LINE_Y, type LineLayout, type PlacedSegment } from './line-geometry';
import { type LineFx, NO_FX, type Sweep } from './line-motion';

/* Hollow glyphs are filled with the ground they sit on so the line does not show through. */
const HOLLOW = 'var(--line-ground, var(--ground))';

const SHAPES: Record<Glyph, ReactElement> = {
  disc: <circle r="4" fill="currentColor" />,
  ring: <circle r="5" fill={HOLLOW} stroke="currentColor" strokeWidth="2" />,
  interchange: (
    <>
      <circle r="7" fill={HOLLOW} stroke="currentColor" strokeWidth="2" />
      <circle r="2.5" fill="currentColor" />
    </>
  ),
  cross: (
    <>
      <circle r="6" fill="currentColor" />
      <path d="M-2.4-2.4l4.8 4.8M2.4-2.4l-4.8 4.8" fill="none" stroke={HOLLOW} strokeWidth="1.75" strokeLinecap="round" />
    </>
  ),
  half: (
    <>
      <circle r="4.5" fill={HOLLOW} stroke="currentColor" strokeWidth="1.5" />
      <path d="M0-4.5a4.5 4.5 0 0 0 0 9z" fill="currentColor" />
    </>
  ),
  square: <rect x="-4" y="-4" width="8" height="8" rx="1" fill="currentColor" />,
  diamond: <path d="M0-5.5L5.5 0 0 5.5-5.5 0z" fill="currentColor" />,
};

export type LineArtProps = { layout: LineLayout; activeUuid?: string; fx?: LineFx };

/**
 * The owner catching up: the amber between the seen marker and the terminus is
 * wiped away from the left, and the marker rides the edge of the wipe to the
 * end, then goes. One clock drives both, so they cannot drift apart.
 */
function SeenSweep({ sweep }: { sweep: Sweep }) {
  const clipId = `sweep-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const style = { '--sweep-dx': `${sweep.to - sweep.from}px`, '--sweep-ms': `${sweep.ms}ms` } as CSSProperties;
  return (
    <g className="line__sweep" data-sweep="" style={style}>
      <clipPath id={clipId} className="line__sweep-clip">
        <rect x={sweep.from} y={0} width={sweep.to - sweep.from + 12} height={LINE_HEIGHT} />
      </clipPath>
      <g clipPath={`url(#${clipId})`}>
        <line className="line__sweep-ink" x1={sweep.from} x2={sweep.to - 9} y1={LINE_Y} y2={LINE_Y} />
        {sweep.stations.map(({ mark, x, glyph }) => (
          <g key={mark.uuid} className="line__ghost" data-glyph={glyph} data-unseen="true" transform={`translate(${x} ${LINE_Y})`}>
            {SHAPES[glyph]}
          </g>
        ))}
      </g>
      <g transform={`translate(${sweep.from} ${LINE_Y})`}>
        <line className="line__sweep-notch" y1={-7} y2={7} />
      </g>
    </g>
  );
}

function Segments({ layout, fx }: { layout: LineLayout; fx: LineFx }) {
  const lastIndex = layout.stations.length - 1;
  const arriving = fx.arrived !== null && layout.stations[lastIndex]?.mark.uuid === fx.arrived;
  const segment = (s: PlacedSegment) => (
    <line
      key={s.key} className="line__segment" data-segment={s.to} data-unseen={s.unseen ? 'true' : undefined}
      x1={s.x1} x2={s.x2} y1={LINE_Y} y2={LINE_Y}
    />
  );
  const settled = arriving ? layout.segments.filter((s) => s.to !== lastIndex) : layout.segments;
  const drawn = arriving ? layout.segments.filter((s) => s.to === lastIndex) : [];
  return (
    <g className="line__segments">
      {settled.map(segment)}
      {drawn.length > 0 && (
        // The new stretch of line draws out from the station before it.
        <g key={fx.arrived} className="line__draw" data-arriving="" style={{ transformOrigin: `${drawn[0]?.x1 ?? 0}px ${LINE_Y}px` }}>
          {drawn.map(segment)}
        </g>
      )}
    </g>
  );
}

export function LineArt({ layout, activeUuid, fx = NO_FX }: LineArtProps) {
  const { stations, capX, markerX } = layout;
  return (
    <svg className="line__svg" width={layout.width} height={LINE_HEIGHT} aria-hidden="true" focusable="false">
      <Segments layout={layout} fx={fx} />
      <line className="line__cap" data-origin-cap="" x1={capX} x2={capX} y1={LINE_Y - 5} y2={LINE_Y + 5} />
      {markerX !== null && (
        <g className="line__notch" data-seen-notch="" transform={`translate(${markerX} ${LINE_Y})`}>
          <line y1={-7} y2={7} />
        </g>
      )}
      {stations.map(({ mark, x, glyph, unseen }) => {
        const was = fx.resolved.get(mark.uuid);
        return (
          <g
            key={mark.uuid}
            className="line__glyph"
            data-station-glyph={mark.uuid}
            data-glyph={glyph}
            data-unseen={unseen ? 'true' : undefined}
            data-arriving={mark.uuid === fx.arrived ? '' : undefined}
            transform={`translate(${x} ${LINE_Y})`}
          >
            <g className="line__shape">{SHAPES[glyph]}</g>
            {was && (
              // What the station was, dissolving over what it has become.
              <g key={was.glyph} className="line__ghost" data-resolving={was.glyph} data-glyph={was.glyph} data-unseen={was.unseen ? 'true' : undefined}>
                {SHAPES[was.glyph]}
              </g>
            )}
            {mark.uuid === activeUuid && (
              <circle className="line__active-ring" data-active-ring="" r={GLYPH_RADIUS[glyph] + 3.25} />
            )}
          </g>
        );
      })}
      {fx.sweep && <SeenSweep key={`${fx.sweep.from}-${fx.sweep.to}`} sweep={fx.sweep} />}
    </svg>
  );
}

export type GlyphIconProps = { glyph: Glyph; unseen?: boolean };

/** One station glyph on its own, in the Line's inks, for legends. Decorative; pair it with words. */
export function GlyphIcon({ glyph, unseen = false }: GlyphIconProps) {
  return (
    <svg className="line__glyph" data-glyph={glyph} data-unseen={unseen ? 'true' : undefined} width="18" height="18" viewBox="-9 -9 18 18" aria-hidden="true">
      {SHAPES[glyph]}
    </svg>
  );
}
