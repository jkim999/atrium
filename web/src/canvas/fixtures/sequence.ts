import type { SequenceSpec } from '@shared/schema';

/** Synthetic: five participants, twelve steps, a self-call and replies. */
export const sequenceFixture: SequenceSpec = {
  participants: [
    { id: 'browser', label: 'Browser' },
    { id: 'api', label: 'API gateway' },
    { id: 'auth', label: 'Auth service' },
    { id: 'orders', label: 'Orders' },
    { id: 'queue', label: 'Job queue' },
  ],
  steps: [
    { id: 'st1', from: 'browser', to: 'api', label: 'POST /orders', kind: 'sync' },
    { id: 'st2', from: 'api', to: 'auth', label: 'verify(token)', kind: 'sync' },
    { id: 'st3', from: 'auth', to: 'auth', label: 'check signature and expiry', kind: 'sync', note: 'Keys are cached for 5 minutes.' },
    { id: 'st4', from: 'auth', to: 'api', label: 'claims', kind: 'reply' },
    { id: 'st5', from: 'api', to: 'orders', label: 'create_order(items, address, payment_method, coupon_code, gift_note)', kind: 'sync', note: 'Idempotent on the client-supplied order key, so a retried request cannot create a second order.' },
    { id: 'st6', from: 'orders', to: 'orders', label: 'reserve stock', kind: 'sync' },
    { id: 'st7', from: 'orders', to: 'queue', label: 'enqueue(fulfil)', kind: 'async' },
    { id: 'st8', from: 'orders', to: 'api', label: 'order id', kind: 'reply' },
    { id: 'st9', from: 'api', to: 'browser', label: '201 Created', kind: 'reply' },
    { id: 'st10', from: 'queue', to: 'orders', label: 'fulfilled', kind: 'async', note: 'Arrives seconds to minutes later.' },
    { id: 'st11', from: 'orders', to: 'browser', label: 'push: order shipped', kind: 'async' },
    { id: 'st12', from: 'queue', to: 'queue', label: 'retry with backoff', kind: 'sync' },
  ],
};
