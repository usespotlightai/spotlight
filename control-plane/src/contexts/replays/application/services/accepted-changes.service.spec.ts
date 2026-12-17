import { AcceptedChanges } from '@replays/application/services/accepted-changes.service';
import {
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

  return new AcceptedChanges(judged, pulled, insights);
};

describe('AcceptedChanges', () => {
  it('pins only references that give the judge a change or a handover, so a run whose agent edited through Bash and left no stack never joins a set', async () => {
    const references = await changesOf().referencesOf(
      ['pushed', 'edited', 'bash', 'triaged'].map((run) => RunId.of(run)),
    );

    expect([...references.keys()]).toEqual(['pushed', 'edited', 'triaged']);
    expect(references.get('pushed')?.stacks).toEqual(['cs_push']);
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
