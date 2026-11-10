import {
  ArrowLeftRight, Box, Braces, Database, FileText, Globe, Layers, ListChecks, type LucideIcon, Monitor,
  Scale, StickyNote, Table2, User, Workflow,
} from 'lucide-react';
import type { NodeKind, VisualKind } from '@shared/schema';

export const VISUAL_KIND: Record<VisualKind, { label: string; Icon: LucideIcon }> = {
  diagram: { label: 'Diagram', Icon: Workflow },
  plan: { label: 'Plan', Icon: ListChecks },
  options: { label: 'Options', Icon: Scale },
  sequence: { label: 'Sequence', Icon: ArrowLeftRight },
  table: { label: 'Table', Icon: Table2 },
};

export const NODE_KIND: Record<NodeKind, { label: string; Icon: LucideIcon }> = {
  service: { label: 'Service', Icon: Box },
  store: { label: 'Store', Icon: Database },
  queue: { label: 'Queue', Icon: Layers },
  client: { label: 'Client', Icon: Monitor },
  external: { label: 'External', Icon: Globe },
  actor: { label: 'Actor', Icon: User },
  file: { label: 'File', Icon: FileText },
  function: { label: 'Function', Icon: Braces },
  note: { label: 'Note', Icon: StickyNote },
};
