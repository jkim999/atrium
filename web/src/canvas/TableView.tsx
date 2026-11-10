import { Search } from 'lucide-react';
import { type KeyboardEvent, useMemo, useState } from 'react';
import type { TableSpec } from '@shared/schema';
import { type ChangeKind, markFor } from './change';
import { useRoving } from './roving';
import { type RendererProps, isSelected } from './Stage';
import './table.css';

type Row = TableSpec['rows'][number];
const FILTER_FROM = 30;
const LONG_CELL = 90;
const CHANGE_TEXT: Record<ChangeKind, string> = { added: 'Added in this revision', changed: 'Changed in this revision' };

/** Identifier-looking text (a name, a type, a path) reads better in mono. */
export function looksLikeCode(text: string): boolean {
  if (!text || /\s/.test(text)) return false;
  if (/[_.(<]/.test(text)) return true;
  return text.length <= 24 && /^[a-z][A-Za-z0-9]*$/.test(text);
}

export function filterRows(rows: readonly Row[], query: string): Row[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...rows];
  return rows.filter((row) => Object.values(row.cells).some((cell) => cell.toLowerCase().includes(q)));
}

function Cell({ text }: { text: string }) {
  if (!text) {
    return <span className="cell__empty"><span aria-hidden="true">·</span><span className="visually-hidden">empty</span></span>;
  }
  return (
    <span className="cell__text" data-code={looksLikeCode(text) || undefined} title={text.length > LONG_CELL ? text : undefined}>
      {text}
    </span>
  );
}

type BodyRowProps = {
  row: Row; columns: TableSpec['columns']; readOnly: boolean; selected: boolean; change?: ChangeKind;
  item: object; onOpen: (el: Element) => void;
};

function BodyRow({ row, columns, readOnly, selected, change, item, onOpen }: BodyRowProps) {
  const interactive = readOnly ? {} : {
    ...item, 'aria-haspopup': 'dialog' as const,
    onClick: (e: { currentTarget: Element }) => onOpen(e.currentTarget),
    onKeyDown: (e: KeyboardEvent<HTMLTableRowElement>) => {
      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(e.currentTarget); }
    },
  };
  return (
    <tr
      className="tbl__row" data-row-id={row.id} data-change={change} data-selected={selected || undefined}
      data-interactive={!readOnly || undefined} {...interactive}
    >
      {columns.map((col, i) => {
        const cell = <Cell text={row.cells[col.id] ?? ''} />;
        const mark = i === 0 && change && (
          <>
            <span className="tbl__dot" aria-hidden="true" />
            <span className="visually-hidden">{CHANGE_TEXT[change]}</span>
          </>
        );
        return i === 0
          ? <th key={col.id} scope="row" className="tbl__cell tbl__cell--first">{mark}{cell}</th>
          : <td key={col.id} className="tbl__cell">{cell}</td>;
      })}
    </tr>
  );
}

/** Entities, fields and comparison matrices as a real table. */
export function TableView({ visual, readOnly, marks, selected, onAsk }: RendererProps<'table'>) {
  const { columns, rows } = visual.spec;
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterRows(rows, query), [rows, query]);
  const roving = useRoving<HTMLTableElement>(shown.map((r) => r.id));
  if (columns.length === 0) return <p className="tbl__empty">This table has no columns yet.</p>;
  const open = (row: Row, anchor: Element) => {
    const first = row.cells[columns[0]!.id] || row.id;
    onAsk({
      target: { kind: 'row', id: row.id }, label: first, kindLabel: 'Row', anchor,
      detail: columns.slice(1).filter((c) => row.cells[c.id]).map((c) => `${c.label}: ${row.cells[c.id]}`).join(' · ') || undefined,
    });
  };
  return (
    <div className="tbl" data-readonly={readOnly || undefined}>
      {rows.length > FILTER_FROM && (
        <div className="tbl__filter">
          <Search size={14} aria-hidden="true" />
          <input
            className="canvas-input" type="search" aria-label="Filter rows" placeholder="Filter rows"
            value={query} onChange={(e) => setQuery(e.target.value)}
          />
          <span className="tbl__count num" aria-live="polite">{shown.length} of {rows.length}</span>
        </div>
      )}
      <div className="tbl__scroll">
        <table className="tbl__table" onKeyDown={roving.onKeyDown}>
          <thead>
            <tr>
              {columns.map((col, i) => (
                <th key={col.id} scope="col" className={i === 0 ? 'tbl__head tbl__cell--first' : 'tbl__head'} data-column-id={col.id} data-change={markFor(marks, col.id)}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <BodyRow
                key={row.id} row={row} columns={columns} readOnly={readOnly}
                change={markFor(marks, row.id)} selected={isSelected(selected, 'row', row.id)}
                item={roving.item(row.id)} onOpen={(el) => open(row, el)}
              />
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className="tbl__empty">No rows yet.</p>}
        {rows.length > 0 && shown.length === 0 && <p className="tbl__empty">No rows match.</p>}
      </div>
    </div>
  );
}
