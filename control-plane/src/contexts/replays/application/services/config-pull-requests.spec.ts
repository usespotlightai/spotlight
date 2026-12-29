import { createHash } from 'node:crypto';

import { ConfigRepositoryError } from '@replays/application/errors/config-repository.error';
import type {
  ConfigCommit,
  ConfigPullRequestAt,
  ConfigPullRequestOpening,
  ConfigPullRequestStatus,
  ConfigRepositoryPort,
  EarlierConfigPullRequest,
} from '@replays/application/ports/config-repository.port';
import { judgesReading } from '@replays/application/ports/judges.fake-spec';
import type {
  CeilingRaiseEdit,
  StationSourceEdit,
  StationSourceEdited,
  StationSourceEditorPort,
} from '@replays/application/ports/station-source-editor.port';
import {
  CloseStaleConfigPullRequests,
  staleCommentOf,
} from '@replays/application/services/close-stale-config-pull-requests.service';
import { ConfigReverts } from '@replays/application/services/config-reverts.service';
import { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import { ReconcileConfigPullRequests } from '@replays/application/services/reconcile-config-pull-requests.service';
import { replayedWorld } from '@replays/application/services/replayed-candidates.fake-spec';
import {
  CLOCK,
  calibrationsFor,
  FakeSuppliers,
  IDS,
  InMemoryConfigPullRequests,
  InMemoryReplays,
  liveFrom,
  peopleWho,
  QUIET,
  STATION_VIEW,
  TRANSACTION,
  signalsShowing,
} from '@replays/application/services/replays.fake-spec';
import { SearchFindings } from '@replays/application/services/search-findings.service';
import { SearchSchedules } from '@replays/application/services/search-schedules.service';
import { SearchThresholds } from '@replays/application/services/search-thresholds.service';
import { SetHealths } from '@replays/application/services/set-healths.service';
import type { ValidatedCandidate } from '@replays/application/services/station-configs.service';
import {
  BLOCKED_FOR_MS,
  BLOCKED_RETRY_MS,
  ConfigPullRequest,
  MAX_RETRIES,
} from '@replays/domain/aggregates/config-pull-request.aggregate';
import { JudgeProposal } from '@replays/domain/aggregates/judge-proposal.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import { ConfigPullRequestRequested } from '@replays/domain/events/config-pull-request-requested.event';
import { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import {
  aSearch,
  BY,
  candidateOf,
  FINGERPRINT,
  later,
  NOW,
  replayFor,
  searchRunIds,
} from '@replays/domain/replays.fake-spec';
import type { CanaryOutlook } from '@replays/domain/services/canary-route';
import { withClaims } from '@replays/domain/services/judge-claim-block';
import { claimOfTheme } from '@replays/domain/services/judge-claim-themes';
import { figuresOf } from '@replays/domain/services/replay-calibration';
import type { Block } from '@replays/domain/value-objects/block-shape';
import { CalibrationStandard } from '@replays/domain/value-objects/calibration-standard.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplayThreshold } from '@replays/domain/value-objects/replay-threshold.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { ApplicationError } from '@shared-kernel/application/errors/application-error';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { entriesApart } from '@shared-kernel/application/services/entries-apart.fake-spec';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class FakeConfigs implements ConfigRepositoryPort {
  readonly commits: ConfigCommit[] = [];
  readonly openings: ConfigPullRequestOpening[] = [];
  readonly closings: number[] = [];
  readonly comments: { number: number; body: string }[] = [];
  readonly statuses = new Map<number, ConfigPullRequestStatus>();
  readonly statusChecks: number[] = [];
  closeFailing: Error | null = null;
  commentFailing: Error | null = null;
  failing: Error | null = null;
  hasFile = true;

  async fileAt(_workspace: unknown, _repository: unknown, path: string) {
    if (this.failing) {
      throw this.failing;
    }

    return this.hasFile
      ? { path, content: 'resource "spotlight_line" "x" {}\n', commit: 'c1' }
      : null;
  }

  async filesUnder() {
    return ['teams/core/delivery.tf', 'teams/core/skills.tf', 'README.md'].map(
      (path) => ({ path, content: 'resource "spotlight_line" "x" {}\n' }),
    );
  }

  async pathsAt() {
    return [{ path: 'teams/growth/lines.tf', isLink: false }];
  }

  async committed(
    _workspace: unknown,
    _repository: unknown,
    commit: ConfigCommit,
    keep: (commit: string) => Promise<void>,
  ) {
    await keep(`commit_${this.commits.length + 1}`);
    this.commits.push(commit);
  }

  async opened(
    _workspace: unknown,
    repository: { value: string },
    opening: ConfigPullRequestOpening,
  ) {
    const at = this.openings.findIndex(
      (each) => each.branch === opening.branch,
    );

    if (at < 0) {
      this.openings.push(opening);
    }

    const number = at < 0 ? this.openings.length : at + 1;

    return {
      url: `https://github.com/${repository.value}/pull/${number}`,
      number,
      hostId: 100 + number,
      repository: 'Acme/Platform',
    };
  }

  readonly lookedFor: string[] = [];

  async newestFrom(
    _workspace: unknown,
    repository: { value: string },
    branch: string,
  ): Promise<EarlierConfigPullRequest | null> {
    this.lookedFor.push(branch);

    const number =
      this.openings.findIndex((each) => each.branch === branch) + 1;

    return number === 0
      ? null
      : {
          url: `https://github.com/${repository.value}/pull/${number}`,
          number,
          hostId: 100 + number,
          repository: 'Acme/Platform',
          state: this.statuses.get(number)?.state ?? 'open',
          closedAt: this.statuses.get(number)?.closedAt ?? null,
        };
  }

  // The commit of Spotlight at the head of a branch that somebody else has written on since is none.
  head: string | null | undefined = undefined;

  // One from before commits had marks is known only as the one that Spotlight kept.
  isMarked = true;

  async ownHead(
    _workspace: unknown,
    _repository: unknown,
    _branch: string,
    { kept }: { readonly kept: string | null },
  ) {
    if (!this.isMarked && this.head !== kept) {
      return null;
    }

    return this.head === undefined
      ? `commit_${this.commits.length}`
      : this.head;
  }

  async statusOf(
    _workspace: unknown,
    at: ConfigPullRequestAt,
  ): Promise<ConfigPullRequestStatus> {
    this.statusChecks.push(at.number);

    if (this.closeFailing) {
      throw this.closeFailing;
    }

    return (
      this.statuses.get(at.number) ?? {
        state: 'open',
        closedAt: null,
        head: null,
      }
    );
  }

  async closed(_workspace: unknown, at: ConfigPullRequestAt) {
    if (this.closeFailing) {
      throw this.closeFailing;
    }

    this.closings.push(at.number);

    return this.closedAt;
  }

  // When GitHub says it closed what Spotlight closes.
  closedAt: Date | null = null;

  readonly mergings: number[] = [];

  async merged(_workspace: unknown, at: ConfigPullRequestAt, _head: string) {
    this.mergings.push(at.number);
  }

  async commented(_workspace: unknown, at: ConfigPullRequestAt, body: string) {
    if (this.commentFailing) {
      throw this.commentFailing;
    }

    this.comments.push({ number: at.number, body });
  }
}

class FakeEditor implements StationSourceEditorPort {
  readonly edits: StationSourceEdit[] = [];
  answer: StationSourceEdited = {
    ok: true,
    files: [{ path: 'teams/core/delivery.tf', content: 'edited\n' }],
    unchecked: [],
    drifted: [],
    cautions: [],
    leftFiles: [],
    movedComments: [],
  };

  readonly raises: CeilingRaiseEdit[] = [];

  async edited(edit: StationSourceEdit) {
    this.edits.push(edit);

    return this.answer;
  }

  async raised(edit: CeilingRaiseEdit) {
    this.raises.push(edit);

    return this.answer;
  }
}

const charged = { spent: Money.of(1, 'USD'), unpriced: 0 };

const TERSE = CandidateId.of('candidate_terse');

const PROPOSED = StationFingerprint.of('e'.repeat(64));

const searchWithTerse = (): Search => {
  const runIds = searchRunIds();

  return aSearch()
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      charged,
      NOW,
      runIds,
      true,
    )
    .acceptProposal(
      RunId.of('search_run_1'),
      {
        candidateId: TERSE,
        name: CandidateName.searched('terse'),
        replayId: ReplayId.of('replay_terse'),
      },
      null,
    )
    .recordReplayEndState(
      ReplayId.of('replay_terse'),
      'finished',
      charged,
      later(1),
      runIds,
      true,
    );
};

// It ended, and the candidate is its pick.
const pickedOf = (search: Search, forCanary = false): Search =>
  Search.rehydrate({
    id: search.id,
    station: search.station,
    setId: search.setId,
    agent: search.agent,
    budget: search.budget,
    objective: search.objective,
    aim: search.aim,
    gate: search.gate,
    split: search.split,
    calibrates: search.calibrates,
    seed: search.seed,
    iterations: search.iterations,
    stage: {
      kind: 'finished',
      endedAt: later(3),
      stopReason: 'iterations-spent',
      heldOut: search.heldOut,
      dropped: [],
      pick: {
        outcome: 'picked',
        candidateId: TERSE,
        ...(forCanary ? { forCanary } : {}),
      },
    },
    asks: search.asks,
    trigger: search.trigger,
    startedAt: search.startedAt,
    judgeSpends: [],
    version: search.version,
  });

let memory: InMemoryReplays;
let suppliers: FakeSuppliers;
let pullRequests: InMemoryConfigPullRequests;
let configs: FakeConfigs;
let editor: FakeEditor;
let search: Search;
let now: Date;

let outlook: CanaryOutlook;

const clock: ClockPort = { ...CLOCK, now: () => now };

const picking = () =>
  new PickSearchCandidates(
    memory.searchRepository,
    memory.replayRepository,
    pullRequests,
    memory.candidateRepository,
    memory.scheduleRepository,
    new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    ),
    signalsShowing(),
    suppliers.lines,
    new SearchThresholds(
      memory.setRepository,
      suppliers.lines,
      calibrationsFor(memory, suppliers),
    ),
    suppliers.configs,
    judgesReading(),
    IDS,
    clock,
    TRANSACTION,
    QUIET,
  );

