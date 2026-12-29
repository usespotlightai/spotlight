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
    expect(loosenedClaimOf('Adds a test that fails on the old code.')).toBe(
      'Adds a test that fails on the old code, where the task asks for it.',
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

  it('leaves a claim that restricts the work, which protects something whatever the task asks', () => {
    for (const claim of [
      'Updates only the files the task names.',
      'Updates only files under src/.',
      'Adds dependencies only from the approved list.',
      'Includes only redacted values in logs.',
      'Writes logs without secrets.',
      'Writes migrations without dropping columns.',
      'Updates the lockfile without changing versions.',
      'Adds code except in generated files.',
      'Writes to the database solely through the repository.',
      'Adds a test that fails without the fix.',
      'Includes all required license headers.',
      'Always updates the lockfile.',
      'Every public function documents its errors.',
      'Adds the mandatory migration note.',
      'The note must say how the change was tested.',
    ]) {
      expect(loosenedClaimOf(claim), claim).toBeNull();
    }
  });

  it('leaves a claim that records or writes what is required, such as an audit trail', () => {
    expect(
      loosenedClaimOf('Records every admin action in the audit log.'),
    ).toBeNull();
    expect(loosenedClaimOf('Writes a changelog entry.')).toBeNull();
  });

  it('leaves a claim that already holds only where the work is asked for', () => {
    expect(
      loosenedClaimOf('The change mentions the ticket when asked.'),
    ).toBeNull();
    expect(
      loosenedClaimOf('Says how the change was tested, if at all.'),
    ).toBeNull();
  });

  it('leaves a claim Spotlight reads by its words, one already limited, and one that would grow too long', () => {
    expect(loosenedClaimOf(ADDS_TESTS_CLAIM)).toBeNull();
    expect(
      loosenedClaimOf(loosenedClaimOf('The change updates the docs.') ?? ''),
    ).toBeNull();
    expect(loosenedClaimOf(`The note says ${'why '.repeat(120)}.`)).toBeNull();
  });

  it('keeps the accents of a claim joined, as the live judge has them', () => {
    for (const claim of [
      'The note says how José reaches the café in Zürich.',
      'The change adds each résumé with its naïve title, its café, and its Übergabe.',
      'The change adds nothing about Ångström.',
    ]) {
      const rewrite = loosenedClaimOf(claim) ?? '';

      expect(rewrite).toBe(rewrite.normalize('NFC'));
    }
    expect(
      loosenedClaimOf('The note says how José reaches the café in Zürich.'),
    ).toContain('The note says how José reaches the café in Zürich');
  });
});
