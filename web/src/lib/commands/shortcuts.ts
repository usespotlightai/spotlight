import type { Keys } from '@/lib/commands/keys';
import { t } from '@/lib/i18n';
import { keysOf } from '@/lib/one-of';

export const SHORTCUT_GROUPS = [
  { id: 'general', heading: t('shell.shortcuts.general') },
  { id: 'navigation', heading: t('shell.shortcuts.navigation') },
  { id: 'lists', heading: t('shell.shortcuts.lists') },
  { id: 'tasks', heading: t('shell.shortcuts.tasks') },
  { id: 'inbox', heading: t('shell.shortcuts.inbox') },
] as const;

type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number]['id'];

export type Shortcut = {
  readonly title: string;
  readonly group: ShortcutGroup;
  readonly keys: Keys;
  readonly typing?: boolean;
  readonly focused?: boolean;
  readonly inPalette?: boolean;
  readonly onSelection?: boolean;
};

const SHORTCUTS = {
  'palette.open': {
    title: t('shell.shortcuts.openTheCommandPalette'),
    group: 'general',
    keys: ['mod+k'],
    typing: true,
    inPalette: false,
  },
  search: {
    title: t('shell.shortcuts.search'),
    group: 'general',
    keys: ['/'],
    inPalette: false,
  },
  'shortcuts.show': {
    title: t('shell.shortcuts.showKeyboardShortcuts'),
    group: 'general',
    keys: ['?'],
  },
  'sidebar.toggle': {
    title: t('shell.shortcuts.showOrHideTheSidebar'),
    group: 'general',
    keys: ['['],
  },
  'go.inbox': {
    title: t('shell.shortcuts.goToInbox'),
    group: 'navigation',
    keys: ['g', 'i'],
  },
  'go.agent': {
    title: t('shell.shortcuts.goToAgent'),
    group: 'navigation',
    keys: ['g', 'a'],
  },
  'go.runs': {
    title: t('shell.shortcuts.goToRuns'),
    group: 'navigation',
    keys: ['g', 'r'],
  },
  'go.insights': {
    title: t('shell.shortcuts.goToInsights'),
    group: 'navigation',
    keys: ['g', 'n'],
  },
  'go.memory': {
    title: t('shell.shortcuts.goToMemory'),
    group: 'navigation',
    keys: ['g', 'm'],
  },
  'go.lines': {
    title: t('shell.shortcuts.goToALine'),
    group: 'navigation',
    keys: ['g', 'l'],
  },
  'go.settings': {
    title: t('shell.shortcuts.goToSettings'),
    group: 'navigation',
    keys: ['g', 's'],
  },
  'open.line': {
    title: t('shell.shortcuts.openALine'),
    group: 'navigation',
    keys: ['o', 'l'],
  },
  'open.station': {
    title: t('shell.shortcuts.openAStation'),
    group: 'navigation',
    keys: ['o', 's'],
  },
  'open.task': {
    title: t('shell.shortcuts.openATask'),
    group: 'navigation',
    keys: ['o', 't'],
  },
  'list.next': {
    title: t('shell.shortcuts.moveDown'),
    group: 'lists',
    keys: ['j'],
    inPalette: false,
  },
  'list.previous': {
    title: t('shell.shortcuts.moveUp'),
    group: 'lists',
    keys: ['k'],
    inPalette: false,
  },
  'list.open': {
    title: t('shell.shortcuts.openTheFocusedItem'),
    group: 'lists',
    keys: ['enter'],
    focused: true,
  },
  'list.select': {
    title: t('shell.shortcuts.selectTheFocusedItem'),
    group: 'lists',
    keys: ['x'],
    inPalette: false,
  },
  'list.clear': {
    title: t('shell.shortcuts.clearTheSelection'),
    group: 'lists',
    keys: ['escape'],
  },
  'task.create': {
    title: t('shell.shortcuts.createATask'),
    group: 'tasks',
    keys: ['c'],
  },
  'task.station': {
    title: t('shell.shortcuts.moveToAStation'),
    group: 'tasks',
    keys: ['s'],
    onSelection: true,
  },
  'task.backlog': {
    title: t('shell.shortcuts.moveToBacklog'),
    group: 'tasks',
    keys: ['b'],
    onSelection: true,
  },
  'task.complete': {
    title: t('shell.shortcuts.moveToCompleted'),
    group: 'tasks',
    keys: ['d'],
    onSelection: true,
  },
  'task.assign': {
    title: t('shell.shortcuts.assign'),
    group: 'tasks',
    keys: ['a'],
    onSelection: true,
  },
  'task.resume': {
    title: t('shell.shortcuts.resumeTheLine'),
    group: 'tasks',
    keys: ['shift+r'],
    onSelection: true,
  },
  'task.delete': {
    title: t('shell.shortcuts.deleteTheTask'),
    group: 'tasks',
    keys: ['mod+backspace'],
    onSelection: true,
  },
  'inbox.resolve': {
    title: t('shell.shortcuts.resolve'),
    group: 'inbox',
    keys: ['e'],
    onSelection: true,
  },
  'inbox.reply': {
    title: t('shell.shortcuts.reply'),
    group: 'inbox',
    keys: ['r'],
    onSelection: true,
  },
  'approval.approve': {
    title: t('shell.shortcuts.approveTheFocusedCard'),
    group: 'inbox',
    keys: ['mod+enter'],
    typing: true,
    onSelection: true,
  },
} as const satisfies Record<string, Shortcut>;

export type ShortcutId = keyof typeof SHORTCUTS;

export const shortcutOf = (id: ShortcutId): Shortcut => SHORTCUTS[id];

export const SHORTCUT_IDS: ShortcutId[] = keysOf(SHORTCUTS);

export type DesktopShortcut = {
  readonly title: string;
  readonly keys: Keys;
};

export const DESKTOP_SHORTCUTS: readonly DesktopShortcut[] = [
  { title: t('shell.shortcuts.newTab'), keys: ['mod+t'] },
  { title: t('shell.shortcuts.newWindow'), keys: ['mod+n'] },
  { title: t('shell.shortcuts.closeTheTab'), keys: ['mod+w'] },
  { title: t('shell.shortcuts.showTheNextTab'), keys: ['ctrl+tab'] },
  { title: t('shell.shortcuts.showThePreviousTab'), keys: ['ctrl+shift+tab'] },
  { title: t('shell.shortcuts.showTab1To8'), keys: ['mod+1–8'] },
  { title: t('shell.shortcuts.showTheLastTab'), keys: ['mod+9'] },
  { title: t('shell.shortcuts.goBack'), keys: ['mod+['] },
  { title: t('shell.shortcuts.goForward'), keys: ['mod+]'] },
  { title: t('shell.shortcuts.openSettings'), keys: ['mod+,'] },
];

export const DESKTOP_CHORDS = [
  'mod+t',
  'mod+n',
  'mod+w',
  'mod+shift+[',
  'mod+shift+]',
  'mod+[',
  'mod+]',
  'mod+,',
  ...Array.from({ length: 9 }, (_, at) => `mod+${at + 1}`),
];
