import { Fragment } from 'react';

export type StampProps = {
  /** The parts of the label, e.g. ['Summary', 'haiku', '4m ago']. Read aloud joined by " · ". */
  parts: Array<string | number>;
  as?: 'p' | 'h3' | 'span';
  className?: string;
};

/**
 * A small label made of parts with a drawn dot between them. The separator's
 * text is kept for screen readers and copying; the dot itself is drawn, because
 * the UI face sets the middle-dot glyph off-centre.
 */
export function Stamp({ parts, as: Tag = 'p', className }: StampProps) {
  return (
    <Tag className={['ses-stamp', className].filter(Boolean).join(' ')}>
      {parts.map((part, index) => (
        // Parts are positional and never reorder.
        <Fragment key={`${index}:${part}`}>
          {index > 0 && <span className="ses-stamp__sep">{' · '}</span>}
          {part}
        </Fragment>
      ))}
    </Tag>
  );
}