// The search ends with the candidate picked, and the news of it comes.
const pick = async (candidateId = TERSE.value) => {
  const found = memory.searches.get(search.id.value);

  if (found?.pick === null && candidateId === TERSE.value) {
    memory.searches.set(search.id.value, pickedOf(found));
  }
  await picking().candidatePicked(
    new SearchCandidatePicked(
      search.id,
      search.workspaceId,
      CandidateId.of(candidateId),
    ),
  );
};

const opening = (logger: LoggerPort = QUIET) =>
  new OpenConfigPullRequests(
    pullRequests,
    memory.searchRepository,
    memory.candidateRepository,
    memory.replayRepository,
    suppliers.lines,
    suppliers.trialableRuns,
    peopleWho(true),
    configs,
    editor,
    TRANSACTION,
    clock,
    logger,
    new SetHealths(
      suppliers.configs,
      memory.replayRepository,
      memory.candidateRepository,
    ),
    memory.setRepository,
    new SearchFindings(suppliers.trialableRuns),
    { outlook: async () => outlook },
    calibrationsFor(memory, suppliers),
    memory.proposalRepository,
    memory.proposalSpendRepository,
    suppliers.configs,
    following(),
  );

const following = () =>
  new FollowConfigPullRequests(
    pullRequests,
    suppliers.configs,
    memory.searchRepository,
    memory.candidateRepository,
    TRANSACTION,
    clock,
  );

const closing = () =>
  new CloseStaleConfigPullRequests(
    pullRequests,
    configs,
    TRANSACTION,
    clock,
    QUIET,
  );

