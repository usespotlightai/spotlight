// A run asks Spotlight to open its pull request. GitHub can be at its limit, or do it and not say so, and Spotlight then opens it later or finds out.
//
//   GitHub is at its limit, the run asks, an hour passes, Spotlight looks    // → opened, once, and the task has it
//   GitHub opens it and does not answer, and Spotlight asks what became of it    // → the task has that one, and no second is opened
//   the run asks twice at once                                               // → one pull request, and both hear of it
import { GitHubUnansweredError } from '@github/application/errors/github-unanswered.error';
import type { PullRequestPort } from '@github/application/ports/pull-request.port';
import { UpstreamLimitError } from '@shared-kernel/application/errors/upstream-limit.error';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { OpenHeldPullRequests } from '@work/application/services/open-held-pull-requests.service';
import { OpenPullRequest } from '@work/application/services/open-pull-request.service';
import type { PullRequestOpeningHook } from '@work/application/services/pull-request-opening-hook';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Branch } from '@work/domain/value-objects/branch.vo';
import {
  lineMapOf,
  repositoryOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { PullRequestOpeningHold } from '@work/domain/value-objects/pull-request-opening-hold.vo';
import { PullRequestTitle } from '@work/domain/value-objects/pull-request-title.vo';
import { RequestedBase } from '@work/domain/value-objects/requested-base.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

import { noting, saying, seen } from './histories';
import { walksFrom } from './walks';

const STEPS = [
  'the run asks',
  'the run asks, with another title',
  'the run asks in the other repository',
  'Spotlight finds out about the ask that got no answer',
  'Spotlight opens what is held',
  'GitHub reaches its limit for an hour',
  'GitHub will not answer the next time',
  '30 minutes pass',
  'the task finishes',
  'a person opens one from the branch',
  'a person points it at another base',
] as const;

type Step = (typeof STEPS)[number];

type Place = 'web' | 'api';

type Title = 'Fix the queue' | 'Drain the queue' | 'Fix the API';

interface Hold {
  readonly title: Title;
  // Minutes until it is due, and how often GitHub refused it again.
  readonly due: number;
  readonly tries: number;
}

interface InPlace {
  // The title of the open one on GitHub.
  readonly gitHub: Title | null;
  // It was there for 30 minutes or more.
  readonly isOlder: boolean;
  // A person opened it, or pointed it at another base.
  readonly odd: 'by a person' | 'another base' | null;
  readonly isTasks: boolean;
  readonly hold: Hold | null;
}

interface Facts {
  readonly web: InPlace;
  readonly api: InPlace;
  // The minutes that GitHub's limit lasts.
  readonly limit: number;
  readonly isSilent: boolean;
  readonly unanswered: {
    readonly place: Place;
    readonly title: Title;
    // The pull request was older than the ask.
    readonly isOfBefore: boolean;
  } | null;
  readonly isFinished: boolean;
  readonly notes: number;
}

interface After {
  readonly facts: Facts;
  readonly says: string;
}

const NOTHING: InPlace = {
  gitHub: null,
  isOlder: false,
  odd: null,
  isTasks: false,
  hold: null,
};

const BEGUN: Facts = {
  web: NOTHING,
  api: NOTHING,
  limit: 0,
  isSilent: false,
  unanswered: null,
  isFinished: false,
  notes: 0,
};

const HOUR = 60;
const MOST_TRIES = 6;

const inPlace = (
  facts: Facts,
  place: Place,
  part: Partial<InPlace>,
): Facts => ({
  ...facts,
  [place]: { ...facts[place], ...part },
});

const isDue = ({ hold }: InPlace): boolean => hold !== null && hold.due <= 0;

type Meanwhile = (facts: Facts) => Facts;

const asIs: Meanwhile = (facts) => facts;

const asks = (
  facts: Facts,
  place: Place,
  title: Title,
  meanwhile: Meanwhile,
): After => {
  const { isTasks, gitHub } = facts[place];

  // The task has one, so this changes it.
  if (isTasks) {
    return facts.limit > 0
      ? { facts, says: 'an error' }
      : {
          facts: inPlace(facts, place, { gitHub: title }),
          says: `the one in ${place}`,
        };
  }
  if (facts.limit > 0) {
    return {
      facts: inPlace(facts, place, {
        hold: { title, due: facts.limit, tries: 0 },
      }),
      says: `held for ${facts.limit} min`,
    };
  }
  const opened = inPlace(facts, place, { gitHub: gitHub ?? title });
  const then = meanwhile(opened);

  if (facts.isSilent) {
    return {
      facts: {
        ...opened,
        isSilent: false,
        unanswered: { place, title, isOfBefore: facts[place].isOlder },
      },
      says: 'an error',
    };
  }

  // Its run is over with the task, and may write nothing more.
  if (then.isFinished) {
    return { facts: inPlace(then, place, { hold: null }), says: 'an error' };
  }

  return {
    facts: inPlace(then, place, { isTasks: true, hold: null }),
    says: `the one in ${place}`,
  };
};

const opensHeld = (facts: Facts, place: Place, meanwhile: Meanwhile): Facts => {
  const { hold, isTasks, gitHub } = facts[place];

  if (!hold || hold.due > 0) {
    return facts;
  }
  const letGo = inPlace(facts, place, { hold: null });

  if (facts.isFinished || isTasks) {
    return letGo;
  }
  const opened =
    facts.limit > 0
      ? facts
      : inPlace(facts, place, { gitHub: gitHub ?? hold.title });

  if (facts.limit > 0 || facts.isSilent) {
    const tries = hold.tries + 1;
    const again = { ...opened, isSilent: facts.limit > 0 && facts.isSilent };

    return tries >= MOST_TRIES
      ? { ...inPlace(again, place, { hold: null }), notes: facts.notes + 1 }
      : inPlace(again, place, {
          hold: { ...hold, tries, due: Math.max(facts.limit, 1) },
        });
  }
  const then = meanwhile(opened);

  return inPlace(then, place, {
    // A task that finished meanwhile takes no more.
    isTasks: then[place].isTasks || !then.isFinished,
    hold: null,
  });
};

const findsOut = (facts: Facts): After => {
  const { unanswered } = facts;

  if (!unanswered) {
    return { facts, says: 'nothing to find out' };
  }
  const { place, title, isOfBefore } = unanswered;
  const { gitHub, odd, isTasks } = facts[place];

  if (isTasks) {
    return { facts, says: 'safe to ask again' };
  }
  if (facts.limit > 0) {
    return { facts, says: 'an error' };
  }

  return gitHub === title && !isOfBefore && odd === null
    ? {
        facts: inPlace(facts, place, { isTasks: true }),
        says: `the one in ${place}`,
      }
    : { facts, says: 'not known' };
};

const isOfTheRun = (step: Step): boolean =>
  step.startsWith('the run asks') || step === STEPS[3];

const after = (facts: Facts, step: Step, meanwhile = asIs): After => {
  switch (step) {
    case 'the run asks':
      return asks(facts, 'web', 'Fix the queue', meanwhile);
    case 'the run asks, with another title':
      return asks(facts, 'web', 'Drain the queue', meanwhile);
    case 'the run asks in the other repository':
      return asks(facts, 'api', 'Fix the API', meanwhile);
    case 'Spotlight finds out about the ask that got no answer':
      return findsOut(facts);
    case 'Spotlight opens what is held': {
      return {
        facts: opensHeld(opensHeld(facts, 'web', meanwhile), 'api', meanwhile),
        says: 'done',
      };
    }
    case 'GitHub reaches its limit for an hour':
      return { facts: { ...facts, limit: HOUR }, says: 'done' };
    case 'GitHub will not answer the next time':
      return { facts: { ...facts, isSilent: true }, says: 'done' };
    case '30 minutes pass': {
      const pass = (each: InPlace): InPlace => ({
        ...each,
        isOlder: each.gitHub !== null,
        hold: each.hold && {
          ...each.hold,
          due: Math.max(each.hold.due - 30, 0),
        },
      });

      return {
        facts: {
          ...facts,
          web: pass(facts.web),
          api: pass(facts.api),
          limit: Math.max(facts.limit - 30, 0),
        },
        says: 'done',
      };
    }
    case 'the task finishes':
      return { facts: { ...facts, isFinished: true }, says: 'done' };
    case 'a person opens one from the branch':
      return {
        facts: inPlace(facts, 'web', {
          gitHub: 'Fix the queue',
          odd: 'by a person',
        }),
        says: 'done',
      };
    case 'a person points it at another base':
      return {
        facts: inPlace(facts, 'web', { odd: 'another base' }),
        says: 'done',
      };
  }
};

// Once the task finished, its run is over.
const mayCome = (facts: Facts, step: Step): boolean => {
  if (step === 'a person opens one from the branch') {
    return facts.web.gitHub === null;
  }
  if (step === 'a person points it at another base') {
    return (
      facts.web.gitHub !== null && !facts.web.isTasks && facts.web.odd === null
    );
  }

  return (
    !facts.isFinished || (!isOfTheRun(step) && step !== 'the task finishes')
  );
};

const WALKS = walksFrom<Facts, Step>({
  start: BEGUN,
  steps: STEPS,
  after: (facts, step) => {
    const next = after(facts, step).facts;

    const isRefusedOften = (facts.web.hold?.tries ?? 0) > 1;

    // A hold that is refused again and again needs no more than time and the limit, and the other repository only one.
    return mayCome(facts, step) &&
      next.notes < 2 &&
      (next.api.hold?.tries ?? 0) < 2 &&
      // One that a person opened or changed matters to what Spotlight finds out, not to what it holds.
      (next.web.odd === null || (next.web.hold === null && next.limit === 0)) &&
      (!isRefusedOften || !isOfTheRun(step))
      ? next
      : null;
  },
  facts: (facts) => facts,
  // The other repository in full only while there is nothing in the first.
  apart: ({ web, api, limit, isSilent, unanswered, isFinished, notes }) => [
    web.gitHub,
    web.isOlder && !web.isTasks,
    web.isTasks ? null : web.odd,
    web.isTasks,
    web.hold && [
      web.hold.title,
      isDue(web),
      // The first, the last two, and one between them.
      web.hold.tries < 4 ? Math.min(web.hold.tries, 1) : web.hold.tries,
    ],
    web.gitHub === null && web.hold === null
      ? [api.gitHub, api.isTasks, isDue(api)]
      : null,
    limit > 0,
    isSilent,
    unanswered?.place === 'web' && !web.isTasks
      ? [unanswered.title, unanswered.isOfBefore]
      : null,
    isFinished,
    notes,
  ],
});

const MEANWHILE: readonly Step[] = [
  'the run asks',
  'the run asks, with another title',
  'Spotlight opens what is held',
  'the task finishes',
];

interface History {
  readonly steps: readonly Step[];
  readonly last: Step;
  // What happens between the moment that GitHub opened the first pull request of the last step and the moment that Spotlight writes it down.
  readonly meanwhile: Step | null;
}

const opensOne = (facts: Facts, step: Step): boolean =>
  (step.startsWith('the run asks') ||
    step === 'Spotlight opens what is held') &&
  facts.limit === 0 &&
  !facts.isSilent &&
  !(isDue(facts.web) && isDue(facts.api)) &&
  JSON.stringify([facts.web.isTasks, facts.api.isTasks]) !==
    JSON.stringify([
      after(facts, step).facts.web.isTasks,
      after(facts, step).facts.api.isTasks,
    ]);

// These show only in what comes after them.
const isSeen = (step: Step): boolean =>
  !step.startsWith('GitHub') &&
  !step.startsWith('a person') &&
  step !== 'the task finishes';

const histories = WALKS.flatMap(({ steps, state }) =>
  STEPS.filter((last) => mayCome(state, last) && isSeen(last)).flatMap(
    (last): History[] => [
      { steps, last, meanwhile: null },
      ...(opensOne(state, last) && state.unanswered === null
        ? MEANWHILE.filter((each) => mayCome(state, each)).map((meanwhile) => ({
            steps,
            last,
            meanwhile,
          }))
        : []),
    ],
  ),
);

const START = Date.parse('2026-12-01T09:00:00.000Z');
const MINUTE = 60_000;
const RUN = RunId.of('run_1');
const BUILD = StationId.of('station_build');

const LINE = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  repositories: ['acme/web', 'acme/api'].map((each) =>
    repositoryOf(Repository.of(each)),
  ),
  stations: [
    stationOf({
      id: StationId.of('station_triage'),
      key: StationKey.of('triage'),
      name: StationName.of('Triage'),
      position: 0,
      kind: 'backlog',
    }),
    stationOf({
      id: BUILD,
      key: StationKey.of('build'),
      name: StationName.of('Build'),
      position: 1,
      harness: HarnessId.of('dev'),
      routes: routesOf({ ends: true }),
    }),
    stationOf({
      id: StationId.of('station_completed'),
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 2,
      kind: 'completed',
    }),
  ],
});

