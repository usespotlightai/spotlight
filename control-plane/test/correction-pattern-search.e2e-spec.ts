import { randomUUID } from 'node:crypto';

import {
  CORRECTION_GROUPER,
  type CorrectionGrouperPort,
} from '@maintenance/application/ports/correction-grouper.port';
import { GroupCorrections } from '@maintenance/application/services/group-corrections.service';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import { reported } from '@maintenance/domain/aggregates/grouping-spend.aggregate';
import {
  CORRECTIONS,
  type CorrectionRepository,
} from '@maintenance/domain/repositories/correction.repository';
import { patternClassification } from '@maintenance/domain/value-objects/correction-classification.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { AdvanceSearches } from '@replays/application/services/advance-searches.service';
import { CollectGateTasks } from '@replays/application/services/collect-gate-tasks.service';
import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { firstOf } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { and, eq, inArray } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { activeSearchAt, policyAt } from './support/auto-searches';
import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  anOriginal,
  app,
  BUILD,
  createSet,
  DELIVERY,
  db,
  drained,
  endedSearchRun,
  github,
  judged,
  leasedSearchRun,
  liveBlock,
  type Original,
  openSearchFlow,
  proposing,
  searchedAt,
  searchOf,
  searchRow,
  searchState,
  team,
  tenTasks,
  WITHIN,
} from './support/search-flow';

const MISTAKE =
  'The agent changes the API but leaves the RUNBOOK describing the old behaviour';

// The grouper names every correction as the one station mistake.
const grouper: CorrectionGrouperPort = {
  group: async (request) => ({
    status: 'grouped',
    classifications: new Map(
      request.corrections.map((each) => [
        each.id,
        patternClassification({
          key: 'stale-runbook',
          summary: MISTAKE,
          type: 'station',
          concerns: 'change',
        }),
      ]),
    ),
    sameMistakes: [],
    charge: reported({ amount: 0.01, currency: 'USD' }),
  }),
  roundOf: () => null,
};

openSearchFlow((module) =>
  module.overrideProvider(CORRECTION_GROUPER).useValue(grouper),
);

const ungrouped = (tasks: readonly Original[]) =>
  db
    .select({ taskId: schema.taskGrouping.taskId })
    .from(schema.taskGrouping)
    .where(
      and(
        inArray(
          schema.taskGrouping.taskId,
          tasks.map((each) => each.taskId),
        ),
        eq(schema.taskGrouping.pending, true),
      ),
    );

// A person sends the task's accepted work back for the mistake, and the task is decided and grouped.
const corrected = async (tasks: readonly Original[]): Promise<void> => {
  const corrections = app.get<CorrectionRepository>(CORRECTIONS);

  for (const each of tasks) {
    await corrections.add(
      Correction.noted({
        id: CorrectionId.of(randomUUID()),
        workspaceId: team.workspaceId,
        teamId: team.teamId,
        lineId: LineId.of(DELIVERY),
        stationId: StationId.of(BUILD),
        taskId: TaskId.of(each.taskId),
        runId: RunId.of(each.runId),
        source: 'sent-back',
        key: 'sent-back:1',
        text: 'The RUNBOOK still says the old endpoint. Update it with the change.',
        place: null,
        pair: null,
        reviewedHead: null,
        notePosition: null,
        author: team.owner,
        at: new Date(),
      }),
    );
    await app.get(RecordCorrections).decided(TaskId.of(each.taskId));
  }
  await eventually(async () => {
    await app.get(GroupCorrections).processDue();
    await app.get(GroupCorrections).idle();

    return (await ungrouped(tasks)).length === 0;
  }, WITHIN);
};

const candidateOfReplay = async (replayId: string): Promise<string | null> =>
  firstOf(
    await db
      .select({ candidateId: schema.replay.candidateId })
      .from(schema.replay)
      .where(eq(schema.replay.id, replayId)),
  )?.candidateId ?? null;