const schedules = () =>
  new SearchSchedules(
    memory.scheduleRepository,
    memory.searchRepository,
    suppliers.configs,
    TRANSACTION,
    clock,
    { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
  );

class PaddedNameError extends ApplicationError {
  readonly kind = 'invalid' as const;
}

const reconciling = (apart = entriesApart(clock.now).apart) =>
  new ReconcileConfigPullRequests(
    pullRequests,
    configs,
    TRANSACTION,
    clock,
    QUIET,
    { mergedLater: async () => {} },
    following(),
    apart,
  );

// The pick writes the station's prompt over the seed's; the live config may change fields of its own.
const TERSE_PROMPT = 'Be terse.';

const liveIs = (fingerprint: StationFingerprint, fields: Block = {}) => {
  const live = liveFrom(suppliers.configs);

  suppliers.configs.live = async () => {
    const read = await live();

    return {
      ...read,
      fingerprint,
      block: StationBlock.of({ ...read.block.value, ...fields }),
    };
  };
};

const MOVED_ON = StationFingerprint.of('c'.repeat(64));

// Someone changed the prompt the pick writes.
const liveMovedOn = () =>
  liveIs(MOVED_ON, { prompt: 'Build it, differently.' });

const onHost = (
  over: {
    number?: number;
    hostId?: number | null;
    repository?: string;
    workspaceId?: string;
  } = {},
) => {
  const number = over.number ?? 1;
  const repository = over.repository ?? 'acme/platform';

  return {
    workspaceId: WorkspaceId.of(
      over.workspaceId ?? STATION_VIEW.workspaceId.value,
    ),
    repository: Repository.of(repository),
    pullRequest: PullRequestUrl.of(
      `https://github.com/${repository}/pull/${number}`,
    ),
    hostId: over.hostId === undefined ? 100 + number : over.hostId,
    at: later(100),
    stateAt: later(100),
  };
};

const closedOnHost = (
  merged: boolean,
  over: Parameters<typeof onHost>[0] = {},
) => following().closedOnHost({ ...onHost(over), merged });

const opened = async () => {
  await pick();
  await opening().processDue();
  await following().check(only().id);
};

const only = (): ConfigPullRequest => {
  const stored = [...pullRequests.stored.values()];
  const pullRequest = firstOf(stored);

  if (pullRequest === undefined || stored.length > 1) {
    throw new Error(`expected one pull request, found ${stored.length}`);
  }

  return pullRequest;
};

beforeEach(() => {
  outlook = { kind: 'off' };
  memory = new InMemoryReplays();
  suppliers = new FakeSuppliers();
  pullRequests = new InMemoryConfigPullRequests();
  configs = new FakeConfigs();
  editor = new FakeEditor();
  search = searchWithTerse();
  search.pullEvents();
  now = later(10);
  memory.searches.set(search.id.value, search);
  for (const each of [
    candidateOf('live', search.seed.candidateId.value),
    candidateOf('searched', TERSE.value, null, null, PROPOSED, [], {
      prompt: TERSE_PROMPT,
    }),
  ]) {
    memory.candidates.set(each.id.value, each);
  }
});

// The commit was kept and the pull request opened, and its server was lost before it kept its number.
const lostOnceOpened = async (id: ConfigPullRequestId) => {
  const before = present(pullRequests.stored.get(id.value));

  await opening().processDue();
  pullRequests.stored.set(
    id.value,
    before.commit(
      present(present(pullRequests.stored.get(id.value)).lastCommit),
      present(pullRequests.stored.get(id.value)).madeFiles,
      now,
    ),
  );
  pullRequests.events.splice(0);
};

describe('picking a search candidate', () => {
  it('opens one pull request as Spotlight however often the pick is heard', async () => {
    await pick();
    await pick();

    expect(only().repository?.value).toBe('acme/platform');
    expect(only()).toMatchObject({
      current: 'opening',
      path: 'teams/core/delivery.tf',
      branch: `spotlight/search-${search.id.value.slice(0, 8)}-terse`,
    });
    expect(
      pullRequests.events.find(
        (each) => each instanceof ConfigPullRequestRequested,
      ),
    ).toMatchObject({ change: { by: { actor: null } } });

    await opening().processDue();
    await opening().processDue();

    expect(only().url?.value).toBe('https://github.com/acme/platform/pull/1');
    expect(only()).toMatchObject({
      current: 'opened',
      lastCommit: 'commit_1',
    });
    expect(
      pullRequests.events.filter(
        (each) => each instanceof ConfigPullRequestOpened,
      ),
    ).toEqual([
      expect.objectContaining({
        pullRequestId: only().id,
        stationId: STATION_VIEW.stationId,
        proposing: PROPOSED,
        url: PullRequestUrl.of('https://github.com/acme/platform/pull/1'),
      }),
    ]);
    expect(configs.commits).toEqual([
      {
        branch: only().branch,
        base: 'c1',
        replacing: null,
        mark: `Spotlight-Config-Change: ${only().id.value}`,
        message: expect.stringMatching(/^build: terse\n/) as unknown,
        files: [{ path: 'teams/core/delivery.tf', content: 'edited\n' }],
      },
    ]);
    expect(configs.openings[0]).toMatchObject({ title: 'build: terse' });
    expect(configs.openings[0]?.body).not.toMatch(/https:\/\/(?!github\.com)/);
    expect(configs.openings[0]?.body).toContain('## What changes');
    expect(configs.openings[0]?.body).toContain('## About this search');
    expect(editor.edits[0]).toMatchObject({
      lineKey: 'delivery',
      stationKey: 'build',
      file: { path: 'teams/core/delivery.tf' },
      configFiles: [
        expect.objectContaining({ path: 'teams/core/skills.tf' }),
        expect.objectContaining({ path: 'README.md' }),
      ],
      repositoryPaths: [{ path: 'teams/growth/lines.tf', isLink: false }],
    });
  });

  it('fails a pull request still opening once its search or candidate is gone, so it no longer holds the station', async () => {
    await pick();
    memory.searches.delete(search.id.value);
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'failed' });
    expect(only().reason?.code).toBe('block-not-found');
    expect(await pullRequests.openAtStation(search.station.stationId)).toBe(
      false,
    );

    pullRequests.stored.clear();
    memory.searches.set(search.id.value, search);
    await pick();
    memory.candidates.delete(TERSE.value);
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'failed' });
    expect(configs.commits).toEqual([]);
  });

  it('opens nothing for a candidate the search never proposed', async () => {
    await pick(search.seed.candidateId.value);
    await pick('candidate_none');

    expect(pullRequests.stored.size).toBe(0);
  });

  it('records why the file could not be edited', async () => {
    editor.answer = {
      ok: false,
      reason: ConfigPullRequestReason.of({
        code: 'computed-attribute',
        message: '`prompt` is computed in Terraform (`local.prompt`)',
        attribute: 'prompt',
        expression: 'local.prompt',
        wanted: 'Build it.',
      }),
    };
    await pick();
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'failed' });
    expect(only().reason).toMatchObject({
      code: 'computed-attribute',
      wanted: 'Build it.',
    });
    expect(configs.commits).toEqual([]);
  });

  it('says in the body that Spotlight cannot tell whose line it changes, and that a dynamic block adds stations', async () => {
    editor.answer = {
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: ['owner-unknown', 'dynamic-stations'],
      leftFiles: [],
      movedComments: [],
    };
    await pick();
    await opening().processDue();

    const [first, ...sections] = configs.openings[0]?.body.split('\n\n') ?? [];

    expect(first).toContain('Spotlight searched for a better config');
    expect(sections.slice(0, 4)).toEqual([
      '## Check whose line this is',
      "Terraform works out which team the `delivery` line in this file belongs to, so Spotlight can't tell whether it's the `core` team's. It may also stand for lines of other teams, for example when two teams use this folder as a module. Then this change reaches all of them. Check that before you merge.",
      '## Check the generated stations',
      'A `dynamic "station"` block adds more stations to the `delivery` line. Spotlight can\'t tell which ones, and this change doesn\'t reach them. If one of them has the same key, edit it manually in the Terraform source.',
    ]);
  });

  it('says in the body which comments stand at another item now, and which file nothing reads', async () => {
    editor.answer = {
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: [],
      leftFiles: [{ field: 'description', path: 'about.md', instead: null }],
      movedComments: [
        {
          field: 'skills',
          comment: '# for @oncall,\n `night`',
          was: '"a"',
          now: `"${'n'.repeat(100)}"`,
        },
      ],
    };
    await pick();
    await opening().processDue();

    expect(configs.openings[0]?.body.split('\n\n').slice(1, 4)).toEqual([
      'The description is gone, so the station no longer reads `about.md`. Spotlight left that file because something else may use it. If nothing does, you can delete it.',
      '## Check the comments',
      `- In \`skills\`, the comment \`# for @\u200boncall, 'night'\` was at \`"a"\`. Now it's at \`"${'n'.repeat(78)}…\`. Check that it still fits.`,
    ]);
  });

  it('says in the body which file it left, and why', async () => {
    editor.answer = {
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: [],
      leftFiles: [
        {
          field: 'prompt',
          path: 'prompts/core/delivery/build.md',
          instead: 'prompts/core/delivery/build-2.md',
        },
      ],
      movedComments: [],
    };
    await pick();
    await opening().processDue();

    expect(configs.openings[0]?.body.split('\n\n')[1]).toBe(
      'The new prompt is in `prompts/core/delivery/build-2.md`. Spotlight left `prompts/core/delivery/build.md` unchanged because something else may use it. If nothing does, you can delete that file.',
    );
  });

  it('lists in the body what the edit could not check', async () => {
    editor.answer = {
      ok: true,
      files: [],
      unchecked: ['judge.claims'],
      drifted: [],
      cautions: [],
      leftFiles: [],
      movedComments: [],
    };
    await pick();
    await opening().processDue();

    expect(only().current).toBe('opened');
    expect(configs.openings[0]?.body).toContain('## Not checked');
    expect(configs.openings[0]?.body).toContain('`judge.claims`');
  });

  it('fails for a repository the GitHub App cannot access, and for a file it does not contain', async () => {
    configs.failing = new ConfigRepositoryError(
      'repository-unreachable',
      'not installed',
    );
    await pick();
    await opening().processDue();

    expect(only().reason).toMatchObject({
      code: 'repository-unreachable',
      message: 'not installed',
    });

    configs.failing = null;
    configs.hasFile = false;
    pullRequests = new InMemoryConfigPullRequests();
    await pick();
    await opening().processDue();

    expect(only().reason?.code).toBe('file-missing');
  });

  it('fails at once on what GitHub rejects for good', async () => {
    configs.failing = null;
    await pick();

    const refusal = new ConfigRepositoryError(
      'github-error',
      'Resource not accessible by integration',
    );
    const warned: unknown[] = [];

    configs.opened = async () => {
      throw refusal;
    };
    await opening({
      ...QUIET,
      warn: (fields) => warned.push(fields),
    }).processDue();

    expect(only()).toMatchObject({
      current: 'failed',
      retries: 0,
      lastCommit: 'commit_1',
    });
    expect(only().reason).toMatchObject({
      code: 'github-error',
      message: 'Resource not accessible by integration',
    });
    // The notice says that its text is in the logs.
    expect(warned).toEqual([{ err: refusal, pullRequestId: only().id.value }]);
  });

  it('records the pull request a lost answer already opened when it tries again', async () => {
    await pick();
    const opened = configs.opened.bind(configs);

    configs.opened = async (...args) => {
      await opened(...args);
      throw new Error('socket hang up');
    };
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opening', retries: 1 });

    configs.opened = opened;
    now = new Date(now.getTime() + 60 * 60_000);
    await opening().processDue();

    expect(only().current).toBe('opened');
    expect(only().url?.value).toBe('https://github.com/acme/platform/pull/1');
    expect(configs.openings).toHaveLength(1);
    expect(configs.commits).toHaveLength(1);
  });

  it('writes its commit again over the one it kept, when no pull request came of it', async () => {
    await pick();
    const { opened } = configs;

    configs.opened = async () => {
      throw new Error('socket hang up');
    };
    await opening().processDue();
    configs.opened = opened;
    now = new Date(now.getTime() + 60 * 60_000);
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opened', lastCommit: 'commit_2' });
    expect(configs.commits.map((each) => each.replacing)).toEqual([
      null,
      'commit_1',
    ]);
  });

  const openedAndLost = async () => {
    await pick();
    await lostOnceOpened(only().id);
  };

  it('takes up the open pull request of an earlier try as it is, and writes nothing on its branch', async () => {
    await openedAndLost();
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opened', number: 1 });
    expect(configs.commits).toHaveLength(1);
    expect(configs.openings).toHaveLength(1);
  });

  it.each([
    {
      holds: 'a commit of Spotlight',
      head: 'commit_1',
      route: { kind: 'canary', days: 9 },
      lastCommit: 'commit_1',
    },
    {
      holds: 'the commit of Spotlight that another server opened it with',
      head: 'commit_7',
      route: { kind: 'canary', days: 9 },
      lastCommit: 'commit_7',
    },
    {
      holds: 'the commit it kept, from before commits had marks',
      head: 'commit_1',
      isMarked: false,
      route: { kind: 'canary', days: 9 },
      lastCommit: 'commit_1',
    },
    {
      holds: 'the commit of a person',
      head: null,
      route: { kind: 'person', because: 'other-commit', days: 9 },
      lastCommit: 'commit_1',
    },
  ] as const)(
    'gives the open pull request of an earlier try the canary only for what it holds: $holds',
    async ({ head, route, lastCommit, ...other }) => {
      outlook = { kind: 'decidable', days: 9, onPass: 'suggest' };
      memory.searches.set(search.id.value, pickedOf(search, true));
      await openedAndLost();
      configs.head = head;
      configs.isMarked = !('isMarked' in other);
      await opening().processDue();

      expect(only()).toMatchObject({
        current: 'opened',
        number: 1,
        canaryRoute: route,
        lastCommit,
      });
    },
  );

  it.each(['closed', 'merged'] as const)(
    'opens no other when somebody %s the pull request before Spotlight knew of it, says so of the time GitHub names, and tells nobody that it opened',
    async (state) => {
      outlook = { kind: 'decidable', days: 9, onPass: 'suggest' };
      memory.searches.set(search.id.value, pickedOf(search, true));
      await openedAndLost();
      configs.statuses.set(1, { state, closedAt: later(9), head: null });
      await opening().processDue();

      expect(only()).toMatchObject({
        current: state,
        number: 1,
        canaryRoute: null,
        basedOn: candidateOf('live', 'x').fingerprint,
        proposing: PROPOSED,
        stateAt: later(9),
        mergedAt: state === 'merged' ? later(9) : null,
      });
      expect(configs.commits).toHaveLength(1);
      expect(configs.openings).toHaveLength(1);
      expect(pullRequests.events.map((each) => each.kind)).toEqual([
        `config-pull-request.${state}`,
      ]);
    },
  );

  it('knows the merged pull request of an earlier try as in effect when the live config has its change already', async () => {
    await openedAndLost();
    configs.statuses.set(1, {
      state: 'merged',
      closedAt: later(9),
      head: null,
    });
    liveIs(PROPOSED, { prompt: TERSE_PROMPT });
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'merged', appliedAt: now });
  });

  it.each([
    { state: 'open', head: 'commit_1', files: ['prompts/build-2.md'], own: [] },
    {
      state: 'merged',
      head: 'commit_1',
      files: ['prompts/build-2.md'],
      own: ['prompts/build-2.md'],
    },
    { state: 'merged', head: 'commit_7', files: [], own: [] },
    { state: 'merged', head: null, files: [], own: [] },
    { state: 'open', head: 'commit_7', files: [], own: [] },
  ] as const)(
    'counts the file an earlier try made as its own only where its $state pull request holds the commit that made it: $head',
    async ({ state, head, files, own }) => {
      editor.answer = {
        ok: true,
        files: [],
        unchecked: [],
        drifted: [],
        cautions: [],
        leftFiles: [
          {
            field: 'prompt',
            path: 'prompts/build.md',
            instead: 'prompts/build-2.md',
          },
        ],
        movedComments: [],
      };
      await openedAndLost();
      configs.statuses.set(1, {
        state,
        closedAt: state === 'open' ? null : later(9),
        head,
      });
      await opening().processDue();

      const known = only();

      expect(known).toMatchObject({
        current: state === 'open' ? 'opened' : state,
        madeFiles: files,
      });
      // The next change writes into these alone, and makes a new file beside any other that somebody may read.
      expect(
        await pullRequests.madeFilesAt(
          known.station.stationId,
          Repository.of('acme/platform'),
        ),
      ).toEqual(own);
    },
  );

  it('forgets the file its own commit made when the pull request holds the commit of another server', async () => {
    outlook = { kind: 'decidable', days: 9, onPass: 'suggest' };
    memory.searches.set(search.id.value, pickedOf(search, true));
    editor.answer = {
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: [],
      leftFiles: [
        {
          field: 'prompt',
          path: 'prompts/build.md',
          instead: 'prompts/build-2.md',
        },
      ],
      movedComments: [],
    };
    await openedAndLost();
    configs.head = 'commit_7';
    await opening().processDue();

    expect(only()).toMatchObject({ lastCommit: 'commit_7', madeFiles: [] });
  });

  it('asks GitHub nothing more about an earlier pull request whose commit made no file', async () => {
    await openedAndLost();
    configs.statusChecks.splice(0);
    await opening().processDue();

    expect(only().current).toBe('opened');
    expect(configs.statusChecks).toEqual([]);
  });

  it('keeps the merge of an earlier try also while the live config cannot be read, and leaves the look at it to the hourly pass', async () => {
    await openedAndLost();
    configs.statuses.set(1, {
      state: 'merged',
      closedAt: later(9),
      head: null,
    });

    const { live } = suppliers.configs;

    suppliers.configs.live = async () => {
      throw new Error('The live config is not read');
    };
    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'merged',
      mergedAt: later(9),
      appliedAt: null,
    });

    suppliers.configs.live = live;
    liveIs(PROPOSED, { prompt: TERSE_PROMPT });
    await reconciling().processDue();

    expect(only().appliedAt).toEqual(now);
  });

  it('takes up the open pull request of an earlier try though the file no longer takes the change, and closes it as stale once the live config moved on', async () => {
    await openedAndLost();
    configs.failing = new Error('The file is not read');
    liveMovedOn();
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opened', number: 1 });

    await following().check(only().id);

    expect(only().closedBecause).toBe('stale');
  });

  it('looks for an earlier pull request only after a try that kept its commit', async () => {
    await pick();
    await opening().processDue();

    expect(configs.lookedFor).toEqual([]);
  });

  it('retries later when GitHub fails, and fails after the last try', async () => {
    configs.failing = new Error('GitHub is down');
    await pick();
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opening', retries: 1 });
    await opening().processDue();
    expect(only().retries).toBe(1);

    for (let retries = 1; retries < MAX_RETRIES; retries += 1) {
      now = new Date(now.getTime() + 24 * 60 * 60_000);
      await opening().processDue();
    }

    expect(only()).toMatchObject({ current: 'failed' });
    expect(only().reason).toMatchObject({
      code: 'github-error',
      message: 'GitHub is down',
    });
  });

  it('counts the try also when it fails with an error that has no text', async () => {
    configs.failing = Object.defineProperty(new Error('x'), 'message', {
      get: () => {
        throw new Error('no message');
      },
    });
    await pick();
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opening', retries: 1 });
  });

  it('fails at once when the line names no source', async () => {
    suppliers.lines.station = async () => ({ ...STATION_VIEW, source: null });
    await pick();
    await opening().processDue();

    expect(only().reason?.code).toBe('no-source');
    expect(editor.edits).toEqual([]);
  });

  it('says the held-out result was still pending when its held-out replay had not finished', async () => {
    const world = replayedWorld(true);
    const pending = replayFor(
      world.set,
      'replay_held_out_terse',
      'candidate_terse',
      world.search.split.heldOutRuns,
    );
    search = world.search;
    search.pullEvents();
    memory.searches.set(search.id.value, search);
    for (const each of [
      ...world.replays.filter((one) => !one.id.equals(pending.id)),
      pending,
    ]) {
      await memory.replayRepository.add(each);
    }

    await pick();
    await opening().processDue();

    expect(configs.openings[0]?.body).toContain(
      'Its held-out replay had not finished when this pull request opened',
    );
  });
});

