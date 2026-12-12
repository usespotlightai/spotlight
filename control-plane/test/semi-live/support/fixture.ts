import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * The stored runs and patterns a semi-live run reads, frozen by id so that every run reads the same ones. The ids are
 * the dev stack's: the fixture means nothing without its database.
 */
export type Side = 'accepted' | 'sent-back';

export interface JudgedRunFixture {
  readonly runId: string;
  readonly workspaceId: string;
  readonly lineId: string;
  readonly stationId: string;
  // For people reading the fixture and the report; the suite reads the ids.
  readonly line: string;
  readonly station: string;
}

export type RubricId =
  | 'drops-unused-tool'
  | 'leaves-planted-model'
  | 'names-pull-request-tool';

export interface PatternFixture {
  readonly patternId: string;
  readonly workspaceId: string;
  readonly teamId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly line: string;
  readonly station: string;
  // What was planted, or is known to cause the pattern, and which rubric reads a proposal for it.
  readonly cause: string;
  readonly rubric: RubricId;
  // The tool the pattern proved unused, or the model that was planted.
  readonly subject: string;
}

export interface SemiLiveFixture {
  readonly frozenAt: string;
  readonly source: string;
  readonly judge: {
    readonly accepted: readonly JudgedRunFixture[];
    readonly sentBack: readonly JudgedRunFixture[];
  };
  readonly proposals: readonly PatternFixture[];
}

const FIXTURE_FILE = resolve(__dirname, '../fixture.json');

const isFixture = (value: unknown): value is SemiLiveFixture =>
  typeof value === 'object' &&
  value !== null &&
  'judge' in value &&
  'proposals' in value &&
  Array.isArray(value.proposals);

export const readFixture = (): SemiLiveFixture => {
  const read: unknown = JSON.parse(readFileSync(FIXTURE_FILE, 'utf8'));

  if (!isFixture(read)) {
    throw new Error(`${FIXTURE_FILE} is not a semi-live fixture`);
  }

  return read;
};

export const writeFixture = (fixture: SemiLiveFixture): void => {
  writeFileSync(FIXTURE_FILE, `${JSON.stringify(fixture, null, 2)}\n`);
};
