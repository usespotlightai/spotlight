import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

export type Chord = string;

export type Keys = readonly Chord[];

export const SEQUENCE_MS = 1000;

const NAMED_KEYS: Partial<Record<string, string>> = {
  Escape: 'escape',
  Enter: 'enter',
  Backspace: 'backspace',
  Delete: 'delete',
  Tab: 'tab',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ' ': 'space',
};

const LETTER = /^[a-z]$/;

export const chordOf = (event: KeyboardEvent): Chord | null => {
  const named = NAMED_KEYS[event.key];
  const key =
    named ?? (event.key.length === 1 ? event.key.toLowerCase() : null);

  if (!nonEmpty(key)) {
    return null;
  }

  const isNamed = nonEmpty(named);

  const altGraph =
    event.getModifierState('AltGraph') ||
    (event.ctrlKey &&
      event.altKey &&
      !event.metaKey &&
      !isNamed &&
      !LETTER.test(key));

  return [
    (event.metaKey || (event.ctrlKey && !altGraph)) && 'mod',
    event.altKey && !altGraph && 'alt',
    event.shiftKey && (isNamed || LETTER.test(key)) && 'shift',
    key,
  ]
    .filter(Boolean)
    .join('+');
};

export const startsWith = (keys: Keys, pressed: Keys): boolean =>
  pressed.length <= keys.length &&
  pressed.every((chord, at) => keys[at] === chord);

export const onMac = (): boolean =>
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(navigator.userAgent);

const MAC_CAPS: Partial<Record<string, string>> = {
  mod: '⌘',
  alt: '⌥',
  shift: '⇧',
  backspace: '⌫',
};

const OTHER_CAPS: Partial<Record<string, string>> = {
  mod: t('shell.keys.ctrl'),
  alt: t('shell.keys.alt'),
  shift: t('shell.keys.shift'),
  backspace: t('shell.keys.backspace'),
};

const SHARED_CAPS: Partial<Record<string, string>> = {
  ctrl: t('shell.keys.ctrl'),
  enter: t('shell.keys.enter'),
  escape: t('shell.keys.esc'),
  delete: t('shell.keys.del'),
  tab: t('shell.keys.tab'),
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  space: t('shell.keys.space'),
};

const capOf = (part: string, mac: boolean): string =>
  (mac ? MAC_CAPS : OTHER_CAPS)[part] ??
  SHARED_CAPS[part] ??
  part.toUpperCase();

export const capsOf = (chord: Chord, mac: boolean): string[] =>
  chord.split('+').map((part) => capOf(part, mac));

const MAC_NAMES: Partial<Record<string, string>> = {
  mod: t('shell.keys.command'),
  alt: t('shell.keys.option'),
};

const OTHER_NAMES: Partial<Record<string, string>> = {
  mod: t('shell.keys.control'),
  alt: t('shell.keys.alt'),
};

const SHARED_NAMES: Partial<Record<string, string>> = {
  ctrl: t('shell.keys.control'),
  shift: t('shell.keys.shift'),
  enter: t('shell.keys.enter'),
  escape: t('shell.keys.escape'),
  backspace: t('shell.keys.backspace'),
  delete: t('shell.keys.delete'),
  tab: t('shell.keys.tab'),
  up: t('shell.keys.upArrow'),
  down: t('shell.keys.downArrow'),
  left: t('shell.keys.leftArrow'),
  right: t('shell.keys.rightArrow'),
  space: t('shell.keys.space'),
  '/': t('shell.keys.slash'),
  '?': t('shell.keys.questionMark'),
  '[': t('shell.keys.leftBracket'),
  ']': t('shell.keys.rightBracket'),
  ',': t('shell.keys.comma'),
};

const nameOf = (part: string, mac: boolean): string =>
  (mac ? MAC_NAMES : OTHER_NAMES)[part] ??
  SHARED_NAMES[part] ??
  part.toUpperCase();

export const spokenOf = (keys: Keys, mac: boolean): string =>
  keys
    .map((chord) =>
      chord
        .split('+')
        .map((part) => nameOf(part, mac))
        .join(' '),
    )
    .reduce((first, next) => t('shell.keys.chordSequence', { first, next }));