describe('opening the pull request of a judge proposal (DOP-65)', () => {
  const proposing = async (
    claim = 'The change adds a CHANGELOG.md entry describing it.',
  ) => {
    const live = await liveFrom(suppliers.configs)();
    const proposal = JudgeProposal.start({
      id: JudgeProposalId.of('proposal_1'),
      station: search.station,
      stationKey: 'build',
      setId: search.setId,
      replayId: ReplayId.of('replay_seed'),
      seedCandidateId: CandidateId.of('candidate_live'),
      fingerprint: live.fingerprint,
      rubricVersion: live.scoring.rubricVersion,
      evidence: 'evidence_1',
      claims: live.scoring.judge.claims,
      passThreshold: live.scoring.judge.passThreshold,
      mustHold: [],
      hardened: [],
      tightened: [],
      added: [
        {
          claim,
          themes: [
            {
              key: 'missing-changelog-entry',
              summary:
                'The change was made without adding a CHANGELOG.md entry.',
              corrections: 6,
              tasks: 6,
            },
          ],
          mustHold: true,
        },
      ],
      removed: [],
      kept: [],
      toMark: [],
      estimate: Money.of(0, 'USD'),
      before: figuresOf({
        runs: 12,
        succeeded: 12,
        uncorrectedTasks: 6,
        pairedTasks: 12,
        discordantTasks: 0,
        sentBackRuns: 12,
        sentBackSucceeded: 12,
        sentBackTasks: 6,
      }),
      createdAt: NOW,
    });
    const proposed = proposal.proposed(
      {
        before: proposal.before,
        after: figuresOf({
          runs: 12,
          succeeded: 12,
          uncorrectedTasks: 6,
          pairedTasks: 12,
          discordantTasks: 0,
          sentBackRuns: 12,
          sentBackSucceeded: 0,
          sentBackTasks: 6,
        }),
      },
      [],
      CalibrationStandard.of({}),
      ConfigPullRequestId.of('pr_judge'),
      NOW,
    );

    await memory.proposalRepository.add(proposed);
    await pullRequests.add(
      ConfigPullRequest.proposeJudge({
        id: ConfigPullRequestId.of('pr_judge'),
        proposalId: proposed.id,
        station: search.station,
        stationKey: 'build',
        lineKey: 'delivery',
        source: STATION_VIEW.source,
        at: NOW,
        by: ChangeActor.spotlight(search.workspaceId),
      }),
    );

    return live;
  };

  it('gives the station’s judge the proposed claims on the live block, with both readings in the body', async () => {
    const live = await proposing();

    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'opened',
      branch: 'spotlight/judge-claims-proposal',
      basedOn: live.fingerprint,
      proposing: live.fingerprint,
    });
    expect(editor.edits[0]?.seed).toEqual(live.block);
    expect(editor.edits[0]?.candidate.value).toEqual({
      ...live.block.value,
      judge: expect.objectContaining({
        claims: [
          ...live.scoring.judge.claims,
          'The change adds a CHANGELOG.md entry describing it.',
        ],
        mustHold: ['The change adds a CHANGELOG.md entry describing it.'],
      }) as unknown,
    });
    expect(configs.openings[0]).toMatchObject({
      title: 'build: judge claims the team checks',
    });
    expect(configs.openings[0]?.body).toContain('## Claims to add');
    expect(configs.openings[0]?.body).toContain(
      '“The change adds a CHANGELOG.md entry describing it.” (must hold)',
    );
    expect(configs.openings[0]?.body).toContain(
      '| Replays of first runs people sent back that succeed | 100% (12 of 12) | 0% (0 of 12) | at most 30% |',
    );
  });

  it('counts as applied once its claim is live, also when people wrote the accents of the pattern separately', async () => {
    const fingerprintOf = (block: StationBlock) =>
      StationFingerprint.of(
        createHash('sha256').update(JSON.stringify(block.value)).digest('hex'),
      );

    suppliers.configs.validate = async (_line, _station, block) =>
      partial<Extract<ValidatedCandidate, { ok: true }>>({
        ok: true,
        fingerprint: fingerprintOf(StationBlock.of(block)),
      });

    const live = await proposing(
      claimOfTheme(
        'The change was made without adding a re\u0301sume\u0301 to the cafe\u0301 page.',
      ),
    );

    await opening().processDue();
    await closedOnHost(true);

    expect(only()).toMatchObject({ current: 'merged', appliedAt: null });

    // Terraform joins every accent of what it applies.
    const claim = 'The change adds a résumé to the café page.';
    const applied = withClaims(
      live.block,
      [...live.scoring.judge.claims, claim],
      [claim],
    );

    liveIs(fingerprintOf(applied), applied.value);
    await following().lineChanged(STATION_VIEW.lineId);

    expect(only()).toMatchObject({ current: 'merged', appliedAt: now });
  });

  it('knows its pull request that an earlier try opened, merged and applied before Spotlight knew of it', async () => {
    const live = await proposing();
    const claimed = StationFingerprint.of('f'.repeat(64));

    await lostOnceOpened(only().id);
    configs.statuses.set(1, {
      state: 'merged',
      closedAt: later(9),
      head: null,
    });
    suppliers.candidates.live = async () => ({
      lineKey: 'delivery',
      fingerprint: claimed,
      agentFingerprint: claimed,
      scoring: live.scoring,
      hashes: live.hashes,
    });
    suppliers.configs.validate = async () =>
      partial<Extract<ValidatedCandidate, { ok: true }>>({
        ok: true,
        fingerprint: claimed,
      });
    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'merged',
      basedOn: live.fingerprint,
      proposing: claimed,
      appliedAt: now,
    });
  });

  it('knows its open pull request also when the station takes no such judge any more', async () => {
    const live = await proposing();

    await lostOnceOpened(only().id);
    suppliers.configs.validate = async () => null;
    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'opened',
      basedOn: live.fingerprint,
      proposing: live.fingerprint,
    });
  });

  it('remembers the file it made, as a later edit may change that one', async () => {
    await proposing();
    editor.answer = {
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: [],
      leftFiles: [
        { field: 'judge', path: 'claims/a.md', instead: 'claims/a-2.md' },
      ],
      movedComments: [],
    };
    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'opened',
      madeFiles: ['claims/a-2.md'],
    });
  });

  it('opens a draft a person took, unproved, with what it rests on in the body (R11-P2-93)', async () => {
    const live = await liveFrom(suppliers.configs)();
    const claim =
      'The change updates the hand-written API spec file (openapi.yaml).';

    await memory.proposalRepository.add(
      JudgeProposal.draft({
        id: JudgeProposalId.of('proposal_draft'),
        station: search.station,
        stationKey: 'build',
        setId: search.setId,
        replayId: ReplayId.of('replay_seed'),
        seedCandidateId: CandidateId.of('candidate_live'),
        fingerprint: live.fingerprint,
        rubricVersion: live.scoring.rubricVersion,
        evidence: 'draft_1',
        claims: live.scoring.judge.claims,
        passThreshold: live.scoring.judge.passThreshold,
        mustHold: [],
        added: [
          {
            claim,
            themes: [
              {
                key: 'api-spec-not-updated',
                summary:
                  'The agent skipped updating the hand-written API spec file (openapi.yaml).',
                corrections: 10,
                tasks: 8,
              },
            ],
            mustHold: true,
          },
        ],
        loosened: [],
        before: figuresOf({
          runs: 12,
          succeeded: 12,
          uncorrectedTasks: 6,
          pairedTasks: 12,
          discordantTasks: 0,
          sentBackRuns: 27,
          sentBackSucceeded: 15,
          sentBackTasks: 27,
        }),
        pullRequestId: ConfigPullRequestId.of('pr_draft'),
        currency: 'USD',
        at: NOW,
      }),
    );
    await pullRequests.add(
      ConfigPullRequest.proposeJudge({
        id: ConfigPullRequestId.of('pr_draft'),
        proposalId: JudgeProposalId.of('proposal_draft'),
        station: search.station,
        stationKey: 'build',
        lineKey: 'delivery',
        source: STATION_VIEW.source,
        at: NOW,
        by: BY,
      }),
    );

    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opened' });
    expect(editor.edits[0]?.candidate.value).toEqual({
      ...live.block.value,
      judge: expect.objectContaining({
        claims: [...live.scoring.judge.claims, claim],
        mustHold: [claim],
      }) as unknown,
    });
    expect(configs.openings[0]?.body).toContain('Spotlight did not replay it.');
    expect(configs.openings[0]?.body).toContain(
      'The judge passed 15 of 27 runs people sent back.',
    );
  });

  it('stops when the live config moved on from the one the proposal was proved against', async () => {
    const live = await proposing();

    suppliers.candidates.live = async () => ({
      lineKey: 'delivery',
      fingerprint: StationFingerprint.of('f'.repeat(64)),
      agentFingerprint: StationFingerprint.of('f'.repeat(64)),
      scoring: live.scoring,
      hashes: live.hashes,
    });

    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'failed',
      reason: expect.objectContaining({
        code: 'live-changed',
        message:
          "The station's live config changed while the judge's claims waited for their pull request, so they were written for a config the station no longer runs.",
      }) as unknown,
    });
    expect(editor.edits).toEqual([]);
  });
});

