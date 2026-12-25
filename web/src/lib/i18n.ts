import { createInstance } from 'i18next';

import en from '@/locales/en';

type Messages = typeof en;

type PathsOf<Tree> = {
  [Key in keyof Tree & string]: Tree[Key] extends string
    ? Key
    : `${Key}.${PathsOf<Tree[Key]>}`;
}[keyof Tree & string];

type Path = PathsOf<Messages>;

type PluralKey = Path extends infer Each
  ? Each extends `${infer Key}_other`
    ? Key
    : never
  : never;

type SingleKey = Exclude<Path, `${PluralKey}_${Intl.LDMLPluralRule}`>;

export type MessageKey = SingleKey | PluralKey;

export type MessageValues = Readonly<Record<string, string | number>>;

export type ValuesOf<Key extends MessageKey> = Key extends PluralKey
  ? [values: MessageValues & { readonly count: number }]
  : [values?: MessageValues & { readonly count?: never }];

export const LANGUAGE: string = 'en';

// Without this, a message that lacks a value shows a gap and nobody notices.
const refuseMissingValue = (message: string): never => {
  throw new Error(`The message "${message}" lacks one of its values.`);
};

export const i18n = createInstance();

// The messages are in the bundle, so this is ready at once and a module can call t while it loads.
void i18n.init({
  lng: LANGUAGE,
  fallbackLng: 'en',
  initAsync: false,
  resources: { en: { translation: en } },
  // React escapes what it renders.
  interpolation: { escapeValue: false },
  missingInterpolationHandler: import.meta.env.DEV
    ? refuseMissingValue
    : undefined,
});

export const t = <Key extends MessageKey>(
  key: Key,
  ...[values = {}]: ValuesOf<Key>
): string => {
  const path: string = key;
  const options: MessageValues = values;

  return i18n.t(path, options);
};
