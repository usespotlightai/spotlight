import type {
  HoldEnd,
  TaskHoldResponseDto,
  LineResponseDto,
  StationResponseDto,
  HoldVerdict,
} from '@/lib/api';
import { chatPath } from '@/lib/chat';
import { t } from '@/lib/i18n';
import type { Note } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { runPath } from '@/lib/run';
import { since } from '@/lib/since';
import type { Task } from '@/lib/task';

type Choice<T> = {
  readonly value: T;
  readonly label: string;
  readonly description: string;
};

export const HOLD_VERDICTS: readonly Choice<HoldVerdict>[] = [
  {
    value: 'not-right',
    label: t('hold.hold.notRight'),
    description: t('hold.hold.notRightDescription'),
  },
  {
    value: 'exploring',
    label: t('hold.hold.exploring'),
    description: t('hold.hold.exploringDescription'),
  },
];

export const moveOnTargets = (
  stations: readonly StationResponseDto[],
  station: StationResponseDto,
): StationResponseDto[] => {
  const next = new Set(station.passesTo);

  return stations.filter((each) => Boolean(each.harness) && next.has(each.id));
};

export const nextOf = (
  moveOn: readonly StationResponseDto[],
  station: StationResponseDto,
): StationResponseDto | undefined =>
  moveOn.find((each) => each.position > station.position) ?? moveOn[0];

export const holdPathOf = (
  slug: string,
  teamId: string,
  hold: TaskHoldResponseDto,
): string | undefined =>
  nonEmpty(hold.chatId)
    ? chatPath(slug, teamId, hold.chatId)
    : nonEmpty(hold.runId)
      ? runPath(slug, teamId, hold.runId)
      : undefined;

export const heldUntilResumed = (
  hold: TaskHoldResponseDto,
  viewerId: string | undefined,
): string => {
  const mine = hold.by.id === viewerId;
  const { name } = hold.by;
  const startedAt = since(hold.startedAt);

  if (nonEmpty(hold.chatId)) {
    return mine
      ? t('hold.hold.heldByYourChat', { startedAt })
      : t('hold.hold.heldByChat', { name, startedAt });
  }

  return mine
    ? t('hold.hold.heldByYou', { startedAt })
    : t('hold.hold.heldBy', { name, startedAt });
};

export const lockedHold = (
  hold: TaskHoldResponseDto | null | undefined,
): TaskHoldResponseDto | null => (hold && !hold.viewerEnds ? hold : null);

export const heldBecause = (verdict: HoldVerdict): string =>
  verdict === 'exploring'
    ? t('hold.hold.heldExploring')
    : t('hold.hold.heldNotRight');

export const resumedTo = (
  next: HoldEnd,
  station: StationResponseDto,
  to: StationResponseDto | undefined,
  held: StationResponseDto | null,
): string => {
  if (
    next === 'finish' ||
    (next === 'continue' && held?.kind === 'completed')
  ) {
    return t('hold.hold.resumed.finish');
  }
  if (next === 'move-on' && to) {
    return t('hold.hold.resumed.moveOn', { name: to.name });
  }
  return t('hold.hold.resumed.continue', { name: station.name });
};

export const resumeNotePrompt = (
  next: HoldEnd,
  station: StationResponseDto,
  to: StationResponseDto | undefined,
  held: StationResponseDto | null,
): string => {
  if (
    next === 'finish' ||
    (next === 'continue' && held?.kind === 'completed')
  ) {
    return t('hold.hold.notePlaceholder.finish');
  }
  if (next === 'move-on' && to) {
    return t('hold.hold.notePlaceholder.moveOn', { name: to.name });
  }
  return t('hold.hold.notePlaceholder.continue', { name: station.name });
};

export const resumeAction = (next: HoldEnd): string => {
  if (next === 'move-on') {
    return t('hold.hold.moveOn');
  }
  if (next === 'finish') {
    return t('hold.hold.finish');
  }
  return t('hold.hold.resume');
};

export const heldMoveOf = (
  line: LineResponseDto | undefined,
  task: Task,
): StationResponseDto | null =>
  line?.stations.find((each) => each.id === task.hold?.heldMoveTo) ?? null;

const givenBack = (
  station: StationResponseDto,
  held: StationResponseDto | null,
): Choice<HoldEnd> => {
  if (held?.kind === 'completed') {
    return {
      value: 'continue',
      label: t('hold.hold.resumeLine'),
      description: t('hold.hold.resumeThenFinishDescription'),
    };
  }

  return {
    value: 'continue',
    label: t('hold.hold.resumeAt', { name: station.name }),
    description: held
      ? t('hold.hold.resumeThenMoveDescription', { name: held.name })
      : t('hold.hold.resumeAtDescription'),
  };
};

export const resumeChoices = (
  station: StationResponseDto,
  moveOn: readonly StationResponseDto[],
  held: StationResponseDto | null,
): Choice<HoldEnd>[] => [
  givenBack(station, held),
  ...(moveOn.length > 0
    ? [
        {
          value: 'move-on' as const,
          label:
            moveOn.length === 1
              ? t('hold.hold.moveOnTo', { name: moveOn[0]?.name })
              : t('hold.hold.moveOn'),
          description: t('hold.hold.moveOnDescription'),
        },
      ]
    : []),
  ...(held?.kind === 'completed'
    ? []
    : [
        {
          value: 'finish' as const,
          label: t('hold.hold.finish'),
          description: t('hold.hold.finishDescription'),
        },
      ]),
];

export const marksHold = (note: Note): boolean =>
  note.form === 'held' || note.form === 'resumed';
