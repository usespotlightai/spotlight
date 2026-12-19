import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import { UnknownOutcomes } from '@work/domain/services/unknown-outcomes';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const ASKED_AT = new Date('2026-09-29T09:00:00.000Z');
const RUN = RunId.of('run_1');
const PERSON = Voice.person(UserId.of('user_1'));

const askedBy = (run: RunId | null) =>
  partial<TaskNote>({
    at: ASKED_AT,
    voice: Voice.station(run),
    approval: null,
    connectionAsk: null,
  });

const minutes = (count: number) =>
  new Date(ASKED_AT.getTime() + count * 60_000);

describe('UnknownOutcomes (R11-P2-96)', () => {
  it('clears with the answer of a person only the calls before a question of the current run', () => {
    expect(UnknownOutcomes.cutoffOf(askedBy(RUN), PERSON, RUN)).toEqual(
      ASKED_AT,
    );
    expect(
      UnknownOutcomes.cutoffOf(askedBy(RunId.of('run_0')), PERSON, RUN),
    ).toBeNull();
    expect(UnknownOutcomes.cutoffOf(askedBy(null), PERSON, RUN)).toBeNull();
    expect(UnknownOutcomes.cutoffOf(null, PERSON, RUN)).toBeNull();
  });

  it('looks up only a call started a tool-call timeout ago', () => {
    expect(UnknownOutcomes.reconcilable(ASKED_AT, minutes(9))).toBe(false);
    expect(UnknownOutcomes.reconcilable(ASKED_AT, minutes(10))).toBe(true);
  });

  it('tells when a call can be looked up, to the next whole minute', () => {
    expect(UnknownOutcomes.reconcilableAt(ASKED_AT)).toEqual(minutes(10));
    expect(
      UnknownOutcomes.reconcilableAt(new Date(ASKED_AT.getTime() + 1)),
    ).toEqual(minutes(11));
    const at = UnknownOutcomes.reconcilableAt(new Date(ASKED_AT.getTime() + 1));
    expect(
      UnknownOutcomes.reconcilable(new Date(ASKED_AT.getTime() + 1), at),
    ).toBe(true);
  });

  it('clears only calls that have ended, though they started before the question', () => {
    expect(UnknownOutcomes.releaseCutoff(ASKED_AT, minutes(60))).toEqual(
      ASKED_AT,
    );
    expect(UnknownOutcomes.releaseCutoff(ASKED_AT, minutes(1))).toEqual(
      minutes(-9),
    );
  });
});
