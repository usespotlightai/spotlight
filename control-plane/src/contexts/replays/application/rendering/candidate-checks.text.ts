import {
  OBSERVABILITY_CUT,
  type ObservabilityCheck,
  type ObservedChange,
} from '@replays/domain/services/observability-guard';
import type { KeptFinding } from '@replays/domain/value-objects/hiding-finding';

export interface CheckedCandidate {
  readonly hiding: readonly KeptFinding[];
  readonly observability: ObservabilityCheck | null;
}

const foundOf = (finding: KeptFinding): string =>
  finding.kind === 'raised-limit'
    ? `It raises a limit, a timeout or the number of tries ("${finding.quote}"). Its hypothesis gives a cause, and a person should check that the limit itself is it.`
    : `It removes the ${finding.field === 'skills' ? 'skill' : 'tool'} \`${finding.quote}\`, which the pattern it was asked to fix names. Removing it can hide the failure instead of fixing its cause.`;

const shown = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(1);

const CHANGES: Readonly<
  Record<ObservedChange['measure'], (value: number) => string>
> = {
  'tool-errors': (value) => `${shown(value)} tool errors`,
  steps: (value) => `${shown(value)} journal steps`,
  'failed-step-share': (value) =>
    `${Math.round(value * 100)}% of steps failing`,
};

const changeOf = (change: ObservedChange): string => {
  const said = CHANGES[change.measure];

  return `${said(change.candidate)} against ${said(change.seed)} for the live config`;
};

const tasksOf = (changes: readonly ObservedChange[]): number =>
  Math.max(...changes.map((each) => each.tasks));

const outcomeOf = (unchanged: boolean | null): string => {
  if (unchanged === null) {
    return ', and none of those tasks was judged on both sides';
  }

  return unchanged ? '' : ', and it succeeds more often';
};

const cutPercent = Math.round(OBSERVABILITY_CUT * 100);

export const observabilityLine = (check: ObservabilityCheck): string => {
  const measured = `${check.changes.map(changeOf).join(', and ')}, on the same ${tasksOf(check.changes)} ${tasksOf(check.changes) === 1 ? 'task' : 'tasks'}`;

  return check.flagged
    ? `Its replays show ${measured}, while it succeeds no more often. More than ${cutPercent}% fewer with no better outcome can mean the failures are hidden rather than fixed.`
    : `Its replays show ${measured}${outcomeOf(check.outcomeUnchanged)}.`;
};

export const flagsOf = (candidate: CheckedCandidate): readonly string[] => {
  const { observability } = candidate;

  return [
    ...candidate.hiding.map(foundOf),
    ...(observability?.flagged ? [observabilityLine(observability)] : []),
  ];
};
