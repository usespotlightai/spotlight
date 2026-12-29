import {
  AcceptedChanges,
  type ReferenceFreshness,
} from '@replays/application/services/accepted-changes.service';
import {
  CLOCK,
  FakeInsights,
  FakeJudgedRuns,
  FakePulledChanges,
} from '@replays/application/services/replays.fake-spec';
import { AcceptedReference } from '@replays/domain/value-objects/accepted-reference.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

const TRIAGED = {
  note: 'The request comes down to draining the queue in order.\n\nClear to plan: yes.',
  to: { kind: 'station', name: 'Spec' },
} as const;

const REVIEWED = {
  note: 'The change matches the spec; ship it.',
  to: { kind: 'onward' },
} as const;

const changesOf = () => {
  const insights = new FakeInsights();
  const pulled = new FakePulledChanges();
  const judged = new FakeJudgedRuns();

  for (const run of ['pushed', 'edited', 'bash', 'triaged', 'reviewed']) {
    insights.acceptedLater.set(run, `accepted_${run}`);
  }
  pulled.pushed.set('accepted_pushed', ['cs_push']);
  pulled.own.add('cs_own');
  judged.unchanged.add('accepted_pushed');
  judged.unchanged.add('accepted_bash');
  judged.unchanged.add('accepted_triaged');
  judged.handovers.set('accepted_triaged', TRIAGED);
  // A review that read the branch Implementation left: its stack and journal hold that work, and it committed nothing.
  pulled.pushed.set('accepted_reviewed', ['cs_implemented']);
  pulled.own.add('cs_implemented');
  judged.handovers.set('accepted_reviewed', REVIEWED);
  judged.uncommitted.add('accepted_reviewed');

  return new AcceptedChanges(judged, pulled, insights, CLOCK);
};

