/**
 * The drawn part of a Line: one SVG holding the origin cap, the segments, the
 * seen notch and a glyph per station. Decorative — the buttons and labels that
 * carry meaning to assistive tech are HTML laid over it by `Line`.
 */
import type { ReactElement } from 'react';
import { GLYPH_RADIUS, type Glyph, LINE_HEIGHT, LINE_Y, type LineLayout } from './line-geometry';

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

export type LineArtProps = { layout: LineLayout; activeUuid?: string };

export function LineArt({ layout, activeUuid }: LineArtProps) {
  const { segments, stations, capX, markerX } = layout;
  return (
    <svg className="line__svg" width={layout.width} height={LINE_HEIGHT} aria-hidden="true" focusable="false">
      <g className="line__segments">
        {segments.map((segment) => (
          <line
            key={segment.key}
            className="line__segment"
            data-segment={segment.to}
            data-unseen={segment.unseen ? 'true' : undefined}
            x1={segment.x1}
            x2={segment.x2}
            y1={LINE_Y}
            y2={LINE_Y}
          />
        ))}
      </g>
      <line className="line__cap" data-origin-cap="" x1={capX} x2={capX} y1={LINE_Y - 5} y2={LINE_Y + 5} />
      {markerX !== null && (
        <g className="line__notch" data-seen-notch="" transform={`translate(${markerX} ${LINE_Y})`}>
          <line y1={-7} y2={7} />
        </g>
      )}
      {stations.map(({ mark, x, glyph, unseen }) => (
        <g
          key={mark.uuid}
          className="line__glyph"
          data-station-glyph={mark.uuid}
          data-glyph={glyph}
          data-unseen={unseen ? 'true' : undefined}
          transform={`translate(${x} ${LINE_Y})`}
        >
          {SHAPES[glyph]}
          {mark.uuid === activeUuid && (
            <circle className="line__active-ring" data-active-ring="" r={GLYPH_RADIUS[glyph] + 3.25} />
          )}
        </g>
      ))}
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