describe('following a config pull request after it opened', () => {
  it('records the canonical repository, GitHub id and number, and the live config it was based on', async () => {
    await opened();

    expect(only().repository?.value).toBe('Acme/Platform');
    expect(only()).toMatchObject({
      current: 'opened',
      number: 1,
      hostId: 101,
      basedOn: FINGERPRINT,
      proposing: PROPOSED,
    });
  });

  it('closes it on GitHub, then comments, once the live config changed to another one', async () => {
    await opened();
    liveMovedOn();
    await following().lineChanged(STATION_VIEW.lineId);

    expect(only()).toMatchObject({
      current: 'closing',
      closedBecause: 'stale',
    });
    expect(await pullRequests.openAtStation(STATION_VIEW.stationId)).toBe(true);

    configs.closeFailing = new Error('GitHub is down');
    await closing().processDue();

    expect(only()).toMatchObject({ current: 'closing', retries: 1 });

    configs.closeFailing = null;
    now = new Date(now.getTime() + 60 * 60_000);
    configs.closedAt = new Date(now.getTime() - 3000);
    await closing().processDue();

    expect(only()).toMatchObject({
      current: 'closed',
      closedBecause: 'stale',
      closeFailure: null,
      // GitHub's time, not Spotlight's.
      stateAt: configs.closedAt,
    });
    expect(configs.closings).toEqual([1]);
    expect(configs.comments).toEqual([
      {
        number: 1,
        body: "Spotlight closed this pull request: the station's live `prompt` changed after the search behind it started.",
      },
    ]);
  });

  it('records the merge instead of closing when GitHub says the pull request already merged', async () => {
    await opened();
    liveMovedOn();
    await following().lineChanged(STATION_VIEW.lineId);
    configs.statuses.set(1, {
      state: 'merged',
      closedAt: later(50),
      head: null,
    });
    await closing().processDue();

    expect(only()).toMatchObject({ current: 'merged' });
    expect(configs.closings).toEqual([]);
  });

  it('records the close without closing again when GitHub says the pull request already closed', async () => {
    await opened();
    liveMovedOn();
    await following().lineChanged(STATION_VIEW.lineId);
    configs.statuses.set(1, {
      state: 'closed',
      closedAt: later(50),
      head: null,
    });
    await closing().processDue();

    expect(only()).toMatchObject({ current: 'closed', closedBecause: 'stale' });
    expect(configs.closings).toEqual([]);
  });

  it('closes as stale with the failure recorded when GitHub refuses the close for good', async () => {
    await opened();
    liveMovedOn();
    await following().lineChanged(STATION_VIEW.lineId);
    configs.closeFailing = new ConfigRepositoryError(
      'repository-unreachable',
      'Spotlight’s GitHub App is not installed.',
    );
    await closing().processDue();

    expect(only()).toMatchObject({ current: 'closed', closedBecause: 'stale' });
    expect(only().closeFailure).toMatchObject({
      code: 'repository-unreachable',
    });
  });

  it('closes as stale with the failure recorded after the last transient failure', async () => {
    await opened();
    liveMovedOn();
    await following().lineChanged(STATION_VIEW.lineId);
    configs.closeFailing = new Error('GitHub is down');

    for (let tries = 0; tries < MAX_RETRIES; tries += 1) {
      await closing().processDue();
      now = new Date(now.getTime() + 24 * 60 * 60_000);
    }

    expect(only()).toMatchObject({ current: 'closed', closedBecause: 'stale' });
    expect(only().closeFailure).toMatchObject({
      code: 'github-error',
      message: 'GitHub is down',
    });
  });

  it('records the close even when the comment fails', async () => {
    await opened();
    liveMovedOn();
    await following().lineChanged(STATION_VIEW.lineId);
    configs.commentFailing = new Error('GitHub is down');
    await closing().processDue();

    expect(only()).toMatchObject({
      current: 'closed',
      closedBecause: 'stale',
      closeFailure: null,
    });
    expect(configs.comments).toEqual([]);
  });

  it('closes it as stale once it opens when the live config changed while it was opening', async () => {
    await pick();
    liveMovedOn();
    await opening().processDue();

    // It says that Spotlight closes it, also when it already does.
    expect(await following().check(only().id)).toBe(true);
    expect(await following().check(only().id)).toBe(true);
    expect(only()).toMatchObject({
      current: 'closing',
      closedBecause: 'stale',
      movedFields: ['prompt'],
    });
  });

  it('keeps it open when a team changed only fields it leaves alone before it opened, as the judge claims of R11-P2-95', async () => {
    await pick();
    liveIs(MOVED_ON, {
      judge: { claims: ['The change keeps the build green.'] },
    });
    await opening().processDue();

    expect(await following().check(only().id)).toBe(false);

    await following().lineChanged(STATION_VIEW.lineId);
    await closing().processDue();

    expect(only()).toMatchObject({ current: 'opened', movedFields: null });
    expect(configs.closings).toEqual([]);
    expect(configs.comments).toEqual([]);
  });

  it('keeps it open when the live config changed only fields it leaves alone after it opened', async () => {
    await opened();
    liveIs(MOVED_ON, { tools: ['checks'] });
    await following().lineChanged(STATION_VIEW.lineId);

    expect(only().current).toBe('opened');
  });

  it('keeps it open when the live config already writes its prompt, whatever else changed', async () => {
    await opened();
    liveIs(MOVED_ON, { prompt: TERSE_PROMPT, tools: ['checks'] });
    await following().lineChanged(STATION_VIEW.lineId);

    expect(only().current).toBe('opened');
  });

  it('closes it as stale on any other live config when the seed or pick of its search is gone', async () => {
    await opened();
    memory.candidates.delete(TERSE.value);
    liveIs(MOVED_ON, { tools: ['checks'] });
    await following().lineChanged(STATION_VIEW.lineId);
    await closing().processDue();

    expect(only()).toMatchObject({
      current: 'closed',
      closedBecause: 'stale',
      movedFields: null,
    });
    expect(configs.comments).toEqual([
      { number: 1, body: staleCommentOf(only()) },
    ]);
    expect(staleCommentOf(only())).toBe(
      "Spotlight closed this pull request: the station's live config changed after the search behind it started.",
    );
  });

  it('keeps it open when the live config became the one it proposes, and records the merge after', async () => {
    await opened();
    liveIs(PROPOSED);
    await following().lineChanged(STATION_VIEW.lineId);

    expect(only().current).toBe('opened');

    await closedOnHost(true);

    expect(only()).toMatchObject({ current: 'merged' });
    expect(configs.closings).toEqual([]);
  });

  it('records a merge that arrives after a stale close', async () => {
    await opened();
    liveMovedOn();
    await following().lineChanged(STATION_VIEW.lineId);
    await closing().processDue();
    await closedOnHost(true);

    expect(only()).toMatchObject({ current: 'merged', closedBecause: null });
  });

  it('records when the station took a merged config, and that an apply bringing back the config it was based on undid it (B2)', async () => {
    await opened();
    liveIs(PROPOSED);
    await closedOnHost(true);

    expect(only()).toMatchObject({
      current: 'merged',
      mergedAt: later(100),
      appliedAt: now,
      revert: null,
    });

    liveMovedOn();
    await following().lineChanged(STATION_VIEW.lineId);

    expect(only().revert).toBeNull();

    liveIs(FINGERPRINT);
    await following().lineChanged(STATION_VIEW.lineId);

    expect(only().revert).toEqual({ at: now, by: null, reason: null });
    expect(
      await pullRequests.mergedOnLine(STATION_VIEW.lineId, later(0)),
    ).toEqual([]);
  });

  it('records a revert pull request of a merged config pull request on GitHub, and none of one still open (B2)', async () => {
    const revertedBy = PullRequestUrl.of(
      'https://github.com/acme/platform/pull/9',
    );
    const reverted = () =>
      following().revertedOnHost({
        ...onHost({ hostId: null }),
        revertedBy,
        reason: 'Builds broke',
      });

    await opened();
    await reverted();

    expect(only()).toMatchObject({ current: 'opened', revert: null });

    await closedOnHost(true);
    await reverted();

    expect(only()).toMatchObject({
      current: 'merged',
      revert: { at: later(100), by: revertedBy, reason: 'Builds broke' },
    });
  });

  it('matches GitHub by workspace and GitHub id, or by repository in any case and number without an id', async () => {
    await opened();
    await closedOnHost(false, { workspaceId: 'workspace_other' });
    await closedOnHost(false, { hostId: 999 });
    await closedOnHost(false, { number: 2, hostId: null });

    expect(only().current).toBe('opened');

    await closedOnHost(false, {
      hostId: null,
      repository: 'ACME/platform',
    });

    expect(only()).toMatchObject({
      current: 'closed',
      closedBecause: 'by-person',
    });
    expect(await pullRequests.openAtStation(STATION_VIEW.stationId)).toBe(
      false,
    );
  });

  it('reopens a pull request reopened on GitHub', async () => {
    await opened();
    await closedOnHost(false);
    await following().reopenedOnHost({
      ...onHost(),
      stateAt: later(101),
    });

    expect(only()).toMatchObject({ current: 'opened', closedBecause: null });
  });

  it('reconciles an opened pull request with GitHub after six hours without a check', async () => {
    await opened();
    configs.statuses.set(1, {
      state: 'closed',
      closedAt: later(50),
      head: null,
    });
    await reconciling().processDue();

    expect(only().current).toBe('opened');

    now = new Date(now.getTime() + 6 * 60 * 60_000 + 1);
    await reconciling().processDue();

    expect(only()).toMatchObject({
      current: 'closed',
      closedBecause: 'by-person',
    });
  });

  it.each([
    ['already runs', PROPOSED, () => now],
    ['does not run yet', FINGERPRINT, () => null],
  ])(
    'records whether the station %s a config whose merge it found out itself',
    async (_whether, live, appliedAt) => {
      await opened();
      liveIs(live);
      configs.statuses.set(1, {
        state: 'merged',
        closedAt: later(50),
        head: null,
      });
      now = new Date(now.getTime() + 6 * 60 * 60_000 + 1);
      await reconciling().processDue();

      expect(only()).toMatchObject({
        current: 'merged',
        mergedAt: later(50),
        appliedAt: appliedAt(),
      });
    },
  );

  it('records the merge though the live config cannot be read, and looks at it again within the hour', async () => {
    await opened();
    const reconcile = reconciling();
    const { live } = suppliers.configs;

    suppliers.configs.live = () => Promise.reject(new Error('no answer'));
    configs.statuses.set(1, {
      state: 'merged',
      closedAt: later(50),
      head: null,
    });
    now = new Date(now.getTime() + 6 * 60 * 60_000 + 1);
    await reconcile.processDue();

    expect(only()).toMatchObject({ current: 'merged', appliedAt: null });

    suppliers.configs.live = live;
    liveIs(PROPOSED);
    now = new Date(now.getTime() + 59 * 60_000);
    await reconcile.processDue();

    expect(only().appliedAt).toBeNull();

    now = new Date(now.getTime() + 60_000);
    await reconcile.processDue();

    expect(only().appliedAt).toEqual(now);
  });

  const twoMerged = () => {
    for (const [nth, id] of ['pr_earlier', 'pr_later'].entries()) {
      pullRequests.stored.set(
        id,
        ConfigPullRequest.pick({
          id: ConfigPullRequestId.of(id),
          searchId: search.id,
          candidateId: TERSE,
          station: search.station,
          stationKey: 'build',
          candidateName: CandidateName.rehydrate('terse'),
          lineKey: 'delivery',
          source: STATION_VIEW.source,
          at: NOW,
          by: BY,
        })
          .open(
            {
              url: PullRequestUrl.of(
                `https://github.com/acme/platform/pull/${nth + 1}`,
              ),
              number: nth + 1,
              hostId: 700 + nth,
              repository: Repository.of('acme/platform'),
              basedOn: FINGERPRINT,
              proposing: PROPOSED,
            },
            later(5),
          )
          .recordHostClose({ merged: true, at: later(9) }),
      );
    }
  };

  it('records that a station took a config when that of another cannot be saved', async () => {
    twoMerged();
    liveIs(PROPOSED);
    const save = pullRequests.save.bind(pullRequests);
    const saving = vi
      .spyOn(pullRequests, 'save')
      .mockImplementation((changed) =>
        changed.id.value === 'pr_earlier'
          ? Promise.reject(new Error('refused'))
          : save(changed),
      );

    await reconciling().processDue();
    saving.mockRestore();

    expect(pullRequests.stored.get('pr_earlier')?.appliedAt).toBeNull();
    expect(pullRequests.stored.get('pr_later')?.appliedAt).toEqual(now);
  });

  const unreadable = (id: string) => {
    const find = pullRequests.find.bind(pullRequests);

    return vi
      .spyOn(pullRequests, 'find')
      .mockImplementation((asked) =>
        asked.value === id
          ? Promise.reject(new Error('unreadable'))
          : find(asked),
      );
  };

  it('records that a station took a config when that of another cannot be read', async () => {
    twoMerged();
    liveIs(PROPOSED);
    const reading = unreadable('pr_earlier');

    await reconciling().processDue();
    reading.mockRestore();

    expect(pullRequests.stored.get('pr_later')?.appliedAt).toEqual(now);
  });

  it.each([
    [
      'only warns',
      'sent no answer',
      new UpstreamError('GET /pulls/1', 'no answer'),
      0,
    ],
    [
      'only warns',
      'gives no access to the repository',
      new ConfigRepositoryError('repository-unreachable', 'not connected'),
      0,
    ],
    [
      'reports',
      'gave something Spotlight cannot take',
      new PaddedNameError('padded'),
      1,
    ],
  ])('%s when GitHub %s', async (_does, _what, error, reports) => {
    await opened();
    now = new Date(now.getTime() + 6 * 60 * 60_000 + 1);
    configs.statusOf = () => Promise.reject(error);
    const { apart, reported } = entriesApart(clock.now);

    await reconciling(apart).processDue();

    expect(reported).toHaveLength(reports);
  });

  it('checks others with GitHub in the place of those that cannot be read', async () => {
    await opened();
    const good = only().id.value;
    const due = vi.spyOn(pullRequests, 'dueForCheck');
    const bad = ConfigPullRequestId.of('pr_bad');
    due.mockImplementation(async (_before, _limit, except) =>
      except.length === 0
        ? [{ id: bad, workspaceId: only().workspaceId }]
        : [only()],
    );
    const reading = unreadable('pr_bad');
    configs.statuses.set(1, {
      state: 'closed',
      closedAt: later(50),
      head: null,
    });
    now = new Date(now.getTime() + 6 * 60 * 60_000 + 1);
    const reconcile = reconciling();

    await reconcile.processDue();
    await reconcile.processDue();
    reading.mockRestore();
    due.mockRestore();

    expect(pullRequests.stored.get(good)).toMatchObject({ current: 'closed' });
  });

  it('reads the live config of a station once for all its merged pull requests', async () => {
    twoMerged();
    liveIs(PROPOSED);

    const { live } = suppliers.configs;
    let reads = 0;

    suppliers.configs.live = (...args) => {
      reads += 1;
      return live(...args);
    };
    await reconciling().processDue();

    expect(reads).toBe(1);
    expect(
      [...pullRequests.stored.values()].map((each) => each.appliedAt),
    ).toEqual([now, now]);
  });

  it('records a check when GitHub says it is still open', async () => {
    await opened();
    now = new Date(now.getTime() + 6 * 60 * 60_000 + 1);
    await reconciling().processDue();

    expect(only()).toMatchObject({ current: 'opened', checkedAt: now });
  });

  it('asks GitHub once about a pull request that two control planes find due at the same time', async () => {
    await opened();
    now = new Date(now.getTime() + 6 * 60 * 60_000 + 1);
    configs.statuses.set(1, {
      state: 'merged',
      closedAt: later(50),
      head: null,
    });
    configs.statusChecks.length = 0;

    await Promise.all([reconciling().processDue(), reconciling().processDue()]);

    expect(configs.statusChecks).toEqual([1]);
    expect(only().current).toBe('merged');
  });

  it('records the check before it asks GitHub, so a failed ask waits six hours like any other', async () => {
    await opened();
    now = new Date(now.getTime() + 6 * 60 * 60_000 + 1);
    const checkedWhenAsked: (Date | null)[] = [];
    configs.statusOf = async () => {
      checkedWhenAsked.push(only().checkedAt);
      throw new Error('GitHub is down');
    };
    await reconciling().processDue();

    expect(checkedWhenAsked).toEqual([now]);

    await reconciling().processDue();

    expect(checkedWhenAsked).toHaveLength(1);
    expect(only()).toMatchObject({ current: 'opened', checkedAt: now });
  });

  it('withdraws a pick as pull-request-open when another config pull request is open at its station, so it waits for that one (R11-P1-104)', async () => {
    const world = replayedWorld(true);
    const runIds = searchRunIds();
    const finished = world.search.heldOut.reduce(
      (each, held) =>
        each.recordReplayEndState(
          held.replay.replayId,
          'finished',
          charged,
          later(2),
          runIds,
          true,
        ),
      world.search,
    );

    expect(finished.current).toBe('finished');

    search = finished.picked({ outcome: 'picked', candidateId: TERSE });
    search.pullEvents();
    memory.searches.set(search.id.value, search);
    await pullRequests.add(
      ConfigPullRequest.pick({
        id: ConfigPullRequestId.of('pr_elsewhere'),
        searchId: SearchId.of('search_elsewhere'),
        candidateId: TERSE,
        station: search.station,
        stationKey: 'build',
        candidateName: CandidateName.rehydrate('other'),
        lineKey: 'delivery',
        source: {
          repository: Repository.of('acme/platform'),
          path: 'teams/core/delivery.tf',
        },
        at: NOW,
        by: ChangeActor.spotlight(search.workspaceId),
      }),
    );

    await pick();

    expect(memory.searches.get(search.id.value)?.pick).toEqual({
      outcome: 'declined',
      reason: 'pull-request-open',
      decidedAt: now,
    });
    expect(pullRequests.stored.size).toBe(1);
  });

  it('remembers a config closed on GitHub and restarts the cooldown, forgets it when reopened, and records when a merge improved the station', async () => {
    const schedule = StationSearchSchedule.create({
      station: search.station,
      setId: search.setId,
      at: NOW,
    });
    const pullRequestId = ConfigPullRequestId.of('pr_1');
    const closedBy = (because: 'stale' | 'by-person') =>
      new ConfigPullRequestClosed(
        pullRequestId,
        search.workspaceId,
        search.teamId,
        STATION_VIEW.stationId,
        because,
        FINGERPRINT,
        PROPOSED,
        later(50),
      );

    memory.schedules.set(STATION_VIEW.stationId.value, schedule);
    await schedules().rejected(closedBy('stale'));

    expect(
      memory.schedules.get(STATION_VIEW.stationId.value)?.rejected,
    ).toEqual([]);

    await schedules().rejected(closedBy('by-person'));
    await schedules().improved(
      new ConfigPullRequestMerged(
        pullRequestId,
        search.workspaceId,
        search.teamId,
        STATION_VIEW.stationId,
        later(60),
      ),
    );

    expect(memory.schedules.get(STATION_VIEW.stationId.value)).toMatchObject({
      rejected: [PROPOSED],
      rejectedAgainst: FINGERPRINT,
      lastRejectedAt: later(50),
      cooldownFrom: later(50),
      lastImprovedAt: later(60),
    });

    await schedules().reopened(
      new ConfigPullRequestReopened(
        pullRequestId,
        search.workspaceId,
        search.teamId,
        STATION_VIEW.stationId,
        'by-person',
        PROPOSED,
        later(70),
      ),
    );

    expect(memory.schedules.get(STATION_VIEW.stationId.value)).toMatchObject({
      rejected: [],
      lastRejectedAt: later(50),
    });
  });

  it('rejects a reverted config against the config it went back to, before or after the revert applies, and nothing once the live config moved on elsewhere (C1)', async () => {
    const reverted = new ConfigPullRequestReverted(
      ConfigPullRequestId.of('pr_1'),
      search.workspaceId,
      search.teamId,
      STATION_VIEW.stationId,
      null,
      later(80),
      FINGERPRINT,
      PROPOSED,
    );
    const fresh = () =>
      memory.schedules.set(
        STATION_VIEW.stationId.value,
        StationSearchSchedule.create({
          station: search.station,
          setId: search.setId,
          at: NOW,
        }),
      );

    fresh();
    liveIs(FINGERPRINT);
    await schedules().reverted(reverted);

    expect(memory.schedules.get(STATION_VIEW.stationId.value)).toMatchObject({
      rejected: [PROPOSED],
      rejectedAgainst: FINGERPRINT,
      lastRejectedAt: later(80),
    });

    fresh();
    liveIs(PROPOSED);
    await schedules().reverted(reverted);

    expect(
      memory.schedules.get(STATION_VIEW.stationId.value)?.rejected,
    ).toEqual([PROPOSED]);

    fresh();
    liveMovedOn();
    await schedules().reverted(reverted);

    expect(
      memory.schedules.get(STATION_VIEW.stationId.value)?.rejected,
    ).toEqual([]);
  });
});

