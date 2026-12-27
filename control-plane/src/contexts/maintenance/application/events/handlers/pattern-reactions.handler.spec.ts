import { PatternReactions } from '@maintenance/application/events/handlers/pattern-reactions.handler';
import type { FixChecksPort } from '@maintenance/application/ports/fix-checks.port';
import type { LinesPort } from '@maintenance/application/ports/lines.port';
import type { PatternNoticesPort } from '@maintenance/application/ports/pattern-notices.port';
import type {
  RoutesPort,
  SearchWithdrawal,
} from '@maintenance/application/ports/routes.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { OutsideChanges } from '@maintenance/application/services/outside-changes.service';
import type { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { SEARCH_CLAIM_MS } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFixingPattern,
  aSearchedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import { PatternChangeWorse } from '@maintenance/domain/events/pattern-change-worse.event';
import { PatternFixJudged } from '@maintenance/domain/events/pattern-fix-judged.event';
import { PatternFixReverted } from '@maintenance/domain/events/pattern-fix-reverted.event';
import { PatternRevertOver } from '@maintenance/domain/events/pattern-revert-over.event';
import { PatternSearchEnded } from '@maintenance/domain/events/pattern-search-ended.event';
import { PatternSlotFreed } from '@maintenance/domain/events/pattern-slot-freed.event';
import { PatternSurfaced } from '@maintenance/domain/events/pattern-surfaced.event';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import type {
  FixProof,
  FixProofKind,
} from '@maintenance/domain/services/fix-proof';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LeftAtStopError } from '@shared-kernel/application/errors/left-at-stop.error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const PR = 'https://github.com/acme/api/pull/7';

const judged = (
  proof: FixProof,
  before: FixProofKind | null,
): PatternFixJudged =>
  new PatternFixJudged(
    PatternId.of('pattern_1'),
    WorkspaceId.of('ws_1'),
    TeamId.of('team_1'),
    TaskId.of('task_1'),
    PR,
    'abc1234def',
    proof,
    before,
  );

const MISSED: FixProof = {
  kind: 'missed',
  tally: { caught: 1, missed: 2, tooWide: 0, notCheckable: 0 },
  checkedCommit: 'abc1234def',
  changesConfig: false,
};

const reactionsWith = (publish: FixChecksPort['publish']) => {
  const note = vi.fn(async () => {});
  const warn = vi.fn();
  const reactions = new PatternReactions(
    partial<PatternNoticesPort>({}),
    partial<PatternFiling>({}),
    partial<WorkPort>({ note }),
    partial<LinesPort>({}),
    partial<FixChecksPort>({ publish }),
    partial<PatternRepository>({}),
    partial<RoutesPort>({}),
    partial<OutsideChanges>({}),
    partial<LoggerPort>({ warn }),
  );

  return { reactions, note, warn };
};

describe('showing the verdict on a maintenance fix', () => {
  it('posts it as a check on the head, and notes a changed verdict on the task', async () => {
    const publish = vi.fn(async () => {});
    const { reactions, note } = reactionsWith(publish);

    await reactions.onFixJudged(judged(MISSED, 'not-checked'));
    expect(note).not.toHaveBeenCalled();
    await reactions.onFixVerdictChanged(judged(MISSED, 'not-checked'));

    expect(publish).toHaveBeenCalledWith(
      WorkspaceId.of('ws_1'),
      PR,
      expect.objectContaining({
        name: 'Spotlight: fix removes the cause',
        head: 'abc1234def',
        conclusion: 'failure',
        title: 'The History check misses the pattern on this commit',
      }),
    );
    expect(JSON.stringify(publish.mock.calls[0])).toContain(
      'missed 2 corrections',
    );
    expect(note).toHaveBeenCalledWith(
      TaskId.of('task_1'),
      expect.stringContaining(
        'Does this fix remove the pattern’s cause? The History check misses the pattern on this commit',
      ),
    );
  });

  it('does not note the same verdict again on a new head', async () => {
    const { reactions, note } = reactionsWith(vi.fn(async () => {}));

    await reactions.onFixVerdictChanged(judged(MISSED, 'missed'));

    expect(note).not.toHaveBeenCalled();
  });

  it('says the App needs the permission when GitHub refuses the check, without noting the task', async () => {
    const { reactions, note, warn } = reactionsWith(async () => {
      throw new UpstreamError(
        'GitHub would not take the check',
        'Resource not accessible by integration',
        403,
        false,
      );
    });

    await expect(
      reactions.onFixJudged(judged(MISSED, null)),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('Checks: read and write'),
    );
    expect(note).not.toHaveBeenCalled();
  });

  it.each([
    ['a server error', new UpstreamError('post', 'Bad gateway', 502, true)],
    ['a rate limit', new UpstreamError('post', 'rate limit', 403, true)],
    ['no answer', new Error('fetch failed')],
  ])(
    'lets %s reach the delivery so that it posts the check again',
    async (_, failure) => {
      const { reactions, warn } = reactionsWith(async () => {
        throw failure;
      });

      await expect(reactions.onFixJudged(judged(MISSED, null))).rejects.toBe(
        failure,
      );
      expect(warn).not.toHaveBeenCalled();
    },
  );
});

