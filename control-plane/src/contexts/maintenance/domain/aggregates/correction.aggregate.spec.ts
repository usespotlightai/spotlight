import {
  Correction,
  lastRevertOf,
} from '@maintenance/domain/aggregates/correction.aggregate';
import { InvalidCorrectionError } from '@maintenance/domain/exceptions/invalid-correction.error';
import {
  NOT_A_PATTERN,
  patternClassification,
} from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { CorrectionPair } from '@maintenance/domain/value-objects/correction-pair.vo';
import { CorrectionPlace } from '@maintenance/domain/value-objects/correction-place.vo';
import {
  revertKeyOf,
  revertTextOf,
} from '@maintenance/domain/value-objects/correction-revert';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-20T10:00:00.000Z');

const noted = (over: Partial<Parameters<typeof Correction.noted>[0]> = {}) =>
  Correction.noted({
    id: CorrectionId.of('corr_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    stationId: StationId.of('station_build'),
    taskId: TaskId.of('task_1'),
    runId: RunId.of('run_1'),
    source: 'message',
    key: 'note:3',
    text: 'Use the shared date helper, not a new one',
    place: null,
    pair: null,
    reviewedHead: null,
    notePosition: 3,
    author: UserId.of('user_1'),
    at: NOW,
    ...over,
  });

const REPOSITORY = Repository.of('acme/api');

describe('a correction', () => {
  describe('says when whether it faults a run’s own work changed, so Insights judges that run’s station success again', () => {
    const faultChanges = (correction: Correction) =>
      correction
        .pullEvents()
        .filter((each) => each.kind === 'correction.fault-changed')
        .map((each) => ('runId' in each ? each.runId : null));

    it('for a hold as soon as it is recorded, and for a message only once classified as a mistake', () => {
      const message = noted();

      expect(faultChanges(noted({ source: 'held', key: 'note:9' }))).toEqual([
        RunId.of('run_1'),
      ]);
      expect(faultChanges(message)).toEqual([]);
      expect(
        faultChanges(
          message.classifiedAs(
            patternClassification({
              key: 'missing-failing-test',
              summary: 'The agent added a feature without a failing test.',
              type: 'codebase',
            }),
          ),
        ),
      ).toEqual([RunId.of('run_1')]);
      expect(faultChanges(noted().classifiedAs(NOT_A_PATTERN))).toEqual([]);
      expect(faultChanges(noted().as('sent-back'))).toEqual([
        RunId.of('run_1'),
      ]);
    });

    it('for both runs once it moves from one to another', () => {
      const pushed = noted({ source: 'held', key: 'note:9' });
      pushed.pullEvents();

      expect(
        faultChanges(
          pushed.attributedTo({
            runId: RunId.of('run_2'),
            stationId: StationId.of('station_build'),
          }),
        ),
      ).toEqual([RunId.of('run_1'), RunId.of('run_2')]);
    });

    it('still tells of the first run when it moves before it is saved', () => {
      expect(
        faultChanges(
          noted({ source: 'held', key: 'note:9' }).attributedTo({
            runId: RunId.of('run_2'),
            stationId: StationId.of('station_build'),
          }),
        ),
      ).toEqual([RunId.of('run_1'), RunId.of('run_1'), RunId.of('run_2')]);
    });
  });

  // A correction awaiting grouping holds its run off calibration's sides, so calibration reads them again once grouping finds no mistake: no fault changed, so nothing else says so (R11-P3-49 follow-up).
  it('says when grouping found no mistake in one that awaited it, and only then', () => {
    const foundNoFault = (correction: Correction) =>
      correction
        .pullEvents()
        .filter((each) => each.kind === 'correction.found-no-fault')
        .map((each) => ('runId' in each ? each.runId : null));
    const awaiting = noted();
    awaiting.pullEvents();
    const outside = noted({
      source: 'sent-back',
      key: 'note:4',
      outside: 'base-moved',
    });
    outside.pullEvents();

    expect(foundNoFault(awaiting.classifiedAs(NOT_A_PATTERN))).toEqual([
      RunId.of('run_1'),
    ]);
    expect(foundNoFault(outside.classifiedAs(NOT_A_PATTERN))).toEqual([
      RunId.of('run_1'),
    ]);
    expect(
      foundNoFault(
        noted().classifiedAs(
          patternClassification({
            key: 'missing-failing-test',
            summary: 'The agent added a feature without a failing test.',
            type: 'codebase',
          }),
        ),
      ),
    ).toEqual([]);
    expect(
      foundNoFault(
        noted({ source: 'held', key: 'note:9' }).classifiedAs(NOT_A_PATTERN),
      ),
    ).toEqual([]);
  });

  it('says which pull request reverted the task’s change, which one it undid, and why, when it records a revert', () => {
    const by = PullRequestUrl.of('https://github.com/acme/api/pull/162');
    const fix = PullRequestUrl.of('https://github.com/acme/api/pull/155');
    const reverted = (
      reason: string | null,
      text = revertTextOf({ by, reason }),
    ) =>
      noted({
        source: 'revert',
        key: revertKeyOf(by),
        text,
        reverted: fix,
        notePosition: null,
        author: null,
      }).revert;

    expect(reverted('It hides slow tests.\n\nSee #135.')).toEqual({
      by,
      reason: 'It hides slow tests.\n\nSee #135.',
      fix,
    });
    expect(reverted(null)).toEqual({ by, reason: null, fix });
    expect(
      reverted(
        null,
        'The change was reverted by https://github.com/acme/api/pull/162',
      ),
    ).toEqual({ by, reason: null, fix });
    expect(noted().revert).toBeNull();
  });

  it('names the pull request it undid when it is a new revert, and only then', () => {
    const undid = PullRequestUrl.of('https://github.com/acme/api/pull/155');

    expect(() => noted({ source: 'revert' })).toThrow(InvalidCorrectionError);
    expect(() => noted({ source: 'revert', reverted: null })).toThrow(
      InvalidCorrectionError,
    );
    expect(() => noted({ reverted: undid })).toThrow(InvalidCorrectionError);
    expect(
      noted({ source: 'revert', reverted: undid }).reverted?.equals(undid),
    ).toBe(true);
  });

  it('goes to the run that wrote what it is about (R8-22)', () => {
    const said = noted();
    const build = {
      runId: RunId.of('run_build'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_implementation'),
    };
    const moved = said.attributedTo(build);

    expect([moved.runId, moved.stationId, moved.version]).toEqual([
      build.runId,
      build.stationId,
      said.version,
    ]);
    expect(moved.attributedTo(build)).toBe(moved);
  });

  it('finds the last revert among the corrections of a task', () => {
    const revertBy = (number: number, at: Date, fix = 155) =>
      noted({
        source: 'revert',
        key: revertKeyOf(
          PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`),
        ),
        text: null,
        reverted: PullRequestUrl.of(`https://github.com/acme/api/pull/${fix}`),
        notePosition: null,
        author: null,
        at,
      });
    const later = new Date(NOW.getTime() + 60_000);

    expect(
      lastRevertOf(
        [revertBy(162, later), noted(), revertBy(150, NOW)],
        new Map(),
        [],
      )?.by.value,
    ).toBe('https://github.com/acme/api/pull/162');
    // Recorded later, but merged before the other one.
    expect(
      lastRevertOf(
        [revertBy(162, later), revertBy(150, NOW)],
        new Map([
          ['https://github.com/acme/api/pull/162', NOW],
          ['https://github.com/acme/api/pull/150', later],
        ]),
        [],
      ),
    ).toMatchObject({
      by: PullRequestUrl.of('https://github.com/acme/api/pull/150'),
      madeAt: later,
    });
    // The time of the older one is forgotten, though it was recorded last: it undid an earlier merge.
    expect(
      lastRevertOf(
        [revertBy(162, NOW, 170), revertBy(150, later)],
        new Map([
          [
            'https://github.com/acme/api/pull/162',
            new Date(NOW.getTime() + 3000),
          ],
        ]),
        [155, 170].map((number, place) => ({
          url: PullRequestUrl.of(`https://github.com/acme/api/pull/${number}`),
          merged: true,
          closed: true,
          mergedAt: new Date(NOW.getTime() + place * 1000),
        })),
      )?.by.value,
    ).toBe('https://github.com/acme/api/pull/162');
    expect(lastRevertOf([noted()], new Map(), [])).toBeNull();
    // One that the team took back says nothing.
    expect(
      lastRevertOf(
        [revertBy(150, NOW), revertBy(162, later).retractedBy(null, later)],
        new Map(),
        [],
      )?.by.value,
    ).toBe('https://github.com/acme/api/pull/150');
  });

  it('says something when it comes from a person’s words', () => {
    expect(() => noted({ text: '   ' })).toThrow(InvalidCorrectionError);
    expect(() =>
      noted({ source: 'review-comment', text: null, key: 'comment:1' }),
    ).toThrow(InvalidCorrectionError);
  });

  it('pairs the agent commit with the corrected one when it is a push', () => {
    expect(() =>
      noted({ source: 'push', text: null, key: 'push:acme/api:abc1234' }),
    ).toThrow(InvalidCorrectionError);

    const push = noted({
      source: 'push',
      text: null,
      key: 'push:acme/api:bcd2345',
      pair: CorrectionPair.of({
        repository: REPOSITORY,
        before: 'abc1234',
        after: 'bcd2345',
      }),
    });

    expect(push.pair?.after).toBe('bcd2345');
  });

  it('refuses a pair of one commit', () => {
    expect(() =>
      CorrectionPair.of({
        repository: REPOSITORY,
        before: 'abc1234',
        after: 'ABC1234',
      }),
    ).toThrow(InvalidCorrectionError);
  });

  it('pairs commits only for a push or a review comment', () => {
    expect(() =>
      noted({
        pair: CorrectionPair.of({
          repository: REPOSITORY,
          before: 'abc1234',
          after: 'bcd2345',
        }),
      }),
    ).toThrow(InvalidCorrectionError);
  });

  it('pairs a review comment with the agent’s next push, from the commit the comment was on', () => {
    const comment = noted({
      source: 'review-comment',
      key: 'comment:7',
      text: 'Split this function',
      notePosition: null,
      place: CorrectionPlace.of({ repository: REPOSITORY, path: 'src/a.ts' }),
      reviewedHead: 'ABC1234',
    });

    expect(comment.reviewedHead).toBe('abc1234');
    expect(comment.uncheckable).toBe('awaiting-agent-push');
    expect(comment.answered(REPOSITORY, 'abc1234')).toBe(comment);
    expect(comment.answered(Repository.of('acme/web'), 'bcd2345')).toBe(
      comment,
    );

    const answered = comment.answered(REPOSITORY, 'bcd2345');

    expect(answered.pair).toEqual(
      CorrectionPair.of({
        repository: REPOSITORY,
        before: 'abc1234',
        after: 'bcd2345',
      }),
    );
    expect(answered.reviewedHead).toBeNull();
    expect(answered.uncheckable).toBeNull();
    expect(answered.answered(REPOSITORY, 'cde3456')).toBe(answered);
  });

  it('says why a history check cannot check it', () => {
    expect(noted().uncheckable).toBe('message');
    expect(noted().as('held').uncheckable).toBe('message');
    expect(
      noted({
        source: 'revert',
        key: 'revert:octocat',
        text: 'The change was reverted by octocat',
        reverted: PullRequestUrl.of('https://github.com/acme/api/pull/155'),
      }).uncheckable,
    ).toBe('revert');
    expect(
      noted({ source: 'review-comment', key: 'comment:8' }).uncheckable,
    ).toBe('unknown-reviewed-commit');
  });

  it('waits for the agent’s next push only as a review comment on a known commit', () => {
    expect(() => noted({ reviewedHead: 'abc1234' })).toThrow(
      InvalidCorrectionError,
    );
    expect(() =>
      noted({
        source: 'review-comment',
        key: 'comment:9',
        reviewedHead: 'not a commit',
      }),
    ).toThrow(InvalidCorrectionError);
  });

  it('becomes the send-back its message was written with', () => {
    const message = noted();

    expect(message.as('sent-back').source).toBe('sent-back');
    expect(message.as('sent-back').as('sent-back').source).toBe('sent-back');
    expect(() => message.as('sent-back').as('held')).toThrow(
      InvalidCorrectionError,
    );
  });

  it('is classified once', () => {
    const classified = noted().classifiedAs(NOT_A_PATTERN);

    expect(classified.classified).toBe(true);
    expect(() => classified.classifiedAs(NOT_A_PATTERN)).toThrow(
      InvalidCorrectionError,
    );
  });

  it('faults its run unless it is a message not yet found to correct a mistake', () => {
    const pattern = patternClassification({
      key: 'missing-api-section',
      summary: 'Glossary entries leave out the API section.',
      type: 'station',
    });

    expect(noted().faultsItsRun).toBe(false);
    expect(noted().classifiedAs(pattern).faultsItsRun).toBe(true);
    expect(noted().classifiedAs(NOT_A_PATTERN).faultsItsRun).toBe(false);

    for (const source of ['sent-back', 'held'] as const) {
      expect(noted({ source }).faultsItsRun).toBe(true);
      expect(noted({ source }).classifiedAs(NOT_A_PATTERN).faultsItsRun).toBe(
        true,
      );
    }

    // Words alone fault only once classification finds a mistake in them: a review comment of "Thanks." or an agent's note of a conflict alone corrects none.
    for (const source of ['review-comment', 'agent-review'] as const) {
      expect(noted({ source, text: 'Thanks.' }).faultsItsRun).toBe(false);
      expect(
        noted({ source, text: 'Thanks.' }).classifiedAs(NOT_A_PATTERN)
          .faultsItsRun,
      ).toBe(false);
      expect(
        noted({ source, text: 'Thanks.' }).classifiedAs(NOT_A_PATTERN)
          .awaitsClassification,
      ).toBe(false);
      expect(noted({ source }).awaitsClassification).toBe(true);
      expect(noted({ source }).classifiedAs(pattern).faultsItsRun).toBe(true);
    }

    expect(
      noted({
        source: 'revert',
        text: 'The change was reverted by maya',
        reverted: PullRequestUrl.of('https://github.com/acme/api/pull/155'),
      }).classifiedAs(NOT_A_PATTERN).faultsItsRun,
    ).toBe(true);
  });

  describe('caused outside the station (R11-P3-6, R11-P3-7)', () => {
    const pattern = patternClassification({
      key: 'missing-tests',
      summary: 'Endpoints are handed over without tests.',
      type: 'station',
    });
    const sentBack = noted({
      source: 'agent-review',
      key: 'agent-review:run_9',
      text: 'Rebase onto main to clear the CHANGELOG conflict, and add the missing endpoint tests.',
      author: null,
      outside: 'base-moved',
    });

    it('keeps a send-back after the base moved open for grouping, since it may name findings beside the conflict', () => {
      expect(sentBack.classified).toBe(false);
      expect(sentBack.faultsItsRun).toBe(false);
    });

    it('faults its run for the findings grouping still finds beside the conflict', () => {
      expect(sentBack.classifiedAs(pattern).faultsItsRun).toBe(true);
      expect(sentBack.classifiedAs(NOT_A_PATTERN).faultsItsRun).toBe(false);
    });

    it('is classified again once commit order finds its base moved after it was classified (R11-P3-13)', () => {
      const classified = noted({
        source: 'agent-review',
        key: 'agent-review:run_9',
        text: 'The branch conflicts with main again. Rebase it.',
        author: null,
      }).classifiedAs(pattern);
      const caused = classified.causedOutside('base-moved');

      expect(classified.faultsItsRun).toBe(true);
      expect(caused).toMatchObject({
        outside: 'base-moved',
        classified: false,
        faultsItsRun: false,
      });
      expect(classified.awaitsClassification).toBe(false);
      expect(caused.awaitsClassification).toBe(true);
      expect(caused.classifiedAs(NOT_A_PATTERN).awaitsClassification).toBe(
        false,
      );
      expect(caused.causedOutside('base-moved')).toBe(caused);
      expect(caused.causedOutside('infrastructure-stop')).toBe(caused);
    });

    it('is never grouped as an answer to a stop outside the run’s work', () => {
      const answer = noted({
        text: 'The limit has reset; try again.',
        outside: 'infrastructure-stop',
      });

      expect(answer.classification).toBe(NOT_A_PATTERN);
      expect(answer.faultsItsRun).toBe(false);
    });
  });

  describe('an agent’s review read again in the reviewer’s own words (R11-P3-59)', () => {
    const NOTICE =
      '**Spotlight could not confirm this note’s checks from the run’s commands.**\n- It says the tests pass, but the run piped its last test command, `npm test`, into `tail`, which hides whether it failed.\nRun them again before relying on the note.';
    const OWN = 'Rebase onto the base branch and keep both CHANGELOG lines.';
    const review = (classified: boolean) => {
      const recorded = noted({
        source: 'agent-review',
        key: 'agent-review:run_review',
        text: `${OWN}\n\n${NOTICE}`,
        author: null,
      });

      return classified
        ? recorded.classifiedAs(
            patternClassification({
              key: 'incomplete-command-verification',
              summary: 'The agent piped its checks into tail.',
              type: 'station',
            }),
          )
        : recorded.classifiedAs(NOT_A_PATTERN);
    };

    it('drops a mistake grouping read from Spotlight’s notice, and is grouped again on the reviewer’s words', () => {
      const classified = review(true);

      classified.pullEvents();
      const reread = classified.groupedAgainInReviewersWords(OWN);

      expect(classified.faultsItsRun).toBe(true);
      expect(reread).toMatchObject({
        text: OWN,
        classified: false,
        faultsItsRun: false,
        awaitsClassification: true,
      });
      expect(reread.pullEvents()).toEqual([
        expect.objectContaining({
          kind: 'correction.fault-changed',
          runId: RunId.of('run_1'),
        }),
      ]);
    });

    it('is grouped again on the same words when it was classified as a mistake for how the reviewer asked to check the work', () => {
      const instruction = noted({
        source: 'agent-review',
        key: 'agent-review:run_review',
        text: 'Rebase, then rerun `npm test` without piping it into tail.',
        author: null,
      }).classifiedAs(
        patternClassification({
          key: 'incomplete-command-verification',
          summary: 'The agent piped its checks into tail.',
          type: 'station',
        }),
      );

      expect(
        instruction.groupedAgainInReviewersWords(
          'Rebase, then rerun `npm test` without piping it into tail.',
        ),
      ).toMatchObject({ classified: false, faultsItsRun: false });
    });

    it('keeps a finding of no mistake, with the reviewer’s words, and leaves a review already in them as it is', () => {
      const none = review(false);
      const reread = none.groupedAgainInReviewersWords(OWN);

      expect(reread).toMatchObject({
        text: OWN,
        classification: NOT_A_PATTERN,
      });
      expect(reread.groupedAgainInReviewersWords(OWN)).toBe(reread);
    });

    it('reads only an agent’s review again', () => {
      const message = noted();

      expect(message.groupedAgainInReviewersWords(OWN)).toBe(message);
    });
  });

  describe('retracted by its team (R11-P3-23)', () => {
    const sentBack = () =>
      noted({
        source: 'review-comment',
        key: 'review:6306287818',
        text: 'Add a test that fails without this change.',
        author: null,
      }).classifiedAs(
        patternClassification({
          key: 'missing-failing-test',
          summary: 'The agent added a feature without a failing test.',
          type: 'codebase',
        }),
      );

    const lead = UserId.of('user_lead');
    const at = new Date('2026-12-12T02:19:00Z');
    const later = new Date('2026-12-12T03:00:00Z');

    it('says its run is read on another side once retracted, and again once restored, so calibrations read it again (R11-P3-26)', () => {
      const retracted = sentBack().retractedBy(lead, at);
      const restored = retracted.restoredBy(lead, later);

      expect(retracted.pullEvents()).toEqual([
        expect.objectContaining({
          kind: 'correction.retracted',
          stationId: StationId.of('station_build'),
          runId: RunId.of('run_1'),
        }),
      ]);
      expect(restored.pullEvents()).toEqual([
        expect.objectContaining({
          kind: 'correction.restored',
          runId: RunId.of('run_1'),
        }),
      ]);
      expect(retracted.retractedBy(lead, later).hasEvents).toBe(false);
    });

    it('says a cause outside the run was found, so Insights and calibrations read its send-back again (R11-P3-34)', () => {
      const caused = sentBack().causedOutside('base-moved');

      expect(caused.pullEvents()).toEqual([
        expect.objectContaining({
          kind: 'correction.caused-outside',
          stationId: StationId.of('station_build'),
          runId: RunId.of('run_1'),
        }),
      ]);
      expect(caused.causedOutside('base-moved').hasEvents).toBe(false);
    });

    it('no longer counts against its run, or waits to be grouped, and its team still sees it to undo', () => {
      const retracted = sentBack().retractedBy(lead, at);

      expect(retracted).toMatchObject({
        retracted: true,
        faultsItsRun: false,
        awaitsClassification: false,
        shownToTeam: true,
        classification: NOT_A_PATTERN,
        retraction: { by: lead, at },
      });
      expect(retracted.retractedBy(lead, later)).toBe(retracted);
      expect(retracted.retractedBy(null, later)).toBe(retracted);
      expect(retracted.causedOutside('base-moved')).toBe(retracted);
    });

    it('is made only with who and when, never as a cause found', () => {
      const counted = sentBack();

      expect(counted.causedOutside('retracted')).toBe(counted);
    });

    it('records a dismissal on GitHub as by nobody in Spotlight', () => {
      expect(sentBack().retractedBy(null, at).retraction).toEqual({
        by: null,
        at,
      });
    });

    it('outweighs a cause found before', () => {
      const moved = sentBack().causedOutside('base-moved');

      expect(moved.retractedBy(lead, at)).toMatchObject({
        outside: 'retracted',
        faultsItsRun: false,
      });
    });

    it('counts against its run again once undone and grouped afresh, and keeps who retracted and who undid it', () => {
      const restored = sentBack().retractedBy(null, at).restoredBy(lead, later);

      expect(restored).toMatchObject({
        retracted: false,
        outside: null,
        classified: false,
        // A review's words count once grouping finds a mistake in them again.
        faultsItsRun: false,
        awaitsClassification: true,
        retraction: { by: null, at },
        restoration: { by: lead, at: later },
      });
      expect(
        restored.classifiedAs(
          patternClassification({
            key: 'missing-failing-test',
            summary: 'The agent added a feature without a failing test.',
            type: 'codebase',
          }),
        ).faultsItsRun,
      ).toBe(true);
      const counted = sentBack();

      expect(counted.restoredBy(lead, later)).toBe(counted);
    });

    it('stays counted when a dismissal on GitHub comes again after a team member undid its retraction, though a member may retract it again', () => {
      const restored = sentBack().retractedBy(null, at).restoredBy(lead, later);

      expect(restored.retractedBy(null, later)).toBe(restored);
      expect(restored.retractedBy(lead, later).retracted).toBe(true);
    });

    it('has its outside cause read by commit order when it sends pushed work back, by an agent or a person (R11-P3-30)', () => {
      const of = (source: CorrectionSource) =>
        noted({ source, key: `${source}:1` }).causeReadAfterRecording;

      expect(of('agent-review')).toBe(true);
      expect(of('review-comment')).toBe(true);
      expect(of('sent-back')).toBe(true);
      expect(of('held')).toBe(true);
      expect(sentBack().causeReadAfterRecording).toBe(true);
      expect(of('message')).toBe(false);
    });

    it('is not shown to the team when it never counted, as a thanks', () => {
      const thanks = noted({ text: 'Thanks!' }).classifiedAs(NOT_A_PATTERN);

      expect(thanks.shownToTeam).toBe(false);
    });

    it('shows a review grouping has yet to read, so the team may retract it, and hides one that names no mistake once read', () => {
      const review = noted({
        source: 'review-comment',
        key: 'review:7',
        text: 'Thanks.',
      });

      expect(review.shownToTeam).toBe(true);
      expect(review.faultsItsRun).toBe(false);
      expect(review.classifiedAs(NOT_A_PATTERN).shownToTeam).toBe(false);
      expect(noted({ text: 'Thanks!' }).shownToTeam).toBe(false);
    });
  });
});
