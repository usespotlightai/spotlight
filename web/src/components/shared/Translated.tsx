import type { ReactElement } from 'react';
import { Trans } from 'react-i18next';

import {
  i18n,
  type MessageKey,
  type MessageValues,
  type ValuesOf,
} from '@/lib/i18n';

type TranslatedProps<Key extends MessageKey> = {
  message: Key;
  // The elements in the message by tag name: <station>…</station> takes the element `station`.
  // A name of an HTML element without content, such as link, does not work.
  parts: Readonly<Record<string, ReactElement>>;
} & (undefined extends ValuesOf<Key>[0]
  ? { values?: ValuesOf<Key>[0] }
  : { values: ValuesOf<Key>[0] });

// A message with elements in it. Use t for a message that is only text.
export function Translated<Key extends MessageKey>({
  message,
  parts,
  values,
}: TranslatedProps<Key>) {
  const given: MessageValues | undefined = values;
  const key: string = message;

  return (
    <Trans
      i18n={i18n}
      i18nKey={key}
      components={parts}
      values={given}
      // A value is text, so a tag in it must stay text.
      tOptions={{ interpolation: { escapeValue: true } }}
      count={typeof given?.count === 'number' ? given.count : undefined}
    />
  );
}
