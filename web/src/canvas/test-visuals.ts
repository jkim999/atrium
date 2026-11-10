import type { DiagramSpec, OptionsSpec, PlanSpec, Visual } from '@shared/schema';

/** Synthetic visuals for canvas tests and the browser check. Never real session data. */
export const SESSION_ID = '00000000-0000-4000-8000-00000000c001';

export const diagramSpec: DiagramSpec = {
  direction: 'LR',
  nodes: [
    { id: 'web', label: 'Web client', kind: 'client' },
    { id: 'gateway', label: 'Gateway', kind: 'service', detail: 'Terminates TLS and routes requests.', group: 'core' },
    { id: 'db', label: 'DB', kind: 'store', group: 'core' },
  ],
  edges: [
    { id: 'web->gateway', from: 'web', to: 'gateway', kind: 'call', label: 'HTTPS' },
    { id: 'gateway->db', from: 'gateway', to: 'db', kind: 'data' },
  ],
  groups: [{ id: 'core', label: 'Core' }],
};

export const planSpec: PlanSpec = {
  phases: [
    {
      id: 'p1', title: 'Foundation',
      steps: [
        { id: 's1', title: 'Write the schema', status: 'done' },
        { id: 's2', title: 'Build the store', status: 'doing', detail: 'Atomic writes, one file per session.' },
      ],
    },
    { id: 'p2', title: 'Surface', steps: [{ id: 's3', title: 'Draw the panel', status: 'todo' }] },
  ],
};

export const optionsSpec: OptionsSpec = {
  question: 'Where should the queue live?',
  options: [
    { id: 'redis', title: 'Redis', summary: 'A list in the cache we already run.', pros: ['No new service'], cons: ['Loses jobs on restart'], recommended: true },
    { id: 'pg', title: 'Postgres', summary: 'A jobs table with SKIP LOCKED.', pros: ['Durable'], cons: ['More load on the database'] },
  ],
};

type Kinded = Pick<Visual, 'kind' | 'spec'>;

export function makeVisual(id: string, kinded: Kinded, partial: Partial<Visual> = {}): Visual {
  return {
    id, sessionId: SESSION_ID, title: `Visual ${id}`, revision: 1, origin: 'agent',
    createdAt: 1_000, updatedAt: 2_000,
    ...kinded, agentSpec: kinded.spec, ...partial,
  } as Visual;
}

export const diagramVisual = (partial: Partial<Visual> = {}): Visual =>
  makeVisual('v_diagram', { kind: 'diagram', spec: diagramSpec }, { title: 'Auth flow', ...partial });
export const planVisual = (partial: Partial<Visual> = {}): Visual =>
  makeVisual('v_plan', { kind: 'plan', spec: planSpec }, { title: 'Build plan', ...partial });
export const optionsVisual = (partial: Partial<Visual> = {}): Visual =>
  makeVisual('v_options', { kind: 'options', spec: optionsSpec }, { title: 'Queue choice', ...partial });