describe('filing into a freed maintenance slot', () => {
  it('fills the slots of the pattern’s line', async () => {
    const fillSlots = vi.fn(async () => {});
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({}),
      partial<PatternFiling>({ fillSlots }),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({}),
      partial<RoutesPort>({}),
      partial<OutsideChanges>({}),
      partial<LoggerPort>({}),
    );

    await reactions.onSlotsMayFill(
      new PatternSlotFreed(PatternId.of('pattern_1'), LineId.of('line_lab')),
    );

    expect(fillSlots).toHaveBeenCalledWith(LineId.of('line_lab'), undefined);
  });

  it('asks again for refused searches and fills the slots of a line whose settings changed, once its outside changes hold the searches they made needless (R11-P2-82)', async () => {
    const order: string[] = [];
    const lineChanged = vi.fn(async () => {
      order.push('filing');
    });
    const outsideChanged = vi.fn(async () => {
      order.push('outside');
    });
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({}),
      partial<PatternFiling>({ lineChanged }),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({}),
      partial<RoutesPort>({}),
      partial<OutsideChanges>({ lineChanged: outsideChanged }),
      partial<LoggerPort>({}),
    );

    await reactions.onLineChanged(LineId.of('line_lab'));

    expect(lineChanged).toHaveBeenCalledWith(LineId.of('line_lab'), undefined);
    expect(outsideChanged).toHaveBeenCalledWith(
      LineId.of('line_lab'),
      undefined,
    );
    expect(order).toEqual(['outside', 'filing']);
  });

  it('still fills the slots of a changed line when its outside changes cannot be read, and leaves them to the sweep', async () => {
    const lineChanged = vi.fn(async () => {});
    const warn = vi.fn();
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({}),
      partial<PatternFiling>({ lineChanged }),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({}),
      partial<RoutesPort>({}),
      partial<OutsideChanges>({
        lineChanged: async () => {
          throw new Error('station config unreadable');
        },
      }),
      partial<LoggerPort>({ warn }),
    );

    await reactions.onLineChanged(LineId.of('line_lab'));

    expect(lineChanged).toHaveBeenCalledWith(LineId.of('line_lab'), undefined);
    expect(warn).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('next sweep'),
    );
  });

  it('asks again for the searches a station refused once a replay let go of its replay set (DOP-46)', async () => {
    const stationReleased = vi.fn(async () => {});
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({}),
      partial<PatternFiling>({ stationReleased }),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({}),
      partial<RoutesPort>({}),
      partial<OutsideChanges>({}),
      partial<LoggerPort>({}),
    );

    await reactions.onReplayLetGoOfSet(
      LineId.of('line_lab'),
      StationId.of('station_build'),
    );

    expect(stationReleased).toHaveBeenCalledWith(
      LineId.of('line_lab'),
      StationId.of('station_build'),
      undefined,
    );
  });
});

