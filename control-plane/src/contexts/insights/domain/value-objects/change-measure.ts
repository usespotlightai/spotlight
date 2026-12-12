export const FIRST_CHANGE_MEASURES = [
  'follow-ups-per-run',
  'sent-back-or-held-rate',
  'cost-per-successful-run',
] as const;

export const CHANGE_MEASURES = [
  ...FIRST_CHANGE_MEASURES,
  'asked-a-person-rate',
  'run-time',
] as const;

export type ChangeMeasure = (typeof CHANGE_MEASURES)[number];

export const CHANGE_VERDICTS = [
  'better',
  'worse',
  'no-clear-difference',
] as const;

export type ChangeVerdict = (typeof CHANGE_VERDICTS)[number];

export const OUTCOME_BASELINES = [
  'previous-config',
  'restored-config',
] as const;

export type OutcomeBaseline = (typeof OUTCOME_BASELINES)[number];

export const UNCOMPARED_CAUSES = [
  'few-runs-before',
  'few-runs-after',
  'mixed-currencies',
  'no-successful-run',
  'superseded',
] as const;

export type UncomparedCause = (typeof UNCOMPARED_CAUSES)[number];

export const OUTCOME_WINDOWS = ['collecting', 'closed', 'superseded'] as const;

export type OutcomeWindow = (typeof OUTCOME_WINDOWS)[number];

export type ClosedWindow = Exclude<OutcomeWindow, 'collecting'>;

export const changeMeasureOf = (raw: string): ChangeMeasure | null =>
  CHANGE_MEASURES.find((each) => each === raw) ?? null;

export const changeVerdictOf = (raw: string): ChangeVerdict | null =>
  CHANGE_VERDICTS.find((each) => each === raw) ?? null;

export const uncomparedCauseOf = (raw: string): UncomparedCause | null =>
  UNCOMPARED_CAUSES.find((each) => each === raw) ?? null;