interface OnGitHub {
  readonly url: string;
  readonly repository: string;
  title: string;
  base: string;
  readonly isByAPerson: boolean;
  readonly at: Date;
}

const aTask = () => {
  let now = START;
  let limitedUntil = 0;
  let isSilent = false;
  let asked: { title: string; repository: string; at: Date } | null = null;
  let onceOpened: (() => Promise<unknown>) | null = null;
  let stored = Task.add({
    line: LINE,
    at: BUILD,
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_ann'),
    base: RequestedBase.of(Branch.of('release'), [Branch.of('main')]),
    now: new Date(START),
    newId: () => 'task_1',
  }).assignRun(RUN, LINE);
  const branch = stored.branch.value;
  const onGitHub: OnGitHub[] = [];
  const holds = new Map<string, PullRequestOpeningHold>();
  const clock = { now: () => new Date(now), sleep: async () => {} };

  const assertWithinLimit = (): void => {
    if (now < limitedUntil) {
      throw new UpstreamLimitError('GitHub', new Date(limitedUntil), 403);
    }
  };
  const openIn = (repository: Repository, from: string) =>
    onGitHub.find(
      (each) => each.repository === repository.value && from === branch,
    );
  const pullRequests = partial<PullRequestPort>({
    // GitHub has one open pull request for a branch at most, and the port returns that one.
    open: async ({ workspaceId, repository, branch: from, title, base }) => {
      assertWithinLimit();

      if (workspaceId.value !== 'ws_1') {
        throw new Error('no access');
      }
      const number = onGitHub.length + 1;
      const opened = openIn(repository, from) ?? {
        url: `https://github.com/${repository.value}/pull/${number}`,
        repository: repository.value,
        title,
        base: base ?? 'main',
        isByAPerson: false,
        at: new Date(now),
      };

      if (!onGitHub.includes(opened)) {
        onGitHub.push(opened);
      }
      if (isSilent) {
        isSilent = false;
        throw new GitHubUnansweredError('POST /pulls', new Error('timeout'));
      }
      const meanwhile = onceOpened;

      onceOpened = null;
      await meanwhile?.();

      return {
        url: opened.url,
        number,
        id: number,
        repository: repository.value,
      };
    },
    edit: async ({ pullRequest, title }) => {
      assertWithinLimit();

      const found = onGitHub.find((each) => each.url === pullRequest.value);

      if (!found) {
        throw new Error('no such pull request');
      }
      found.title = title;
    },
    newestFromBranch: async (_workspaceId, repository, from) => {
      assertWithinLimit();

      const found = openIn(repository, from);

      return found
        ? {
            url: PullRequestUrl.of(found.url),
            repository,
            number: 1,
            title: found.title,
            body: null,
            author: found.isByAPerson ? 'bob' : 'spotlight[bot]',
            authorIsBot: !found.isByAPerson,
            branch,
            base: found.base,
            size: null,
            openedAt: found.at,
            draft: false,
            markedReadyAt: null,
            markedDraftAt: null,
            state: 'open',
            closedAt: null,
            updatedAt: null,
            gitHubId: 1,
            mergeCommit: null,
          }
        : null;
    },
  });
  const heldPorts = {
    hold: async (hold: PullRequestOpeningHold) => {
      holds.set(`${hold.taskId.value} ${hold.repository.value}`, hold);
    },
    due: async (at: Date, limit: number) =>
      [...holds.values()].filter((each) => each.dueAt(at)).slice(0, limit),
    release: async (taskId: TaskId, repository: Repository) => {
      holds.delete(`${taskId.value} ${repository.value}`);
    },
  };
  const logger = partial<LoggerPort>({ warn: () => {}, error: () => {} });
  const opening = new OpenPullRequest(
    partial<TaskRepository>({
      find: async ({ value }) => (value === 'task_1' ? stored : null),
      save: async (task) => {
        if (stored.version !== task.version) {
          throw new TaskVersionConflictError(task.id.value);
        }
        stored = Task.rehydrate({ ...task, version: task.version + 1 });
      },
    }),
    partial<LineMapsPort>({
      findByStation: async (station) => (station.equals(BUILD) ? LINE : null),
    }),
    pullRequests,
    { inTransaction: (work) => work() },
    partial<PullRequestOpeningHook>({ allows: async () => async () => {} }),
    clock,
    heldPorts,
    logger,
  );
  const held = new OpenHeldPullRequests(heldPorts, opening, clock, logger);
  const target = { runId: RUN, taskId: TaskId.of('task_1'), stationId: BUILD };

  const placeOf = (url: string): string =>
    url.includes('acme/web') ? 'web' : 'api';
  const asking = async (title: string, repository: string): Promise<string> => {
    const at = new Date(now);

    try {
      const answer = await opening.open(target, {
        title: PullRequestTitle.of(title),
        body: null,
        repository,
      });

      return 'url' in answer
        ? `the one in ${placeOf(answer.url)}`
        : `held for ${(answer.heldUntil.getTime() - now) / MINUTE} min`;
    } catch (error) {
      if (error instanceof GitHubUnansweredError) {
        asked = { title, repository, at };
      }

      return 'an error';
    }
  };
  const findingOut = async (): Promise<string> => {
    if (asked === null) {
      return 'nothing to find out';
    }
    const { title, repository, at } = asked;

    try {
      const answer = await opening.reconcile(
        target,
        { title: PullRequestTitle.of(title), repository },
        at,
      );

      switch (answer.kind) {
        case 'opened':
          return `the one in ${placeOf(answer.url)}`;
        case 'not-opened':
          return 'safe to ask again';
        case 'unknown':
          return 'not known';
      }
    } catch {
      return 'an error';
    }
  };

  const doing = async (step: Step): Promise<string> => {
    switch (step) {
      case 'the run asks':
        return asking('Fix the queue', 'web');
      case 'the run asks, with another title':
        return asking('Drain the queue', 'web');
      case 'the run asks in the other repository':
        return asking('Fix the API', 'api');
      case 'Spotlight finds out about the ask that got no answer':
        return findingOut();
      case 'Spotlight opens what is held':
        await held.processDue();
        return 'done';
      case 'GitHub reaches its limit for an hour':
        limitedUntil = now + HOUR * MINUTE;
        return 'done';
      case 'GitHub will not answer the next time':
        isSilent = true;
        return 'done';
      case '30 minutes pass':
        now += 30 * MINUTE;
        return 'done';
      case 'the task finishes':
        stored = stored.finishHere(RUN, LINE, {
          line: LINE,
          body: TaskNoteBody.of('Done.'),
          at: new Date(now),
          voice: Voice.station(RUN),
        });
        stored = Task.rehydrate({ ...stored, version: stored.version + 1 });
        return 'done';
      case 'a person opens one from the branch':
        onGitHub.push({
          url: `https://github.com/acme/web/pull/${onGitHub.length + 1}`,
          repository: 'acme/web',
          title: 'Fix the queue',
          base: 'release',
          isByAPerson: true,
          at: new Date(now),
        });
        return 'done';
      case 'a person points it at another base':
        for (const each of onGitHub) {
          if (each.repository === 'acme/web') {
            each.base = 'main';
          }
        }
        return 'done';
    }
  };

  return {
    doing,
    onceOpened: (meanwhile: () => Promise<unknown>): void => {
      onceOpened = meanwhile;
    },
    pullRequests: () => ({
      gitHub: onGitHub
        .map(({ repository, title }) => `${repository}: ${title}`)
        .sort(),
      tasks: stored.pullRequests.map((each) => placeOf(each.value)).sort(),
      held: [...holds.values()]
        .map(
          ({ repository, title, until, tries }) =>
            `${repository.value}: ${title.value}, in ${Math.max((until.getTime() - now) / MINUTE, 0)} min, ${tries}`,
        )
        .sort(),
      notes: stored.notes.filter((each) =>
        each.body.value.includes('pull request'),
      ).length,
    }),
  };
};

