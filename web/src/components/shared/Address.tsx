import { Fragment } from 'react';

// A long address goes on in the next line after a dot or a slash, so that its parts stay readable.
export function Address({ children }: { children: string }) {
  return (
    <span className="min-w-0 wrap-anywhere">
      {children.split(/(?<=[./])(?![./])/).map((part, at, parts) => (
        <Fragment key={parts.slice(0, at + 1).join('')}>
          {part}
          <wbr />
        </Fragment>
      ))}
    </span>
  );
}
