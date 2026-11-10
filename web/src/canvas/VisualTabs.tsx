import { TriangleAlert } from 'lucide-react';
import type { Visual } from '@shared/schema';
import { type TabItem, Tabs } from '../ui/Tabs';
import { VISUAL_KIND } from './kinds';

export type VisualTabsProps = {
  tabsId: string;
  visuals: readonly Visual[];
  unreadable: readonly { id: string }[];
  unviewed: ReadonlySet<string>;
  selectedId: string;
  onSelect: (id: string) => void;
};

function visualTab(visual: Visual, unviewed: boolean): TabItem {
  const { Icon, label } = VISUAL_KIND[visual.kind];
  return {
    id: visual.id,
    label: (
      <>
        <Icon size={14} aria-hidden="true" />
        <span className="visually-hidden">{label}: </span>
        <span className="canvas-tab__title truncate">{visual.title}</span>
      </>
    ),
    badge: unviewed
      ? <span className="canvas-tab__dot" data-unviewed=""><span className="visually-hidden">, updated since you looked</span></span>
      : undefined,
  };
}

/** The strip of visuals: kind glyph and title, with a dot on any Claude changed since it was viewed. */
export function VisualTabs({ tabsId, visuals, unreadable, unviewed, selectedId, onSelect }: VisualTabsProps) {
  const tabs: TabItem[] = [
    ...visuals.map((v) => visualTab(v, unviewed.has(v.id))),
    ...unreadable.map((u) => ({
      id: u.id,
      label: (
        <>
          <TriangleAlert size={14} aria-hidden="true" />
          <span className="canvas-tab__title truncate">Unreadable</span>
        </>
      ),
    })),
  ];
  return <Tabs id={tabsId} label="Visuals" size="sm" className="canvas-tabs" tabs={tabs} value={selectedId} onChange={onSelect} />;
}