const PLACES: readonly Place[] = ['api', 'web'];

const shown = (facts: Facts) => ({
  gitHub: PLACES.flatMap((place) => {
    const { gitHub } = facts[place];

    return gitHub === null ? [] : [`acme/${place}: ${gitHub}`];
  }),
  tasks: PLACES.filter((place) => facts[place].isTasks),
  held: PLACES.flatMap((place) => {
    const { hold } = facts[place];

    return hold
      ? [`acme/${place}: ${hold.title}, in ${hold.due} min, ${hold.tries}`]
      : [];
  }),
  notes: facts.notes,
});

oracleProperty({
  id: 'work-opened-pull-requests',
  law: {
    statement:
      'A task has one pull request in each repository at most, however often its run asks, and whoever else opens it at the same moment: asking again changes the one there is. What GitHub’s limit stops is held, once for each repository with the last title, and Spotlight opens it when the limit is over. It gives up after six refusals, and the task says so. A task that has finished takes no more. An ask that got no answer is settled by what GitHub has, and only a pull request that is no older than the ask, with the title that was asked for, against the base of the task and opened by Spotlight, counts as opened.',
    authority:
      "open-pull-request.service.ts: 'Opens the task's pull request, or edits the one open; GitHub's API limit holds an opening for Spotlight to make once it resets.' pull-request-opening-holds.port.ts: 'one a task and repository, until Spotlight opens them'. pull-request-opening-hold.vo.ts: 'A limit GitHub keeps past this many resets is no limit Spotlight waits out.'",
    limits:
      'One task on a line with two repositories, and pull requests that nobody closes. Only a bot is told from a person: another app’s pull request would count as Spotlight’s. That GitHub has one open pull request for a branch is the rule of the stand-in, as of GitHub, and the port returns that one. If the task finishes while one is opened, that one stays on GitHub without a task; GitHub’s webhook brings it. Hooks allow every opening, and the database never fails. Which pull requests a task owns is in work-task-pull-requests.',
  },
  owns: [
    'src/contexts/work/application/services/open-pull-request.service.ts#OpenPullRequest',
    'src/contexts/work/application/services/open-held-pull-requests.service.ts#OpenHeldPullRequests',
    'src/contexts/work/domain/value-objects/pull-request-opening-hold.vo.ts#PullRequestOpeningHold',
    'src/contexts/work/domain/aggregates/task.aggregate.ts#Task.reconcileOpening',
  ],
  histories,
  label: ({ steps, last, meanwhile }) =>
    `${[...steps, last].join('; ')}${meanwhile === null ? '' : `; meanwhile ${meanwhile}`}`,
  model: ({ steps, last, meanwhile }) => {
    const before = steps.reduce<Facts>(
      (facts, step) => after(facts, step).facts,
      BEGUN,
    );
    const { facts, says } = after(
      before,
      last,
      meanwhile === null ? asIs : (at) => after(at, meanwhile).facts,
    );

    return { says, ...shown(facts) };
  },
  driver: noting(async ({ steps, last, meanwhile }: History, observe) => {
    const { doing, onceOpened, pullRequests } = aTask();

    for (const step of steps) {
      await doing(step);
    }
    if (meanwhile !== null) {
      onceOpened(async () => doing(meanwhile));
    }
    const says = await doing(last);

    observe('outcome', { says, ...pullRequests() });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'outcome',
      'one pull request for a task and repository',
      seen(observations, 'outcome'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is said',
      law: 'one pull request for a task and repository',
      history: { enumerated: 0 },
      corrupt: saying('outcome', null),
    },
  ],
});
