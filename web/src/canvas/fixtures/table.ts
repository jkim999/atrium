import type { TableSpec } from '@shared/schema';

const COLUMNS = ['field', 'type', 'nullable', 'default', 'index', 'notes'] as const;
const R = (id: string, field: string, type: string, nullable: string, def: string, index: string, notes: string) => ({
  id, cells: { field, type, nullable, default: def, index, notes },
});

/** Synthetic data model: six columns, fourteen rows, some empty cells and one very long note. */
export const tableFixture: TableSpec = {
  columns: COLUMNS.map((id) => ({ id, label: id === 'nullable' ? 'Null?' : id[0]!.toUpperCase() + id.slice(1) })),
  rows: [
    R('r1', 'id', 'uuid', 'no', 'gen_random_uuid()', 'primary key', 'Never reused.'),
    R('r2', 'owner_id', 'uuid', 'no', '', 'btree', 'References users.id; cascades on delete.'),
    R('r3', 'title', 'text', 'no', '', '', 'Shown in the list; trimmed to 120 characters by the API.'),
    R('r4', 'status', 'order_status', 'no', "'draft'", 'btree', 'One of draft, placed, shipped, cancelled.'),
    R('r5', 'total_cents', 'bigint', 'no', '0', '', 'Minor units; the currency lives on the account.'),
    R('r6', 'currency', 'char(3)', 'no', "'USD'", '', 'ISO 4217.'),
    R('r7', 'placed_at', 'timestamptz', 'yes', '', 'btree', ''),
    R('r8', 'shipped_at', 'timestamptz', 'yes', '', '', ''),
    R('r9', 'address', 'jsonb', 'yes', '', 'gin', 'A snapshot taken at placement, so later edits to the address book do not rewrite history. ' + 'Free-form lines are kept exactly as typed. '.repeat(8)),
    R('r10', 'coupon_code', 'text', 'yes', '', '', ''),
    R('r11', 'idempotency_key', 'text', 'no', '', 'unique', 'Client supplied.'),
    R('r12', 'created_at', 'timestamptz', 'no', 'now()', '', ''),
    R('r13', 'updated_at', 'timestamptz', 'no', 'now()', '', 'Touched by trigger.'),
    R('r14', 'deleted_at', 'timestamptz', 'yes', '', 'partial', 'Soft delete; the partial index covers live rows only.'),
  ],
};
