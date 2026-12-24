import {
  causeReadOf,
  explainsAll,
  isRetryOnly,
  outsideCauseOf,
  outsideCauseOfAnswer,
  outsideCauseOfMessage,
  type RepositoryPushes,
  STOPS_OUTSIDE,
  stopOutsideOf,
} from '@maintenance/domain/services/outside-cause';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

describe('a correction caused outside the station (R11-P3-6, R11-P3-13)', () => {
  const held = { head: 'abc1234', baseMoved: true };

  it('is a send-back of a head the run pushed, once GitHub says the base moved under it', () => {
    expect(outsideCauseOf(['abc1234'], [held])).toBe('base-moved');
  });

  it('is the run’s own when GitHub says the base did not move under the head by the send-back', () => {
    expect(
      outsideCauseOf(['abc1234'], [{ ...held, baseMoved: false }]),
    ).toBeNull();
  });

  it('is the run’s own when the head that held its base is another run’s', () => {
    expect(outsideCauseOf(['bcd2345'], [held])).toBeNull();
  });
});

describe('what the repositories of a task say together of a send-back', () => {
  const API = Repository.of('acme/api');
  const DOCS = Repository.of('acme/docs');
  const said = (
    repository: Repository,
    baseMoved: boolean,
  ): RepositoryPushes => ({
    kind: 'read',
    repository,
    pushes: [{ head: 'abc1234', baseMoved }],
  });
  const without = (
    repository: Repository,
    kind: 'unknown' | 'refused' | 'gone',
  ): RepositoryPushes => ({ kind, repository });
  const read = (...answers: readonly RepositoryPushes[]) =>
    causeReadOf(['abc1234'], answers);

  it('is the base’s once it moved in one of them, also when another no longer has its pull request', () => {
    expect(read(said(API, true), said(DOCS, false))).toEqual({
      kind: 'read',
      cause: 'base-moved',
      repositories: { read: [API, DOCS], refused: [] },
    });
    expect(read(without(DOCS, 'gone'), said(API, true))).toEqual({
      kind: 'read',
      cause: 'base-moved',
      repositories: { read: [API], refused: [] },
    });
  });

  it('is the run’s when none says that the base moved', () => {
    for (const answers of [
      [],
      [without(API, 'gone')],
      [said(API, false), without(DOCS, 'gone')],
    ]) {
      expect(read(...answers)).toMatchObject({ kind: 'read', cause: null });
    }
  });

  it('waits for one whose activity does not reach the pushes, which GitHub let Spotlight read', () => {
    expect(
      read(without(API, 'unknown'), said(DOCS, true), without(API, 'gone')),
    ).toEqual({
      kind: 'unknown',
      repositories: { read: [API, DOCS], refused: [] },
    });
  });

  it('waits for one GitHub refuses before any other', () => {
    expect(
      read(
        without(API, 'gone'),
        without(API, 'unknown'),
        said(API, true),
        without(DOCS, 'refused'),
      ),
    ).toEqual({
      kind: 'unpermitted',
      repositories: { read: [API, API], refused: [DOCS] },
    });
  });
});

describe('an answer to a run that stopped outside its station (R11-P3-7)', () => {
  it.each(['infrastructure', 'setup', 'refused', 'cancelled'] as const)(
    'is caused outside the station after a stop in its %s',
    (stop) => {
      expect(outsideCauseOfAnswer(stop)).toBe('infrastructure-stop');
    },
  );

  it.each(['work', null] as const)(
    'is the station’s after a stop in its %s',
    (stop) => {
      expect(outsideCauseOfAnswer(stop)).toBeNull();
    },
  );
});

describe('a stop outside the station', () => {
  it('is a refused start, a failed setup, an infrastructure stop or a cancellation', () => {
    expect(STOPS_OUTSIDE).toEqual([
      'refused',
      'setup',
      'infrastructure',
      'cancelled',
    ]);
    for (const stop of STOPS_OUTSIDE) {
      expect(stopOutsideOf(stop)).toBe(stop);
    }
  });

  it('is never a stop in the run’s own work, such as one its agent ended or abandoned', () => {
    expect(stopOutsideOf('work')).toBeNull();
    expect(stopOutsideOf(null)).toBeNull();
  });
});

describe('a message that only asks the run to try again (R11-P3-18)', () => {
  it.each([
    'The limit has reset; try again.',
    'try again',
    'Okay, please retry.',
    'The usage limit has been reset. Run it again please!',
    'Limit’s back, continue.',
    'The quota is reset, resume.',
    'Re-run',
  ])('is no correction: “%s”', (text) => {
    expect(isRetryOnly(text)).toBe(true);
    expect(outsideCauseOfMessage(text, null)).toBe('retry');
  });

  it.each([
    'Try again, and add a CHANGELOG line.',
    'The limit has reset; try again with the README route fixed.',
    'This needs a test that fails without the change.',
    'Try a different approach.',
    'Continue.',
    'Ok, carry on.',
    'Resume please',
    'Okay.',
    '',
  ])('is a correction, or says nothing, when it says more: “%s”', (text) => {
    expect(isRetryOnly(text)).toBe(false);
  });

  it('is an answer to an outside stop first, whatever it says', () => {
    expect(outsideCauseOfMessage('Try again.', 'infrastructure')).toBe(
      'infrastructure-stop',
    );
    expect(outsideCauseOfMessage('Fix the test.', 'work')).toBeNull();
  });
});

describe('what an outside cause explains', () => {
  it('is the whole answer to a stop or a bare retry, but not a send-back that may name findings beside the conflict', () => {
    expect(explainsAll('infrastructure-stop')).toBe(true);
    expect(explainsAll('retry')).toBe(true);
    expect(explainsAll('base-moved')).toBe(false);
  });
});