describe('a stop while a reaction fills slots', () => {
  const LINE = LineId.of('line_lab');
  const STATION = StationId.of('station_build');

  const filling = (during: () => void) => {
    const asked = vi.fn(async (..._given: unknown[]) => during());
    const warn = vi.fn();
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({}),
      partial<PatternFiling>({
        fillSlots: asked,
        lineChanged: asked,
        stationReleased: asked,
        refusalsAskedAgain: asked,
      }),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({}),
      partial<RoutesPort>({}),
      partial<OutsideChanges>({ lineChanged: async () => {} }),
      partial<LoggerPort>({ warn }),
    );

    return { reactions, asked, warn };
  };

  const REACTIONS: readonly {
    reaction: string;
    react: (
      reactions: PatternReactions,
      stopping: AbortSignal,
    ) => Promise<void>;
  }[] = [
    {
      reaction: 'a freed slot',
      react: (reactions, stopping) =>
        reactions.onSlotsMayFill(
          new PatternSlotFreed(PatternId.of('pattern_1'), LINE),
          stopping,
        ),
    },
    {
      reaction: 'a changed line',
      react: (reactions, stopping) => reactions.onLineChanged(LINE, stopping),
    },
    {
      reaction: 'a released station',
      react: (reactions, stopping) =>
        reactions.onReplayLetGoOfSet(LINE, STATION, stopping),
    },
    {
      reaction: 'changed search terms',
      react: (reactions, stopping) =>
        reactions.onSearchTermsChanged(
          { lineId: LINE, stationId: null },
          stopping,
        ),
    },
  ];

  it.each(REACTIONS)(
    'tells the filing for $reaction of the stop, and says that it left its work',
    async ({ react }) => {
      const stopping = new AbortController();
      const { reactions, asked } = filling(() => stopping.abort());

      const left = await react(reactions, stopping.signal).catch(
        (error: unknown) => error,
      );

      expect(stopping.signal.aborted).toBe(true);
      expect(left).toEqual(new LeftAtStopError(SEARCH_CLAIM_MS));
      expect(left).toHaveProperty('againAfterMs', SEARCH_CLAIM_MS);
      expect(asked).toHaveBeenCalledOnce();
      expect(asked.mock.calls.flat()).toContain(stopping.signal);
    },
  );

  it.each(REACTIONS)(
    'finishes the filing for $reaction where nothing stops',
    async ({ react }) => {
      const { reactions, asked } = filling(() => {});

      await react(reactions, new AbortController().signal);

      expect(asked).toHaveBeenCalledOnce();
    },
  );

  it('says that it left its work where the filing failed before the stop, and logs the failure', async () => {
    const stopping = new AbortController();
    const failure = new Error('station config unreadable');
    const { reactions, warn } = filling(() => {
      stopping.abort();
      throw failure;
    });

    await expect(
      reactions.onSearchTermsChanged(
        { lineId: LINE, stationId: null },
        stopping.signal,
      ),
    ).rejects.toBeInstanceOf(LeftAtStopError);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      { err: failure },
      expect.any(String),
    );
  });

  it('fails where the filing fails and nothing stops', async () => {
    const failure = new Error('station config unreadable');
    const { reactions } = filling(() => {
      throw failure;
    });

    await expect(
      reactions.onLineChanged(LINE, new AbortController().signal),
    ).rejects.toBe(failure);
  });
});

describe('leaving a station search', () => {
  it('withdraws every pattern of the workspace but those still searching at the station (R8-22)', async () => {
    const searching = aSearchedPattern('searching', new Date());
    const left = aSearchedPattern('left', new Date()).searchEnded(
      'Its corrections are about work done at Implementation.',
      new Date(),
    );
    const withdrawn: SearchWithdrawal[] = [];
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({}),
      partial<PatternFiling>({}),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({
        ofWorkspace: async () => [searching, left],
      }),
      partial<RoutesPort>({
        withdraw: async (each) => {
          withdrawn.push(each);
        },
      }),
      partial<OutsideChanges>({}),
      partial<LoggerPort>({}),
    );

    await reactions.onSearchLeft(
      new PatternSearchEnded(
        left.id,
        WorkspaceId.of('ws_1'),
        TeamId.of('team_1'),
        LineId.of('line_1'),
        StationId.of('station_build'),
        'Its corrections are about work done at Implementation.',
        new Date(),
      ),
    );

    expect(withdrawn).toEqual([
      {
        workspaceId: WorkspaceId.of('ws_1'),
        stationId: StationId.of('station_build'),
        patternIds: [left.id],
      },
    ]);
  });
});

describe('the notice of a surfaced pattern', () => {
  const SURFACED_AT = new Date('2026-12-01T09:00:00.000Z');
  const DISMISSED_AT = new Date('2026-12-01T09:05:00.000Z');
  const surfaced = new PatternSurfaced(
    PatternId.of('pattern_1'),
    WorkspaceId.of('ws_1'),
    TeamId.of('team_1'),
    LineId.of('line_1'),
    'Review sent work from Implementation back on 3 tasks',
    'process',
    {
      source: 'usage',
      detector: 'hand-off-bounce',
      runs: 4,
      tasks: 3,
      proposal: null,
      headline: null,
    },
    true,
    SURFACED_AT,
  );
  const reactedWith = async (now: Pattern | null) => {
    const calls: string[] = [];
    const settled = vi.fn(async () => {
      calls.push('settled');
    });
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({
        surfaced: async () => {
          calls.push('surfaced');
        },
        settled,
      }),
      partial<PatternFiling>({}),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({ find: async () => now }),
      partial<RoutesPort>({}),
      partial<OutsideChanges>({}),
      partial<LoggerPort>({}),
    );

    await reactions.onSurfaced(surfaced);

    return { calls, settled };
  };

  it('stays open while the pattern waits for the team or settles by how the team works', async () => {
    expect(
      (await reactedWith(partial<Pattern>({ keepsNoticeOpen: true }))).calls,
    ).toEqual(['surfaced']);
  });

  it('resolves once made when the pattern settled before it, its settling having found no notice', async () => {
    const dismissed = await reactedWith(
      partial<Pattern>({
        keepsNoticeOpen: false,
        dismissal: {
          by: null,
          at: DISMISSED_AT,
          until: DISMISSED_AT,
          reason: null,
        },
      }),
    );

    expect(dismissed.calls).toEqual(['surfaced', 'settled']);
    expect(dismissed.settled).toHaveBeenCalledWith(
      PatternId.of('pattern_1'),
      TeamId.of('team_1'),
      DISMISSED_AT,
    );

    const gone = await reactedWith(null);

    expect(gone.settled).toHaveBeenCalledWith(
      PatternId.of('pattern_1'),
      TeamId.of('team_1'),
      SURFACED_AT,
    );
  });
});