describe('a station people keep correcting for the same mistake', () => {
  it('surfaces the corrections as a pattern, searches it on a claim a judge marks once per run, gates the fix on new corrected tasks and opens a config pull request for it', async () => {
    await policyAt(searchedAt(), {
      iterations: 1,
      ceiling: 60,
      requestsPerDay: 10,
    });

    const twenty = [...tenTasks];

    while (twenty.length < 20) {
      twenty.push(await anOriginal());
    }
    await createSet(twenty);

    const filing = (file: 'ask' | 'automatic') =>
      db
        .update(schema.line)
        .set({
          maintenance: {
            enabled: true,
            station: 'build',
            maxOpen: 2,
            file,
            search: 'automatic',
          },
        })
        .where(eq(schema.line.id, DELIVERY));
    const patternTasks = twenty.slice(0, 4);

    await filing('ask');
    await corrected(patternTasks);
    await filing('automatic');
    await app.get(PatternFiling).fillSlots(LineId.of(DELIVERY));

    const started = await eventually(
      async () => (await activeSearchAt(searchedAt())) ?? null,
      WITHIN,
    );
    const aim = (await searchRow(started.id))?.aim;

    expect(aim).toMatchObject({
      gate: 'conditional',
      proof: 'replay',
      claim: `The run does the work its task asks for, without this mistake people kept correcting in this station's work: ${MISTAKE}`,
    });
    expect([...(aim?.tasks ?? [])].sort()).toEqual(
      patternTasks.map((each) => each.taskId).sort(),
    );
    expect(JSON.parse(aim?.code ?? '{}')).toMatchObject({
      mode: 'judged-claim',
    });

    // The live config makes the mistake on the tasks people corrected, and on the new ones they correct later; no proposal makes it.
    const mistaken = new Set(patternTasks.map((each) => each.runId));
    const plan = async (
      replayId: string,
      _repeat: number,
      original: string,
    ) => ({
      score: 3,
      cost: 0.1,
      mistake:
        mistaken.has(original) &&
        (await candidateOfReplay(replayId)) === started.seedCandidateId,
    });

    await drained(plan);

    const agent = await leasedSearchRun(started.id, 1);
    const block = await liveBlock();

    await proposing(agent, {
      name: 'keep-the-runbook',
      hypothesis:
        'Telling the agent to update the RUNBOOK with every API change stops the send-backs.',
      station: {
        ...block,
        prompt: 'Build it. Update the RUNBOOK whenever you change the API.',
      },
    }).expect(201);
    await endedSearchRun(agent);
    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(plan);
      await judged();
      return (await searchState(started.id)) === 'waiting';
    }, WITHIN);

    const waiting = await searchRow(started.id);

    expect(waiting?.aim?.reproduction).toMatchObject({
      tasks: 4,
      otherShown: 0,
    });
    expect(waiting?.aim?.reproduction?.shown).toBe(
      waiting?.aim?.reproduction?.scored,
    );

    // Six new tasks people correct for the same mistake after the evidence was frozen.
    const fresh: Original[] = [];

    for (let made = 0; made < 6; made += 1) {
      fresh.push(await anOriginal());
    }
    for (const each of fresh) {
      mistaken.add(each.runId);
    }
    await corrected(fresh);
    await app.get(CollectGateTasks).lookNow();

    expect(
      (await searchRow(started.id))?.gate?.tasks
        .map((each) => each.taskId)
        .sort(),
    ).toEqual(fresh.map((each) => each.taskId).sort());

    await eventually(async () => {
      await app.get(AdvanceSearches).processDue();
      await drained(plan);
      await judged();
      return (await searchState(started.id)) === 'finished';
    }, WITHIN);

    expect(
      await eventually(async () => (await searchOf(started.id)).pick, WITHIN),
    ).toMatchObject({ outcome: 'picked', name: 'keep-the-runbook' });
    expect(
      firstOf((await searchRow(started.id))?.pick?.proofs ?? [])?.pattern,
    ).toMatchObject({ wins: 6, losses: 0, passes: true });

    // Each judged run of the search had the claim marked once (R11-P1-78).
    const marks = await db
      .select({
        claimJudgings: schema.replayEntry.claimJudgings,
        claimMarks: schema.replay.claimMarks,
      })
      .from(schema.replayEntry)
      .innerJoin(
        schema.replay,
        eq(schema.replay.id, schema.replayEntry.replayId),
      )
      .where(eq(schema.replay.searchId, started.id));

    expect(marks.some((each) => each.claimJudgings.length === 1)).toBe(true);
    expect(
      marks.every(
        (each) =>
          each.claimMarks === 1 &&
          (each.claimJudgings.length === 0 || each.claimJudgings.length === 1),
      ),
    ).toBe(true);

    const opened = await eventually(async () => {
      await app.get(OpenConfigPullRequests).processDue();
      return (
        github.opened.find((each) => each.title.includes('keep-the-runbook')) ??
        null
      );
    }, WITHIN);

    expect(opened.body).toContain(
      'Spotlight picked it because the same mistake kept being corrected at this station, and a judge, marking every replayed run on whether it makes that mistake, found it',
    );
    expect(opened.body).toContain(MISTAKE);
  }, 300_000);
});