describe('AcceptedChanges', () => {
  it('pins only references that give the judge a change or a handover, so a run whose agent edited through Bash and left no stack never joins a set', async () => {
    const references = await changesOf().referencesOf(
      ['pushed', 'edited', 'bash', 'triaged'].map((run) => RunId.of(run)),
    );

    expect([...references.keys()]).toEqual(['pushed', 'edited', 'triaged']);
    expect(references.get('pushed')?.stacks).toEqual(['cs_push']);
  });

  it('resolves the run that several runs were accepted with once, for all of them', async () => {
    const insights = new FakeInsights();
    const judged = new FakeJudgedRuns();
    const read: string[] = [];
    const evidenceOf = judged.of.bind(judged);

    judged.of = (run) => {
      read.push(run.value);
      return evidenceOf(run);
    };
    insights.acceptedLater.set('sent_back', 'accepted');
    insights.acceptedLater.set('sent_back_again', 'accepted');
    insights.acceptedLater.set('other', 'accepted_other');

    const references = await new AcceptedChanges(
      judged,
      new FakePulledChanges(),
      insights,
      CLOCK,
    ).referencesOf(
      ['sent_back', 'other', 'sent_back_again'].map((run) => RunId.of(run)),
    );

    expect(
      [...references].map(([run, reference]) => [run, reference.run.value]),
    ).toEqual([
      ['sent_back', 'accepted'],
      ['other', 'accepted_other'],
      ['sent_back_again', 'accepted'],
    ]);
    expect(read).toEqual(['accepted', 'accepted_other']);
  });

  it('resolves two accepted runs at a time, and gives them in the order of the runs asked for', async () => {
    const insights = new FakeInsights();
    const judged = new FakeJudgedRuns();
    const runs = ['1', '2', '3', '4', '5', '6'].map((each) => `run_${each}`);
    const evidenceOf = judged.of.bind(judged);
    let reading = 0;
    let most = 0;

    judged.of = async (run) => {
      reading += 1;
      most = Math.max(most, reading);
      // The first takes longest.
      await new Promise((resolve) =>
        setTimeout(resolve, run.value === 'accepted_run_1' ? 20 : 1),
      );
      reading -= 1;
      return evidenceOf(run);
    };
    for (const run of runs) {
      insights.acceptedLater.set(run, `accepted_${run}`);
    }

    const references = await new AcceptedChanges(
      judged,
      new FakePulledChanges(),
      insights,
      CLOCK,
    ).referencesOf(runs.map((run) => RunId.of(run)));

    expect([...references.keys()]).toEqual(runs);
    expect(most).toBe(2);
  });

  it('reads an accepted run once in ten minutes where a recent answer will do, while one that gives nothing yet is read each time', async () => {
    const insights = new FakeInsights();
    const pulled = new FakePulledChanges();
    const judged = new FakeJudgedRuns();
    const read: string[] = [];
    const evidenceOf = judged.of.bind(judged);
    let now = new Date('2026-12-27T08:00:00.000Z');

    judged.of = (run) => {
      read.push(run.value);
      return evidenceOf(run);
    };
    judged.unchanged.add('accepted_empty');
    insights.acceptedLater.set('edited', 'accepted_edited');
    insights.acceptedLater.set('empty', 'accepted_empty');

    const changes = new AcceptedChanges(judged, pulled, insights, {
      now: () => now,
      sleep: async () => {},
    });
    const asked = async () => {
      read.length = 0;
      const references = await changes.referencesOf(
        ['edited', 'empty'].map((run) => RunId.of(run)),
        'recent',
      );

      return {
        questions: [...references].map(([run, each]) => [run, each.question]),
        read: [...read],
      };
    };
    const questions = [['edited', 'change']];

    expect(await asked()).toEqual({
      questions,
      read: ['accepted_edited', 'accepted_empty'],
    });
    now = new Date('2026-12-27T08:09:59.999Z');
    expect(await asked()).toEqual({ questions, read: ['accepted_empty'] });
    now = new Date('2026-12-27T08:10:00.000Z');
    expect(await asked()).toEqual({
      questions,
      read: ['accepted_edited', 'accepted_empty'],
    });
  });

  it('reads an accepted run afresh unless told that a recent answer will do, so a late change of its journal reaches a calibration', async () => {
    const insights = new FakeInsights();
    const judged = new FakeJudgedRuns();

    insights.acceptedLater.set('triaged', 'accepted_triaged');
    judged.unchanged.add('accepted_triaged');
    judged.handovers.set('accepted_triaged', TRIAGED);

    const changes = new AcceptedChanges(
      judged,
      new FakePulledChanges(),
      insights,
      CLOCK,
    );
    const question = async (freshness?: 'recent') =>
      (await changes.referencesOf([RunId.of('triaged')], freshness)).get(
        'triaged',
      )?.question;

    expect(await question('recent')).toBe('handover');
    judged.unchanged.delete('accepted_triaged');
    expect(await question('recent')).toBe('handover');
    expect(await question()).toBe('change');
    expect(await question('recent')).toBe('change');
  });

  it('forgets what it remembered of an accepted run once a reading finds nothing for the judge there', async () => {
    const insights = new FakeInsights();
    const judged = new FakeJudgedRuns();

    insights.acceptedLater.set('edited', 'accepted_edited');

    const changes = new AcceptedChanges(
      judged,
      new FakePulledChanges(),
      insights,
      CLOCK,
    );
    const pinned = async (freshness?: ReferenceFreshness) => [
      ...(await changes.referencesOf([RunId.of('edited')], freshness)).keys(),
    ];

    expect(await pinned('recent')).toEqual(['edited']);
    judged.unchanged.add('accepted_edited');
    expect(await pinned('now')).toEqual([]);
    expect(await pinned('recent')).toEqual([]);
  });

  it('takes an answer read since a time, and reads again what was read before it', async () => {
    const insights = new FakeInsights();
    const judged = new FakeJudgedRuns();
    const read: string[] = [];
    const evidenceOf = judged.of.bind(judged);
    let now = new Date('2026-12-27T08:00:00.000Z');

    judged.of = (run) => {
      read.push(run.value);
      return evidenceOf(run);
    };
    insights.acceptedLater.set('edited', 'accepted_edited');

    const changes = new AcceptedChanges(
      judged,
      new FakePulledChanges(),
      insights,
      { now: () => now, sleep: async () => {} },
    );
    const since = async (time: Date) => {
      read.length = 0;
      await changes.referencesOf([RunId.of('edited')], { since: time });

      return [...read];
    };
    const asked = new Date('2026-12-27T08:01:00.000Z');

    await changes.referencesOf([RunId.of('edited')]);
    now = asked;
    expect(await since(asked)).toEqual(['accepted_edited']);
    now = new Date('2026-12-27T08:01:01.000Z');
    expect(await since(asked)).toEqual([]);
  });

  it('dates an answer from when its reading began, so one that began before the time is read again', async () => {
    const insights = new FakeInsights();
    const judged = new FakeJudgedRuns();
    const evidenceOf = judged.of.bind(judged);
    const asked = new Date('2026-12-27T08:01:00.000Z');
    let now = new Date('2026-12-27T08:00:00.000Z');
    let reads = 0;

    judged.of = (run) => {
      reads += 1;
      now = new Date('2026-12-27T08:02:00.000Z');
      return evidenceOf(run);
    };
    insights.acceptedLater.set('edited', 'accepted_edited');

    const changes = new AcceptedChanges(
      judged,
      new FakePulledChanges(),
      insights,
      { now: () => now, sleep: async () => {} },
    );

    await changes.referencesOf([RunId.of('edited')]);
    await changes.referencesOf([RunId.of('edited')], { since: asked });

    expect(reads).toBe(2);
  });

  it('reads an accepted run again once its stacks changed', async () => {
    const insights = new FakeInsights();
    const pulled = new FakePulledChanges();
    const judged = new FakeJudgedRuns();

    insights.acceptedLater.set('reviewed', 'accepted_reviewed');
    judged.unchanged.add('accepted_reviewed');
    judged.handovers.set('accepted_reviewed', REVIEWED);

    const changes = new AcceptedChanges(judged, pulled, insights, CLOCK);
    const questionNow = async () =>
      (await changes.referencesOf([RunId.of('reviewed')], 'recent')).get(
        'reviewed',
      )?.question;

    expect(await questionNow()).toBe('handover');
    pulled.pushed.set('accepted_reviewed', ['cs_push']);
    expect(await questionNow()).toBe('change');
  });

  it('pins each reference with the question the judge asks of its replays: only where the task goes, where the run people accepted changed no file (R10)', async () => {
    const references = await changesOf().referencesOf(
      ['pushed', 'edited', 'triaged'].map((run) => RunId.of(run)),
    );

    expect(
      [...references].map(([run, reference]) => [run, reference.question]),
    ).toEqual([
      ['pushed', 'change'],
      ['edited', 'change'],
      ['triaged', 'handover'],
    ]);
  });

  it('pins a review that committed nothing on the handover question, though its branch carries the work before it', async () => {
    const references = await changesOf().referencesOf([RunId.of('reviewed')]);

    expect(references.get('reviewed')?.question).toBe('handover');
    expect(
      await changesOf().of(
        AcceptedReference.of({
          run: RunId.of('accepted_reviewed'),
          stacks: ['cs_implemented'],
        }),
      ),
    ).toEqual({ source: 'accepted-handover', handover: REVIEWED });
  });

  it('asks a pinned reference again by its own run and stacks, and gives nothing for one that no longer resolves', async () => {
    const changes = changesOf();
    const pinned = AcceptedReference.of({
      run: RunId.of('accepted_reviewed'),
      stacks: ['cs_implemented'],
      question: 'change',
    });

    const reasked = await changes.reasked(pinned);

    expect(reasked?.equals(pinned)).toBe(true);
    expect(reasked?.question).toBe('handover');
    expect(
      await changes.reasked(
        AcceptedReference.of({ run: RunId.of('accepted_bash'), stacks: [] }),
      ),
    ).toBeNull();
  });

  it('gives the judge the note a run handed over with, where the run people accepted changed no file', async () => {
    const changes = changesOf();

    expect(
      await changes.of(
        AcceptedReference.of({ run: RunId.of('accepted_triaged'), stacks: [] }),
      ),
    ).toEqual({ source: 'accepted-handover', handover: TRIAGED });
  });

  it('says whether a pinned reference still resolves', async () => {
    const changes = changesOf();

    expect(
      await changes.resolves(
        AcceptedReference.of({ run: RunId.of('accepted_bash'), stacks: [] }),
      ),
    ).toBe(false);
    expect(
      await changes.resolves(
        AcceptedReference.of({
          run: RunId.of('accepted_bash'),
          stacks: ['cs_own'],
        }),
      ),
    ).toBe(true);
  });

  it('tells the judge a change from the run’s own stacks is the change of the run people accepted, and one a person pushed is the pull request', async () => {
    const changes = changesOf();
    const of = (stacks: readonly string[]) =>
      changes.of(
        AcceptedReference.of({ run: RunId.of('accepted_bash'), stacks }),
      );

    expect((await of(['cs_own']))?.source).toBe('accepted-run');
    expect((await of(['cs_push']))?.source).toBe('pull-request');
    expect((await of(['cs_own', 'cs_push']))?.source).toBe('pull-request');
  });

  it('gives the judge the accepted run’s journalled change over its own stack, which diffs from where the run began and so holds the commits of a base it rebased onto (R11-P3-60)', async () => {
    const changes = changesOf();

    expect(
      await changes.of(
        AcceptedReference.of({
          run: RunId.of('accepted_edited'),
          stacks: ['cs_own'],
        }),
      ),
    ).toEqual({
      source: 'accepted-run',
      hunks: [expect.objectContaining({ id: 'accepted_edited' })],
    });
  });
});
