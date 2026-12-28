import type { ReactNode } from 'react';

import { PersonAvatar } from '@/components/shared/avatar/PersonAvatar';

type Person = {
  readonly name: string;
  readonly image: string | null;
};

type AvatarStackProps = {
  people: readonly Person[];
  // Shown before the people, such as the logo of where they wrote.
  children?: ReactNode;
};

/** The avatars of people whose names are beside them. */
export function AvatarStack({ people, children }: AvatarStackProps) {
  return (
    <span aria-hidden className="flex shrink-0 -space-x-1.5">
      {children}
      {people.map((person, at) => (
        <PersonAvatar
          // oxlint-disable-next-line react/no-array-index-key -- two people can share a name, and the order does not change while shown
          key={at}
          person={person}
          className="data-[size=sm]:size-[22px]"
        />
      ))}
    </span>
  );
}
