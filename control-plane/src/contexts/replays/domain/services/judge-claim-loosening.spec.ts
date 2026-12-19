import { loosenedClaimOf } from '@replays/domain/services/judge-claim-loosening';
import { ADDS_TESTS_CLAIM } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { describe, expect, it } from 'vitest';

describe('limiting a judge claim stricter than the team to the task (R11-P2-97)', () => {
  it('limits a claim whose main verb asks for extra work', () => {
    expect(
      loosenedClaimOf('The note says how the team will know when it fails.'),
    ).toBe(
      'The note says how the team will know when it fails, where the task asks for it.',
    );
    expect(loosenedClaimOf('Updates api/openapi.yaml for API changes.')).toBe(
      'Updates api/openapi.yaml for API changes, where the task asks for it.',
    );
    expect(loosenedClaimOf('Adds a test that fails without the fix.')).toBe(
      'Adds a test that fails without the fix, where the task asks for it.',
    );
    expect(loosenedClaimOf('Documents new settings in the README.')).toBe(
      'Documents new settings in the README, where the task asks for it.',
    );
    expect(
      loosenedClaimOf('The PR description names the migration it adds.'),
    ).toBe(
      'The PR description names the migration it adds, where the task asks for it.',
    );
  });

  it('leaves a claim that keeps something out, holds a rule, or is the work itself', () => {
    for (const claim of [
      'Keeps secrets out of the diff.',
      'Must hold: secrets stay out of logs.',
      'The change is free of debug logging.',
      'The change excludes credentials.',
      'The change leaves generated files untouched.',
      'The change preserves the public API.',
      'The change keeps backwards compatibility.',
      'Only files under src/ are edited.',
      'The change stays within the scope of the request.',
      'The change fixes the bug.',
      'The change implements the requested feature.',
      'The change does what was asked.',
      'The change passes the existing test suite.',
      'Lint passes.',
      'The change builds.',
      'The change does what the task asks.',
    ]) {
      expect(loosenedClaimOf(claim), claim).toBeNull();
    }
  });

  it('leaves a claim that forbids something, which the scope would turn around', () => {
    for (const claim of [
      'The change does not commit secrets.',
      'Adds no new dependency.',
      'Never adds generated files.',
      "Doesn't update the migrations.",
      'Adds nothing to the public API.',
    ]) {
      expect(loosenedClaimOf(claim), claim).toBeNull();
    }
  });

  it('leaves a claim Spotlight reads by its words, one already limited, and one that would grow too long', () => {
    expect(loosenedClaimOf(ADDS_TESTS_CLAIM)).toBeNull();
    expect(
      loosenedClaimOf(loosenedClaimOf('The change updates the docs.') ?? ''),
    ).toBeNull();
    expect(loosenedClaimOf(`The note says ${'why '.repeat(120)}.`)).toBeNull();
  });
});
