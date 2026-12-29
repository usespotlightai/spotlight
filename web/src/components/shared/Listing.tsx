import { Fragment, type ReactNode } from 'react';

import { joinersWithCommaOf } from '@/lib/list-format';

type Listed = { readonly key: string; readonly node: ReactNode };

export function Listing({ items }: { items: readonly Listed[] }) {
  const joiners = joinersWithCommaOf(items.length);

  return (
    <>
      {items.map((item, at) => (
        <Fragment key={item.key}>
          {joiners.before[at]}
          {item.node}
        </Fragment>
      ))}
      {joiners.after}
    </>
  );
}