describe('a pick the file in the repository stops', () => {
  const conflict = ConfigPullRequestReason.of({
    code: 'base-changed',
    message:
      '`prompt` changed in the repository, and the edit changes it too. The file no longer has the value that the edit starts from.',
    attribute: 'prompt',
  });

  beforeEach(() => {
    liveIs(FINGERPRINT);
  });

  it('opens on top of a file that drifted only where the change leaves it alone, and says so in the body', async () => {
    editor.answer = {
      ok: true,
      files: [{ path: 'teams/core/delivery.tf', content: 'edited\n' }],
      unchecked: [],
      cautions: [],
      leftFiles: [],
      movedComments: [],
      drifted: [
        { field: 'model', values: { applied: 'sonnet', inFile: 'opus' } },
        {
          field: 'prompt',
          values: { applied: 'Review it.\n', inFile: 'Review.\n' },
        },
        { field: 'judge', values: null },
      ],
    };
    await pick();
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opened' });
    expect(configs.openings[0]?.body).toContain(
      '## The file differs from the live config',
    );
    expect(configs.openings[0]?.body).toContain(
      [
        '| `model` | `sonnet` | `opus` |',
        '| `prompt` | 11 characters | 8 characters |',
        '| `judge` | differs | differs |',
      ].join('\n'),
    );
  });

  it('keeps a pick whose change conflicts with the file, holds the station, and tells the team', async () => {
    editor.answer = { ok: false, reason: conflict };
    await pick();
    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'blocked',
      reason: conflict,
      blockedSince: now,
      dueAt: new Date(now.getTime() + BLOCKED_RETRY_MS),
    });
    expect(await pullRequests.openAtStation(search.station.stationId)).toBe(
      true,
    );
    expect(
      pullRequests.events.filter(
        (each) => each instanceof ConfigPullRequestBlocked,
      ),
    ).toHaveLength(1);
    expect(configs.openings).toEqual([]);

    now = new Date(now.getTime() + BLOCKED_RETRY_MS);
    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'blocked',
      blockedSince: later(10),
    });
    expect(
      pullRequests.events.filter(
        (each) => each instanceof ConfigPullRequestBlocked,
      ),
    ).toHaveLength(1);
  });

  it('opens a blocked pick once the line is applied or a pull request merges into its repository and the file lets it', async () => {
    editor.answer = { ok: false, reason: conflict };
    await pick();
    await opening().processDue();

    editor.answer = {
      ok: true,
      files: [{ path: 'teams/core/delivery.tf', content: 'edited\n' }],
      unchecked: [],
      drifted: [],
      cautions: [],
      leftFiles: [],
      movedComments: [],
    };
    await closedOnHost(true, { repository: 'acme/other', number: 7 });
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'blocked' });

    await closedOnHost(true, { repository: 'ACME/platform', number: 7 });
    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'opened',
      url: PullRequestUrl.of('https://github.com/acme/platform/pull/1'),
    });

    pullRequests = new InMemoryConfigPullRequests();
    configs = new FakeConfigs();
    editor.answer = { ok: false, reason: conflict };
    await pick();
    await opening().processDue();
    editor.answer = {
      ok: true,
      files: [{ path: 'teams/core/delivery.tf', content: 'edited\n' }],
      unchecked: [],
      drifted: [],
      cautions: [],
      leftFiles: [],
      movedComments: [],
    };
    await following().lineChanged(search.station.lineId);
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'opened' });
  });

  it('fails a blocked pick once the live config moved on from the one it was tested against', async () => {
    editor.answer = { ok: false, reason: conflict };
    await pick();
    await opening().processDue();
    liveIs(PROPOSED);
    await following().lineChanged(search.station.lineId);
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'failed' });
    expect(only().reason?.code).toBe('live-changed');
  });

  it('gives a blocked pick up after a week, and fails at once what no file change can fix', async () => {
    editor.answer = { ok: false, reason: conflict };
    await pick();
    await opening().processDue();
    now = new Date(now.getTime() + BLOCKED_FOR_MS);
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'failed' });
    expect(only().reason?.message).toBe(
      `Spotlight kept the pick for 7 days, but could not write it onto the file in the repository. ${conflict.message}`,
    );

    pullRequests = new InMemoryConfigPullRequests();
    editor.answer = {
      ok: false,
      reason: ConfigPullRequestReason.of({
        code: 'edit-failed',
        message: 'Edit it manually in the Terraform source.',
      }),
    };
    await pick();
    await opening().processDue();

    expect(only()).toMatchObject({ current: 'failed' });
  });
});

