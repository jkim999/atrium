import { Check, MessageSquare, Minus, Pencil, Plus, Star } from 'lucide-react';
import { useState } from 'react';
import type { OptionsSpec } from '@shared/schema';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { type ChangeKind, markFor } from './change';
import { type RendererProps, isSelected } from './Stage';
import './options.css';

type Option = OptionsSpec['options'][number];
const CHANGE_TEXT: Record<ChangeKind, string> = { added: 'Added in this revision', changed: 'Changed in this revision' };

function Points({ title, items, Icon }: { title: string; items: string[]; Icon: typeof Plus }) {
  if (items.length === 0) return null;
  return (
    <div className="option__points">
      <h4>{title}</h4>
      <ul>
        {items.map((item) => (
          <li key={item}>
            <Icon size={14} aria-hidden="true" />
            <span>{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type OptionColumnProps = {
  option: Option;
  /** chosen: the owner's pick. dimmed: another option was picked. open: still choosable. */
  state: 'chosen' | 'dimmed' | 'open';
  change?: ChangeKind;
  selected: boolean;
  readOnly: boolean;
  onChoose: (note?: string) => Promise<boolean>;
  onAsk: (anchor: Element) => void;
  onChangeChoice: () => void;
};

function ChooseRow({ option, onChoose }: Pick<OptionColumnProps, 'option' | 'onChoose'>) {
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const choose = async () => {
    if (sending) return;
    setSending(true);
    await onChoose(note.trim() || undefined);
    setSending(false);
  };
  return (
    <div className="option__choose">
      {noting && (
        <input
          className="canvas-input" autoFocus maxLength={400} value={note}
          aria-label={`Note with your choice of ${option.title} (optional)`} placeholder="Note for Claude (optional)"
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void choose();
          }}
        />
      )}
      <div className="option__buttons">
        {/* Amber marks the one action that is the owner's to take: the recommended option, or none. */}
        <Button
          variant={option.recommended ? 'primary' : 'outline'} size="sm" loading={sending}
          onClick={() => void choose()} aria-label={`Choose ${option.title}`}
        >
          Choose
        </Button>
        <IconButton label="Add a note with this choice" size="sm" pressed={noting} onClick={() => setNoting(!noting)}>
          <Pencil size={14} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );
}

function OptionColumn(props: OptionColumnProps) {
  const { option, state, change, selected, readOnly, onAsk, onChangeChoice } = props;
  return (
    <li className="option" data-option-id={option.id} data-state={state} data-change={change} data-selected={selected || undefined}>
      <header className="option__head">
        <h3 className="option__title">{option.title}</h3>
        {change && (
          <>
            <span className="option__change" aria-hidden="true" />
            <span className="visually-hidden">{CHANGE_TEXT[change]}</span>
          </>
        )}
        {!readOnly && (
          <IconButton label={`Ask about ${option.title}`} size="sm" aria-haspopup="dialog" onClick={(e) => onAsk(e.currentTarget.closest('.option') ?? e.currentTarget)}>
            <MessageSquare size={14} aria-hidden="true" />
          </IconButton>
        )}
      </header>
      <p className="option__marks">
        {state === 'chosen' && <span className="option__mark" data-mark="chosen"><Check size={14} aria-hidden="true" />Chosen</span>}
        {option.recommended && <span className="option__mark" data-mark="recommended"><Star size={14} aria-hidden="true" />Recommended</span>}
      </p>
      <p className="option__summary">{option.summary}</p>
      <Points title="For" items={option.pros} Icon={Plus} />
      <Points title="Against" items={option.cons} Icon={Minus} />
      {!readOnly && state === 'open' && <ChooseRow option={option} onChoose={props.onChoose} />}
      {!readOnly && state === 'chosen' && (
        <Button size="sm" variant="outline" className="option__change-choice" onClick={onChangeChoice}>Change choice</Button>
      )}
    </li>
  );
}

/** A decision: the question, then the options side by side as ruled columns. */
export function OptionsView({ visual, readOnly, marks, selected, onAsk, onChoose }: RendererProps<'options'>) {
  const { spec } = visual;
  const [changing, setChanging] = useState(false);
  const settled = spec.chosen !== undefined && !changing;
  const stateOf = (id: string): OptionColumnProps['state'] => {
    if (!settled) return 'open';
    return id === spec.chosen ? 'chosen' : 'dimmed';
  };
  return (
    <div className="options">
      <h2 className="options__question">{spec.question}</h2>
      {spec.options.length === 0 && <p className="options__empty">No options have been listed yet.</p>}
      <ul className="options__list">
        {spec.options.map((option) => (
          <OptionColumn
            key={option.id} option={option} readOnly={readOnly} state={stateOf(option.id)}
            change={markFor(marks, option.id)} selected={isSelected(selected, 'option', option.id)}
            onChoose={async (note) => {
              const sent = await onChoose(option.id, note);
              if (sent) setChanging(false);
              return sent;
            }}
            onAsk={(anchor) => onAsk({ target: { kind: 'option', id: option.id }, label: option.title, detail: option.summary, kindLabel: 'Option', anchor })}
            onChangeChoice={() => setChanging(true)}
          />
        ))}
      </ul>
    </div>
  );
}
