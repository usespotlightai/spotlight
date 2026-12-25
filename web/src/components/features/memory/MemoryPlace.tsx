import { useState } from 'react';

import { MemoryPlaceNode } from '@/components/features/memory/MemoryPlaceNode';
import { t } from '@/lib/i18n';
import type { PlaceNode } from '@/lib/memory';

const textOf = (node: PlaceNode): string =>
  `${node.joinedBy ?? ''}${node.label}${node.children.map(textOf).join('')}`;

type MemoryPlaceProps = {
  tree: PlaceNode;
  open: boolean;
};

export function MemoryPlace({ tree, open }: MemoryPlaceProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setCollapsed((was) => {
      const next = new Set(was);

      if (!next.delete(key)) {
        next.add(key);
      }

      return next;
    });

  return (
    <ul
      aria-label={t('memory.memoryPlace.whereItApplies')}
      title={textOf(tree)}
      className="flex min-w-0 flex-col text-muted-foreground text-sm leading-5 group-data-clamped/row:flex-row group-data-clamped/row:items-center group-data-clamped/row:overflow-hidden group-data-clamped/row:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] group-data-closing/row:overflow-x-clip group-data-closing/row:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] group-data-transitioning/row:overflow-x-clip group-data-transitioning/row:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)]"
    >
      <MemoryPlaceNode
        node={tree}
        at={tree.label}
        root
        last
        open={open}
        collapsed={collapsed}
        onToggle={toggle}
      />
    </ul>
  );
}