describe('opening the pull request that raises a written ceiling (R11 F1)', () => {
  const usd = (amount: number) => Money.of(amount, 'USD');
  const policyOf = (ceiling: number, ceilingOnStation: boolean) =>
    SearchPolicy.of({
      enabled: true,
      monthlyCeiling: null,
      currency: 'USD',
      ceiling,
      ceilingOnStation,
      periodMilliseconds: 1,
      onAlert: true,
      cooldownMilliseconds: 1,
      agent: null,
      iterations: null,
      repeats: null,
      objective: null,
      requestsPerDay: 3,
    });
  const monthOf = (monthlyCeiling: number | null) =>
    SearchPolicy.of({
      enabled: true,
      monthlyCeiling,
      currency: 'USD',
      ceiling: 10,
      periodMilliseconds: 1,
      onAlert: true,
      cooldownMilliseconds: 1,
      agent: null,
      iterations: null,
      repeats: null,
      objective: null,
      requestsPerDay: 3,
    });
  const proposing = async (raise: CeilingRaise | null) => {
    await pullRequests.add(
      ConfigPullRequest.proposeCeiling({
        id: ConfigPullRequestId.of('pr_ceiling'),
        raise: present(raise),
        station: search.station,
        stationKey: 'build',
        lineKey: 'delivery',
        source: STATION_VIEW.source,
        at: NOW,
        by: ChangeActor.spotlight(search.workspaceId),
      }),
    );
  };

  it('raises the line’s replay_check ceiling to what the refused calibration prices, leaving the station’s config as it was', async () => {
    suppliers.lines.threshold = ReplayThreshold.of({
      maxRegressions: 0,
      ceiling: 10,
      currency: 'USD',
      minGain: 0.05,
    });
    const live = await liveFrom(suppliers.configs)();

    await proposing(suppliers.lines.threshold.raiseTo(usd(20.3)));
    await opening().processDue();

    expect(only()).toMatchObject({
      current: 'opened',
      basedOn: live.fingerprint,
      proposing: live.fingerprint,
    });
    expect(only().branch).toMatch(/^spotlight\/replay-check-ceiling-21-/);
    expect(editor.raises[0]).toMatchObject({
      lineKey: 'delivery',
      stationKey: null,
      raise: { ceiling: 'replay_check', from: usd(10), to: usd(21) },
    });
    expect(configs.openings[0]?.title).toBe(
      'Raise the delivery line’s replay_check ceiling to 21 USD',
    );
  });

  it('says in the body that Spotlight cannot tell whose line it raises', async () => {
    editor.answer = {
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: ['owner-unknown'],
      leftFiles: [],
      movedComments: [],
    };
    suppliers.lines.search = policyOf(10, true);

    await proposing(suppliers.lines.search.raiseTo(usd(20.3)));
    await opening().processDue();

    expect(configs.openings[0]?.body).toContain('## Check whose line this is');
  });

  it('raises the station’s own search ceiling where the station writes it', async () => {
    suppliers.lines.search = policyOf(10, true);

    await proposing(suppliers.lines.search.raiseTo(usd(20.3)));
    await opening().processDue();

    expect(editor.raises[0]).toMatchObject({
      stationKey: 'build',
      raise: { ceiling: 'search', onStation: true, to: usd(21) },
    });
    expect(configs.openings[0]?.title).toBe(
      'Raise the build station’s search ceiling to 21 USD',
    );
  });

  it('raises the line’s written monthly_ceiling, or writes a sized one, for a calibration paused on the month (R11-P2-86)', async () => {
    suppliers.lines.search = monthOf(40);
    await proposing(suppliers.lines.search.monthRaiseTo(usd(55.62)));
    await opening().processDue();

    expect(only().current).toBe('opened');
    expect(only().branch).toMatch(/^spotlight\/monthly-ceiling-56-/);
    expect(editor.raises[0]).toMatchObject({
      stationKey: null,
      raise: { ceiling: 'search_month', from: usd(40), to: usd(56) },
    });
    expect(configs.openings[0]?.title).toBe(
      'Raise the delivery line’s monthly_ceiling to 56 USD',
    );
  });

  it('writes a sized monthly_ceiling the paused calibration needs, and opens nothing once the line writes enough', async () => {
    suppliers.lines.search = monthOf(null);
    await proposing(suppliers.lines.search.monthRaiseTo(usd(37.04)));
    await opening().processDue();

    expect(editor.raises[0]).toMatchObject({
      raise: { ceiling: 'search_month', from: null, to: usd(38) },
    });
    expect(configs.openings[0]?.title).toBe(
      'Write the delivery line’s monthly_ceiling to 38 USD',
    );
    expect(configs.openings[0]?.body).toContain(
      'A calibration at the build station paused: the delivery line’s monthly_ceiling, which Spotlight sizes, holds less than the 38 USD its judging needs this month.',
    );
  });

  it('opens nothing once the live ceiling already pays for the start', async () => {
    suppliers.lines.search = policyOf(10, false);
    const raise = suppliers.lines.search.raiseTo(usd(20.3));
    suppliers.lines.search = policyOf(25, false);

    await proposing(raise);
    await opening().processDue();

    expect(only().current).toBe('failed');
    expect(only().reason?.code).toBe('live-changed');
    expect(editor.raises).toEqual([]);
  });
});

