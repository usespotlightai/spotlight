import {
  firstRunOn,
  OUTSIDE_CHANGE_DEFERS_FOR_MS,
  outsideChangeAimOf,
  outsideChangeDefersUntil,
} from '@maintenance/domain/services/outside-change';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { describe, expect, it } from 'vitest';

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date('2027-01-14T10:00:00.000Z');
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR_MS);

describe('how long a pattern’s search waits on an outside change (R11-P2-82)', () => {
  it('waits a week from when the change went live, and a day at least from when Spotlight saw it', () => {
    expect(outsideChangeDefersUntil(NOW, at(1))).toEqual(
      new Date(NOW.getTime() + OUTSIDE_CHANGE_DEFERS_FOR_MS),
    );
    expect(outsideChangeDefersUntil(at(-30 * 24), NOW)).toEqual(at(24));
  });
});

describe('when the station took a run config no pull request dates (R11-P2-82)', () => {
  const run = (hours: number, agentFingerprint: string | null) => ({
    beganAt: at(hours),
    agentFingerprint,
  });

  it('is the first of the newest runs on it that no run on another followed', () => {
    expect(
      firstRunOn(
        [run(5, 'new'), run(3, 'new'), run(2, 'old'), run(1, 'new')],
        'new',
      ),
    ).toEqual(at(3));
    expect(firstRunOn([run(5, 'old'), run(3, 'new')], 'new')).toBeNull();
    expect(firstRunOn([], 'new')).toBeNull();
  });
});

describe('which patterns a search’s station config change aims at (R11-P1-102)', () => {
  const PULL_REQUEST = PullRequestUrl.of(
    'https://github.com/acme/config/pull/1076',
  );
  const pattern = (
    id: string,
    of: {
      claims?: boolean;
      linkedTo?: string;
      searchedWith?: string;
    } = {},
  ) => ({
    id: PatternId.of(id),
    searchFix: of.claims ? { pullRequest: PULL_REQUEST } : null,
    link: of.linkedTo === undefined ? null : { to: PatternId.of(of.linkedTo) },
    searchedWith:
      of.searchedWith === undefined ? null : PatternId.of(of.searchedWith),
  });
  const values = (aim: readonly PatternId[] | null) =>
    aim?.map((each) => each.value) ?? null;

  it('is the patterns that asked the search or claim its pull request, with the pattern they are linked to', () => {
    expect(
      values(
        outsideChangeAimOf([PatternId.of('bash')], PULL_REQUEST, [
          pattern('bash', { linkedTo: 'lead' }),
          pattern('claimer', { claims: true, searchedWith: 'lead' }),
          pattern('api_spec'),
        ]),
      ),
    ).toEqual(['bash', 'claimer', 'lead']);
  });

  it('is none for a change no pattern asked for or claims, as a person’s', () => {
    expect(
      outsideChangeAimOf([], PULL_REQUEST, [pattern('api_spec')]),
    ).toBeNull();
    expect(
      outsideChangeAimOf([], null, [pattern('bash', { claims: true })]),
    ).toBeNull();
  });
});
