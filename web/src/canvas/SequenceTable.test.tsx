import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Visual } from '@shared/schema';
import { NO_MARKS } from './change';
import { sequenceFixture } from './fixtures/sequence';
import { tableFixture } from './fixtures/table';
import { wrapLabel } from './sequence-layout';
import { type RendererProps, Stage } from './Stage';
import { filterRows, looksLikeCode } from './TableView';
import { makeVisual } from './test-visuals';

const seqVisual = makeVisual('v_seq', { kind: 'sequence', spec: sequenceFixture });
const tblVisual = makeVisual('v_tbl', { kind: 'table', spec: tableFixture });

function show(visual: Visual, over: Partial<RendererProps> = {}) {
  const onAsk = vi.fn();
  const props = {
    visual, readOnly: false, marks: NO_MARKS, selected: null, onAsk, closeAsk: vi.fn(),
    onEdit: vi.fn(), onChoose: vi.fn(), onApprove: vi.fn(), ...over,
  } as RendererProps;
  render(<Stage {...props} />);
  return { onAsk, user: userEvent.setup() };
}
const step = (id: string) => document.querySelector<SVGGElement>(`[data-step-id="${id}"]`)!;
const row = (id: string) => document.querySelector<HTMLElement>(`[data-row-id="${id}"]`)!;

describe('SequenceView', () => {
  it('draws every participant and step, numbered from 1', () => {
    show(seqVisual);
    for (const p of sequenceFixture.participants) expect(screen.getByText(p.label)).toBeInTheDocument();
    expect(document.querySelectorAll('[data-step-id]')).toHaveLength(12);
    expect(step('st4').querySelector('.seq__num')).toHaveTextContent('4');
    expect(step('st4')).toHaveAttribute('data-kind', 'reply');
    expect(document.querySelectorAll('.seq__life')).toHaveLength(5);
  });

  it('draws a self-call as a loop', () => {
    show(seqVisual);
    expect(step('st3').querySelector('path[data-loop]')).not.toBeNull();
    expect(step('st1').querySelector('path[data-loop]')).toBeNull();
  });

  it('opens the ask popover with a step target on click and on Enter', async () => {
    const { onAsk, user } = show(seqVisual);
    await user.click(step('st2'));
    expect(onAsk.mock.calls[0]![0]).toMatchObject({ target: { kind: 'step', id: 'st2' }, label: 'verify(token)' });
    step('st5').focus();
    await user.keyboard('{Enter}');
    expect(onAsk.mock.calls[1]![0].target).toEqual({ kind: 'step', id: 'st5' });
  });

  it('keeps one tab stop and moves with arrow keys', async () => {
    const { user } = show(seqVisual);
    expect(document.querySelectorAll('[data-step-id][tabindex="0"]')).toHaveLength(1);
    step('st1').focus();
    await user.keyboard('{ArrowDown}');
    expect(step('st2')).toHaveFocus();
  });

  it('truncates a long label to two lines and keeps the full text in a title', () => {
    show(seqVisual);
    const long = step('st5');
    expect(long.querySelectorAll('.seq__label tspan')).toHaveLength(2);
    expect(long.querySelector('title')?.textContent).toContain('create_order(items');
    expect(step('st1').querySelector('title')).toBeNull();
  });

  it('marks added and changed elements', () => {
    show(seqVisual, { marks: { added: new Set(['st1', 'browser']), changed: new Set(['st2']) } });
    expect(step('st1')).toHaveAttribute('data-change', 'added');
    expect(step('st2')).toHaveAttribute('data-change', 'changed');
    expect(document.querySelector('[data-participant-id="browser"]')).toHaveAttribute('data-change', 'added');
  });

  it('shows selection and is inert when read only', async () => {
    const { onAsk, user } = show(seqVisual, { selected: { kind: 'step', id: 'st3' } });
    expect(step('st3')).toHaveAttribute('data-selected');
    document.body.innerHTML = '';
    const ro = show(seqVisual, { readOnly: true });
    await ro.user.click(step('st2'));
    expect(ro.onAsk).not.toHaveBeenCalled();
    expect(step('st2')).not.toHaveAttribute('tabindex');
    expect(onAsk).not.toHaveBeenCalled();
    void user;
  });

  it('wraps to two lines at most', () => {
    const w = wrapLabel('one two three four five six seven eight nine ten', 12);
    expect(w.lines).toHaveLength(2);
    expect(w.truncated).toBe(true);
    expect(w.lines[1]!.endsWith('…')).toBe(true);
    expect(wrapLabel('short', 12)).toEqual({ lines: ['short'], truncated: false });
  });
});

