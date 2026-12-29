import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const PATTERN_STATES = [
  'watching',
  'surfaced',
  'filed',
  'fixing',
  'resolved',
  'dismissed',
] as const;

export type PatternState = (typeof PATTERN_STATES)[number];

export const PATTERN_LIFECYCLE = lifecycle(
  {
    name: 'pattern',
    states: PATTERN_STATES,
    initial: ['watching'],
    transitions: {
      surface: { from: ['watching'], to: 'surfaced' },
      hold: { from: ['surfaced'], to: 'watching' },
      dismiss: { from: ['surfaced'], to: 'dismissed' },
      dismissSettling: { from: ['fixing'], to: 'dismissed' },
      keep: { from: ['watching', 'surfaced', 'fixing'], to: 'dismissed' },
      comeBack: { from: ['dismissed'], to: 'surfaced' },
      fileToTask: { from: ['surfaced'], to: 'filed' },
      fileToFix: { from: ['surfaced'], to: 'fixing' },
      merge: { from: ['filed', 'dismissed'], to: 'fixing' },
      abandon: { from: ['filed'], to: 'dismissed' },
      endSearch: { from: ['fixing'], to: 'surfaced' },
      resumeSearch: { from: ['surfaced'], to: 'fixing' },
      followOutsideChange: { from: ['surfaced'], to: 'fixing' },
      endOutsideChange: { from: ['fixing'], to: 'surfaced' },
      findUnapplied: { from: ['fixing'], to: 'surfaced' },
      resolve: { from: ['fixing'], to: 'resolved' },
      reopen: { from: ['fixing', 'resolved'], to: 'surfaced' },
      revert: {
        from: ['filed', 'fixing', 'resolved', 'dismissed'],
        to: 'surfaced',
      },
      landAgain: { from: ['surfaced', 'fixing', 'resolved'], to: 'fixing' },
      handBack: { from: ['filed'], to: 'surfaced' },
    },
  },
  ({ event, from }) => new InvalidPatternError(`cannot ${event} while ${from}`),
);

export type PatternSurfacing =
  | 'surface'
  | 'comeBack'
  | 'endSearch'
  | 'findUnapplied'
  | 'reopen'
  | 'revert'
  | 'handBack';

export type PatternDismissing =
  | 'dismiss'
  | 'dismissSettling'
  | 'keep'
  | 'abandon';
