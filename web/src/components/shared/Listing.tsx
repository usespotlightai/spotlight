import { Fragment, type ReactNode } from 'react';

const joinerBefore = (at: number, count: number): string => {
  if (at === 0) {
    return '';
  }

  if (at < count - 1) {
    return ', ';
  }

  return count === 2 ? ' and ' : ', and ';
};

type Listed = { readonly key: string; readonly node: ReactNode };

export function Listing({ items }: { items: readonly Listed[] }) {
  return (
    <>
      {items.map((item, at) => (
        <Fragment key={item.key}>
          {joinerBefore(at, items.length)}
          {item.node}
        </Fragment>
      ))}
    </>
  );
}