describe('a worse change of a pattern’s search (R11-P3-45)', () => {
  const worse = new PatternChangeWorse(
    PatternId.of('pattern_1'),
    WorkspaceId.of('ws_1'),
    TeamId.of('team_1'),
    PullRequestUrl.of('https://github.com/acme/config/pull/4'),
    '1 in 10 runs',
    '10 in 10 runs',
    new Date('2026-12-01T00:00:00Z'),
  );

  it('asks for its revert first, and logs why none was proposed', async () => {
    const revert = vi.fn<RoutesPort['revert']>(async () => ({
      outcome: 'refused',
      reason: 'The change is not live at the station.',
    }));
    const info = vi.fn();
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({}),
      partial<PatternFiling>({}),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({}),
      partial<RoutesPort>({ revert }),
      partial<OutsideChanges>({}),
      partial<LoggerPort>({ info }),
    );

    await reactions.revertWorseChange(worse);

    expect(revert).toHaveBeenCalledWith({
      workspaceId: WorkspaceId.of('ws_1'),
      pullRequest: PullRequestUrl.of('https://github.com/acme/config/pull/4'),
    });
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        reason: 'The change is not live at the station.',
      }),
      expect.any(String),
    );
  });
});

describe('the notice of a reverted fix', () => {
  const REVERTED_AT = new Date('2026-12-02T03:34:50.000Z');
  const revertedPattern = () =>
    aFixingPattern('pattern_1', new Date('2026-12-01T00:00:00.000Z'));
  const revert = {
    by: PullRequestUrl.of(PR),
    reason: null,
    at: REVERTED_AT,
  };
  const noticesFor = async (
    pattern: Pattern,
    react: (reactions: PatternReactions) => Promise<void>,
  ) => {
    const calls: unknown[] = [];
    const reactions = new PatternReactions(
      partial<PatternNoticesPort>({
        fixReverted: async ({ at }) => {
          calls.push(['raised', at]);
        },
        revertPassed: async (_pattern, _team, at) => {
          calls.push(['resolved', at]);
        },
      }),
      partial<PatternFiling>({}),
      partial<WorkPort>({}),
      partial<LinesPort>({}),
      partial<FixChecksPort>({}),
      partial<PatternRepository>({ find: async () => pattern }),
      partial<RoutesPort>({}),
      partial<OutsideChanges>({}),
      partial<LoggerPort>({}),
    );

    await react(reactions);
    return calls;
  };
  const raised = new PatternFixReverted(
    PatternId.of('pattern_1'),
    WorkspaceId.of('ws_1'),
    TeamId.of('team_1'),
    revert.by,
    null,
    REVERTED_AT,
  );

  it('stays open while the pattern waits because of that revert', async () => {
    const waiting = revertedPattern().fixReverted(revert, REVERTED_AT);

    expect(
      await noticesFor(waiting, (each) => each.onFixReverted(raised)),
    ).toEqual([['raised', REVERTED_AT]]);
  });

  it('is resolved once the task landed a fix again, also when it is raised only after that', async () => {
    const landed = aFixingPattern(
      'pattern_1',
      new Date(REVERTED_AT.getTime() + 60_000),
    );

    expect(
      await noticesFor(landed, (each) => each.onFixReverted(raised)),
    ).toEqual([
      ['raised', REVERTED_AT],
      ['resolved', REVERTED_AT],
    ]);
    expect(
      await noticesFor(landed, (each) =>
        each.onRevertOver(
          new PatternRevertOver(
            PatternId.of('pattern_1'),
            TeamId.of('team_1'),
            REVERTED_AT,
            new Date(),
          ),
        ),
      ),
    ).toEqual([['resolved', REVERTED_AT]]);
  });
});
