import type { UserTurn } from '../groups';
import { CanvasChip } from './CanvasChip';

export type UserItemProps = { item: UserTurn };

/** The owner's turn: plain text exactly as typed, set apart by ground and a rule, not a bubble. */
export function UserItem({ item }: UserItemProps) {
  const pending = item.pending === true;
  if (item.kind === 'canvas') return <CanvasChip text={item.text} pending={pending} />;
  return (
    <div className="ses-prompt" data-kind={item.kind} data-pending={pending || undefined}>
      <p className="ses-prompt__text">{item.text}</p>
      {pending && <p className="ses-prompt__note">Queued. It starts when the current turn ends.</p>}
    </div>
  );
}