describe('TableView', () => {
  it('renders a real table with every column and cell', () => {
    show(tblVisual);
    expect(screen.getAllByRole('columnheader')).toHaveLength(6);
    expect(document.querySelectorAll('tbody tr')).toHaveLength(14);
    expect(within(row('r2')).getByText('owner_id')).toBeInTheDocument();
    expect(within(row('r2')).getByText('btree')).toBeInTheDocument();
  });

  it('shows a quiet placeholder for an empty cell', () => {
    show(tblVisual);
    expect(row('r3').querySelectorAll('.cell__empty')).toHaveLength(2);
    expect(row('r3').querySelector('.cell__empty')).toHaveTextContent('·');
  });

  it('uses mono for identifier-like cells only', () => {
    show(tblVisual);
    expect(within(row('r2')).getByText('owner_id')).toHaveAttribute('data-code');
    expect(within(row('r2')).getByText('References users.id; cascades on delete.')).not.toHaveAttribute('data-code');
    expect(looksLikeCode('uuid')).toBe(true);
    expect(looksLikeCode('Pending')).toBe(false);
    expect(looksLikeCode('a b_c')).toBe(false);
  });

  it('keeps a long cell clamped, with the text in a title', () => {
    const long = 'word '.repeat(80).trim();
    const visual = makeVisual('v_t2', { kind: 'table', spec: { columns: [{ id: 'a', label: 'A' }], rows: [{ id: 'x', cells: { a: long } }] } });
    show(visual);
    const cell = row('x').querySelector('.cell__text')!;
    expect(cell).toHaveAttribute('title', long);
  });

  it('opens the ask popover with a row target on click, Enter and Space', async () => {
    const { onAsk, user } = show(tblVisual);
    await user.click(row('r4'));
    expect(onAsk.mock.calls[0]![0]).toMatchObject({ target: { kind: 'row', id: 'r4' }, label: 'status' });
    row('r5').focus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onAsk.mock.calls[1]![0].target).toEqual({ kind: 'row', id: 'r5' });
    expect(onAsk).toHaveBeenCalledTimes(3);
  });

  it('puts one row in the tab order and moves with arrows', async () => {
    const { user } = show(tblVisual);
    expect(document.querySelectorAll('tbody tr[tabindex="0"]')).toHaveLength(1);
    row('r1').focus();
    await user.keyboard('{ArrowDown}');
    expect(row('r2')).toHaveFocus();
    expect(row('r2')).toHaveAttribute('tabindex', '0');
    expect(row('r1')).toHaveAttribute('tabindex', '-1');
  });

  it('is inert when read only and marks selection and change', async () => {
    const ro = show(tblVisual, { readOnly: true, selected: { kind: 'row', id: 'r2' }, marks: { added: new Set(['r1']), changed: new Set(['r3']) } });
    await ro.user.click(row('r4'));
    expect(ro.onAsk).not.toHaveBeenCalled();
    expect(row('r4')).not.toHaveAttribute('tabindex');
    expect(row('r2')).toHaveAttribute('data-selected');
    expect(row('r1')).toHaveAttribute('data-change', 'added');
    expect(row('r3')).toHaveAttribute('data-change', 'changed');
  });

  it('offers a filter only above 30 rows and filters by substring across cells', async () => {
    show(tblVisual);
    expect(screen.queryByRole('searchbox')).toBeNull();
    document.body.innerHTML = '';
    const rows = Array.from({ length: 31 }, (_, i) => ({ id: `r${i}`, cells: { a: `item ${i}`, b: i === 7 ? 'special' : 'plain' } }));
    const big = makeVisual('v_big', { kind: 'table', spec: { columns: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], rows } });
    const { user } = show(big);
    await user.type(screen.getByRole('searchbox', { name: 'Filter rows' }), 'SPEC');
    expect(document.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(screen.getByText('1 of 31')).toBeInTheDocument();
    expect(filterRows(rows, 'nothing')).toHaveLength(0);
  });
});
