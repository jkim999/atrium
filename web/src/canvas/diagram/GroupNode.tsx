import type { Node, NodeProps } from '@xyflow/react';

export type RegionData = { label: string };
export type RegionNodeType = Node<RegionData, 'region'>;

/** A group: a hairline-ruled region behind its plates, named by a small tab on its top-left corner. */
export function GroupNode({ data }: NodeProps<RegionNodeType>) {
  return (
    <div className="region" data-group-label={data.label}>
      <span className="region__tab truncate" title={data.label}>{data.label}</span>
    </div>
  );
}