describe('opening the revert of a pick that made the station worse (R11-P3-45)', () => {
  // A team's judge claims, changed after the search started: a field neither the pick nor its revert writes.
  const OWN_CLAIMS = { judge: { claims: ['The build stays green.'] } };

  const proposeRevert = async () => {
    const pick = [...pullRequests.stored.values()].find(
      (each) => each.reverts === null,
    );

    return new ConfigReverts(
      pullRequests,
      suppliers.lines,
      IDS,
      clock,
      TRANSACTION,
    ).propose({
      workspaceId: STATION_VIEW.workspaceId.value,
      pullRequest: present(present(pick).url).value,
    });
  };

  const revertNow = () =>
    present(
      [...pullRequests.stored.values()].find((each) => each.reverts !== null),
    );

  const pickNow = () =>
    present(
      [...pullRequests.stored.values()].find((each) => each.reverts === null),
    );

  // The pick merges while the live config differs from its seed in the judge claims only, as qa-tidepool#1049 would have (R11-P2-95).
  const mergedBesideOwnClaims = async () => {
    liveIs(MOVED_ON, OWN_CLAIMS);
    await opened();
    await closedOnHost(true);

    expect(pickNow()).toMatchObject({ current: 'merged', appliedAt: null });

    liveIs(StationFingerprint.of('d'.repeat(64)), {
      ...OWN_CLAIMS,
      prompt: TERSE_PROMPT,
    });
    await following().lineChanged(STATION_VIEW.lineId);
  };

  it('takes effect, and can be reverted, once the live config has the prompt it writes beside the team’s own judge claims (R11-P2-95)', async () => {
    await mergedBesideOwnClaims();

    expect(pickNow()).toMatchObject({ appliedAt: now, revertable: true });
    expect(await proposeRevert()).toMatchObject({ outcome: 'proposed' });
  });

  it('counts a merged pick undone once its prompt is back as the seed had it, whatever else the live config keeps (R11-P2-95)', async () => {
    await mergedBesideOwnClaims();
    liveIs(StationFingerprint.of('f'.repeat(64)), {
      judge: { claims: ['Another claim.'] },
      prompt: undefined,
    });
    await following().lineChanged(STATION_VIEW.lineId);

    expect(pickNow().revert).toEqual({ at: now, by: null, reason: null });
  });

  it('counts a merged revert in effect once the prompt the pick wrote is gone, beside the team’s own judge claims (R11-P2-95)', async () => {
    await mergedBesideOwnClaims();
    await proposeRevert();
    await opening().processDue();
    await following().closedOnHost({ ...onHost({ number: 2 }), merged: true });

    expect(revertNow()).toMatchObject({ current: 'merged', appliedAt: null });

    liveIs(StationFingerprint.of('f'.repeat(64)), {
      ...OWN_CLAIMS,
      prompt: undefined,
    });
    await following().lineChanged(STATION_VIEW.lineId);

    expect(revertNow().appliedAt).toEqual(now);
  });

  it('knows its pull request that an earlier try opened and somebody merged, though the pick is undone already', async () => {
    await mergedBesideOwnClaims();
    await proposeRevert();
    await lostOnceOpened(revertNow().id);
    configs.statuses.set(2, {
      state: 'merged',
      closedAt: later(9),
      head: null,
    });
    liveIs(StationFingerprint.of('f'.repeat(64)), {
      ...OWN_CLAIMS,
      prompt: undefined,
    });
    await following().lineChanged(STATION_VIEW.lineId);

    expect(pickNow().revertable).toBe(false);

    await opening().processDue();

    expect(revertNow()).toMatchObject({
      current: 'merged',
      basedOn: pickNow().proposing,
      proposing: pickNow().basedOn,
      appliedAt: now,
    });
  });

  it('says in the body that the file has the prompt from before the change', async () => {
    await mergedBesideOwnClaims();
    editor.answer = {
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: [],
      leftFiles: [
        { field: 'prompt', path: 'prompts/a.md', instead: 'prompts/a-2.md' },
      ],
      movedComments: [],
    };
    await proposeRevert();
    await opening().processDue();

    expect(configs.openings[1]?.body).toContain(
      'The prompt from before the change is in `prompts/a-2.md`. Spotlight left `prompts/a.md` unchanged',
    );
  });

  it('tells the next edit which files the merged ones made, and nothing of one that did not merge', async () => {
    editor.answer = {
      ok: true,
      files: [],
      unchecked: [],
      drifted: [],
      cautions: [],
      leftFiles: [
        { field: 'prompt', path: 'prompts/a.md', instead: 'prompts/a-2.md' },
        { field: 'description', path: 'about.md', instead: null },
      ],
      movedComments: [],
    };
    await mergedBesideOwnClaims();
    await proposeRevert();
    await opening().processDue();

    expect(editor.edits.map((each) => each.madeFiles)).toEqual([
      [],
      ['prompts/a-2.md'],
    ]);
    expect(
      await pullRequests.madeFilesAt(
        STATION_VIEW.stationId,
        Repository.of('ACME/platform'),
      ),
    ).toEqual(['prompts/a-2.md']);

    // The revert made the same file again, but it is still open.
    expect(revertNow()).toMatchObject({
      current: 'opened',
      madeFiles: ['prompts/a-2.md'],
    });
  });

  it('keeps the revert open across a change to a field it leaves alone, and closes it once the prompt it writes back moves on (R11-P2-95)', async () => {
    await mergedBesideOwnClaims();
    await proposeRevert();
    await opening().processDue();
    await following().check(revertNow().id);

    expect(revertNow().current).toBe('opened');

    liveIs(StationFingerprint.of('f'.repeat(64)), {
      judge: { claims: ['Another claim.'] },
    });
    await following().lineChanged(STATION_VIEW.lineId);
    await closing().processDue();

    expect(revertNow().current).toBe('opened');

    liveIs(StationFingerprint.of('1'.repeat(64)), {
      prompt: 'Build it, differently.',
    });
    await following().lineChanged(STATION_VIEW.lineId);
    await closing().processDue();

    expect(revertNow()).toMatchObject({
      current: 'closed',
      closedBecause: 'stale',
      movedFields: ['prompt'],
    });
    expect(configs.comments).toEqual([
      {
        number: 2,
        body: "Spotlight closed this pull request: the station's live `prompt` changed after the pick it undoes took effect.",
      },
    ]);
  });

  it('writes the seed back over the live pick, and proposes the config it was based on', async () => {
    await opened();
    liveIs(PROPOSED);
    await closedOnHost(true);

    const pick = only();
    const proposed = await new ConfigReverts(
      pullRequests,
      suppliers.lines,
      IDS,
      clock,
      TRANSACTION,
    ).propose({
      workspaceId: STATION_VIEW.workspaceId.value,
      pullRequest: present(pick.url).value,
    });

    expect(proposed).toMatchObject({ outcome: 'proposed' });

    await opening().processDue();

    const revert = present(
      [...pullRequests.stored.values()].find((each) => each.reverts !== null),
    );
    const seed = present(memory.candidates.get(search.seed.candidateId.value));
    const picked = present(memory.candidates.get(TERSE.value));

    expect(revert).toMatchObject({
      current: 'opened',
      basedOn: PROPOSED,
      proposing: seed.fingerprint,
    });
    expect(itemAt(editor.edits, editor.edits.length - 1)).toMatchObject({
      seed: picked.block,
      candidate: seed.block,
    });
    const revertOpening = present(
      itemAt(configs.openings, configs.openings.length - 1),
    );

    expect(revertOpening.title).toBe(
      `Revert ${pick.candidateName.value} at the build station`,
    );
    expect(revertOpening.body).toContain(
      `Spotlight's change in ${present(pick.url).value} made the build station worse, so merging this brings back the config from before it.`,
    );
  });
});
