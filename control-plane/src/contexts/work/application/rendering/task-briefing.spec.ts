import {
  HANDING_OVER,
  OPENING_PULL_REQUESTS,
} from '@shared-kernel/domain/built-in-skills';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { BriefedDecision } from '@work/application/ports/task-decisions.port';
import type {
  BriefedMemory,
  MemoryFolder,
} from '@work/application/ports/team-memories.port';
import { TaskBriefing } from '@work/application/rendering/task-briefing';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskNote } from '@work/domain/entities/task-note.entity';
import { Anchor } from '@work/domain/value-objects/anchor.vo';
import { AppGrants } from '@work/domain/value-objects/app-grants.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import type { BoundSecret } from '@work/domain/value-objects/bound-secret';
import { builtInTool } from '@work/domain/value-objects/built-in-tools';
import { DeclaredTool } from '@work/domain/value-objects/declared-tool.vo';
import {
  lineMapOf,
  type RepositorySpec,
  repositoryOf,
  routesOf,
  stationOf,
  stationWith,
} from '@work/domain/value-objects/line-map.fake-spec';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import type { SandboxVariable } from '@work/domain/value-objects/ready-profile';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const withNotes = (task: Task, ...notes: TaskNote[]) =>
  Task.rehydrate({
    isLedFromOutside: false,
    revision: TaskRevision.first(),
    id: task.id,
    workspaceId: task.workspaceId,
    stationId: task.stationId,
    title: task.title,
    branch: task.branch,
    description: task.description,
    rank: task.rank,
    currentRunId: task.currentRunId,
    session: task.session,
    claimedBy: task.claimedBy,
    notes: [...task.notes, ...notes].map((each, at) =>
      TaskNote.of({ ...each, position: NotePosition.of(at) }),
    ),
    createdAt: task.createdAt,
    originStationId: task.originStationId,
    createdBy: task.createdBy,
    openedFrom: task.openedFrom,
    reviewedPullRequest: task.reviewedPullRequest,
    ownedPullRequests: task.ownedPullRequests,
    finishedAt: task.finishedAt,
    attachments: task.attachments,
    version: 0,
  });

const at = (
  id: string,
  name: string,
  position: number,
  prompt?: string,
  passesTo: string[] = [],
  finishes = false,
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(name.toLowerCase()),
    name: StationName.of(name),
    position,
    color: '#93a1b5',
    harness: HarnessId.of('dev'),
    agentPrompt: prompt,
    routes: routesOf({
      stations: passesTo.map(StationId.of),
      ends: finishes,
    }),
  });

const triage = () => at('station_1', 'Triage', 0, undefined, ['station_2']);

const ends = (id: string, name: string, position: number) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(name.toLowerCase()),
    name: StationName.of(name),
    position,
    color: '#a3a8b0',
    kind: position === 0 ? 'backlog' : 'completed',
  });

const atPlace = (station: Station, position: number) =>
  stationWith(station, { position });

const lineOf = (...stations: Station[]) => lineIn([], ...stations);

const lineIn = (
  repositories: readonly RepositorySpec[],
  ...stations: Station[]
) =>
  lineMapOf({
    repositories,
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('default'),
    name: LineName.of('Default'),
    stations: [
      ends('station_0', 'Backlog', 0),
      ...stations.map((each, place) => atPlace(each, place + 1)),
      ends('station_end', 'Completed', stations.length + 1),
    ],
  });

const task = (stationId: string, description?: TaskDescription) =>
  Task.add({
    line: lineOf(at(stationId, 'Current', 0)),
    at: StationId.of(stationId),
    title: TaskTitle.of('Fix the queue'),
    description,
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: new Date('2026-08-28T09:15:00.000Z'),
    newId: () => 'task_1',
  });

const HANDOVER_TEXT = 'How to write the note, as the handover skill says it.';
const PULL_REQUEST_TEXT = 'How to open one, as the pull-request skill says it.';

const builtIn = [
  {
    key: HANDING_OVER.value,
    description: 'Handing over.',
    tools: [],
  },
  {
    key: OPENING_PULL_REQUESTS.value,
    description: 'Opening pull requests.',
    tools: [],
  },
];

const brief = (
  station: Station,
  noted?: Task,
  decisions: readonly BriefedDecision[] = [],
  memories: readonly BriefedMemory[] = [],
  memoryFolder: MemoryFolder | null = null,
  tools: readonly DeclaredTool[] = [],
  secrets: readonly BoundSecret[] = [],
  sandboxEnv: readonly SandboxVariable[] = [],
) => {
  const line = lineOf(station, at('station_2', 'Spec', 1));

  return TaskBriefing.brief({
    task: (noted ?? task(station.id.value))
      .briefedOn(line)
      .withDecisions(decisions),
    line,
    skills: builtIn,
    listedIn: null,
    memories,
    memoryFolder,
    tools,
    boundSecrets: secrets,
    sandboxEnv,
    grants: AppGrants.unread(),
  });
};

describe('TaskBriefing', () => {
  it('leads with the station’s instructions', () => {
    const briefing = brief(
      at('station_1', 'Triage', 0, '## Role\n\nSort it.'),
      task('station_1', TaskDescription.of('It hangs on restart.')),
    );

    expect(briefing).toContain(
      '## Role\n\nSort it.\n\n## Fix the queue\n\nIt hangs on restart.',
    );
  });

  it('puts the person who holds the task in place of the station’s instructions, with the handovers that resume the line', () => {
    const station = at('station_1', 'Triage', 0, '## Role\n\nSort it.', [
      'station_2',
    ]);
    const line = lineOf(station, at('station_2', 'Spec', 1));
    const briefing = TaskBriefing.brief({
      task: task('station_1').briefedOn(line).withDecisions([]),
      line,
      skills: builtIn,
      listedIn: null,
      memories: [],
      memoryFolder: null,
      tools: [],
      boundSecrets: [],
      sandboxEnv: [],
      grants: AppGrants.unread(),
      drivenByAPerson: true,
    });

    expect(briefing).toContain('## People drive this session');
    expect(briefing).not.toContain('Sort it.');
    expect(briefing).not.toContain('## When you are done');
    expect(briefing).toContain('`"triage"`: Triage continues the work.');
    expect(briefing).toContain('`"spec"`: the task moves on to Spec.');
    expect(briefing).toContain('`"done"`: the task is finished.');
  });

  it('tells where Spotlight’s configuration and docs are, and asks to follow the docs to set Spotlight up', () => {
    const briefing = brief(triage());

    expect(briefing).toContain('## Configuring Spotlight');
    expect(briefing).toContain('`usespotlightai/spotlight`');
    expect(briefing).toContain('`usespotlightai/slack/spotlight`');
    expect(briefing).toContain('https://docs.usespotlight.ai/llms.txt');
    expect(briefing).toContain('how to configure their Spotlight');
    expect(briefing).toContain('first read the docs page for it');
    expect(briefing).toContain('If you cannot open the docs, say so');
  });

  it('lists what the spotlight CLI can do, and requests a check of it before saying something cannot be known', () => {
    const briefing = brief(triage());

    expect(briefing).toContain('## What the `spotlight` CLI can do');
    expect(briefing).toContain('`spotlight history`');
    expect(briefing).toContain('`spotlight trace`');
    expect(briefing).toContain('`spotlight recall`');
    expect(briefing).toContain('`spotlight --help`');
  });

  it('lists the decisions an earlier run recorded, and requests a check that they still apply', () => {
    const briefing = brief(triage(), undefined, [
      {
        kind: 'rejected-approach',
        title: 'Retries in the request, not from a queue',
        why: 'A queue needs a worker the service does not run.',
        paths: ['api/src/uploads.ts'],
        disputes: ['The client already retries twice.'],
      },
    ]);

    expect(briefing).toContain('## Decisions on record');
    expect(briefing).toContain(
      '  - A reviewer disputes it: The client already retries twice.',
    );
    expect(briefing).toContain(
      '- **Rejected approach** · Retries in the request, not from a queue — A queue needs a worker the service does not run. (`api/src/uploads.ts`)',
    );
  });

  it('tells a station that records decisions to record each with spotlight decide', () => {
    const deciding = stationOf({
      id: StationId.of('station_1'),
      key: StationKey.of('implementation'),
      name: StationName.of('Implementation'),
      position: 0,
      color: '#93a1b5',
      harness: HarnessId.of('dev'),
      decisions: true,
      routes: routesOf({
        stations: [StationId.of('station_2')],
        ends: false,
      }),
    });

    const briefing = brief(deciding);

    expect(briefing).toContain('## Record what you decide');
    expect(briefing).toContain(
      'Before you hand over, record each decision that shaped the change with `spotlight decide`, one decision each time:',
    );
    expect(briefing).toContain(
      '- `limitation`: a limitation or gap you leave in place;',
    );
    expect(briefing).toContain(
      'Run `spotlight decide --kind <kind> --title "…" --why "…" --path <path>`',
    );
  });

  it('requests nothing of the kind where the station records no decisions', () => {
    expect(brief(triage())).not.toContain('Record what you decide');
    expect(brief(triage())).not.toContain('spotlight decide');
  });

  it('asks a station that keeps memories to propose what later runs should know', () => {
    const remembering = stationOf({
      id: StationId.of('station_1'),
      key: StationKey.of('implementation'),
      name: StationName.of('Implementation'),
      position: 0,
      color: '#93a1b5',
      harness: HarnessId.of('dev'),
      memories: true,
      routes: routesOf({
        stations: [StationId.of('station_2')],
        ends: false,
      }),
    });

    expect(brief(remembering)).toContain(
      'Before you hand over, propose what later runs should know with `spotlight remember`, one memory each time.',
    );
    expect(brief(triage())).not.toContain(
      'propose what later runs should know',
    );
    expect(brief(triage())).toContain('## Remembering');
  });

  it('tells every station that remembers to leave the state of its sandbox to its note', () => {
    const remembering = stationOf({
      id: StationId.of('station_1'),
      key: StationKey.of('implementation'),
      name: StationName.of('Implementation'),
      position: 0,
      color: '#93a1b5',
      harness: HarnessId.of('dev'),
      memories: true,
      routes: routesOf({
        stations: [StationId.of('station_2')],
        ends: false,
      }),
    });
    const said = [
      'such as a tool the sandbox image lacks, a service that is down or a secret that is not set',
      'Write it in your note instead',
      'A trap that comes with the code or with how the team works is worth remembering',
    ];

    for (const briefing of [brief(remembering), brief(triage())]) {
      for (const each of said) {
        expect(briefing).toContain(each);
      }
      expect(briefing).not.toContain('a trap in the environment');
    }
    expect(brief(remembering)).toContain('Before you hand over, propose');
    expect(brief(triage())).not.toContain('Before you hand over, propose');
  });

  it('says nothing of decisions where none are on record', () => {
    expect(brief(triage())).not.toContain('Decisions on record');
  });

  it('lets the task speak for itself at a station with nothing to say', () => {
    expect(brief(triage())).toContain('## Fix the queue');
  });

  it('carries forward what earlier stations left behind', () => {
    const noted = withNotes(
      task('station_1'),

      TaskNote.of({
        position: NotePosition.of(0),
        voice: Voice.station(),
        station: StationName.of('Triage'),
        stationId: StationId.of('station_triage'),
        body: TaskNoteBody.of('Reproduced on restart.'),
        at: new Date('2026-08-28T10:00:00.000Z'),
        kind: 'passed',
      }),
    );

    expect(brief(triage(), noted)).toContain(
      '## Already done\n\n### Triage\n\nReproduced on restart.',
    );
  });

  it('carries forward a note of a station its line no longer names, without a heading', () => {
    const noted = withNotes(
      task('station_1'),

      TaskNote.of({
        position: NotePosition.of(0),
        voice: Voice.station(),
        station: null,
        stationId: StationId.of('station_gone'),
        body: TaskNoteBody.of('Reproduced on restart.'),
        at: new Date('2026-08-28T10:00:00.000Z'),
        kind: 'passed',
      }),
    );

    expect(brief(triage(), noted)).toContain(
      '## Already done\n\nReproduced on restart.',
    );
  });

  it('says where in the workspace each file handed over will be', () => {
    const queue = Attachment.of({
      id: 'file_1',
      name: 'queue.png',
      contentType: 'image/png',
      size: 2048,
    });
    const log = Attachment.of({
      id: 'file_2',
      name: 'trace.log',
      contentType: 'text/plain',
      size: 3 * 1024 * 1024,
    });

    const noted = withNotes(
      Task.add({
        line: lineOf(triage(), at('station_2', 'Spec', 1)),
        at: StationId.of('station_1'),
        title: TaskTitle.of('Fix the queue'),
        attachments: [queue],
        rank: TaskRank.of('i'),
        createdBy: UserId.of('user_1'),
        now: new Date('2026-08-28T09:15:00.000Z'),
        newId: () => 'task_1',
      }),
      TaskNote.of({
        position: NotePosition.of(0),
        voice: Voice.person(UserId.of('user_1')),
        station: StationName.of('Triage'),
        stationId: StationId.of('station_triage'),
        body: TaskNoteBody.of('Here is the log.'),
        at: new Date('2026-08-28T10:00:00.000Z'),
        kind: 'message',
        attachments: [log],
      }),
    );

    const briefing = brief(triage(), noted);

    expect(briefing).toContain(
      '## Fix the queue\n\nAttached, in the workspace:\n- `.spotlight/attachments/file_1/queue.png` (image/png, 2 KB)',
    );
    expect(briefing).toContain(
      '### Triage\n\nHere is the log.\n\nAttached, in the workspace:\n- `.spotlight/attachments/file_2/trace.log` (text/plain, 3.0 MB)',
    );
  });

  it('says how to hand over the task to the next station', () => {
    const briefing = brief(triage());

    expect(briefing).toContain('spotlight handover --next');
    expect(briefing).toContain(
      'names a station to pass the task to, by its key: "spec" (Spec)',
    );
  });

  it('asks for the handover note in Markdown, piped in when it is long', () => {
    expect(brief(triage())).toContain(
      'Write it in Markdown. Pipe a long note in, as `spotlight handover --next "…" < note.md`.',
    );
  });

  it('says how to close work only where the station may close it', () => {
    const finishing = at(
      'station_1',
      'Triage',
      0,
      undefined,
      ['station_2'],
      true,
    );

    expect(brief(triage())).not.toContain('--next "done"');
    expect(brief(finishing)).toContain('--next "done"');
  });

  it('says how to suggest closing the task to a person', () => {
    expect(brief(triage())).toContain(
      'add `--suggest "done"` to `--next "review"`. The person gets a button to close the task.',
    );
  });

  it('does not offer an ending among the stations', () => {
    expect(brief(triage())).not.toContain('(Spec), "done"');
  });

  it('does not offer a person among the stations', () => {
    const briefing = brief(triage());

    expect(briefing).not.toContain('(Spec), "review"');
    expect(briefing).toContain('That is not a station');
  });

  it('does not offer the station the task is at', () => {
    expect(brief(triage())).not.toContain('"triage"');
  });

  it('tells the agent to ask through the handover, not the terminal', () => {
    const briefing = brief(triage());

    expect(briefing).toContain('Nobody is watching this terminal');
    expect(briefing).toContain('put the question in the note');
  });

  describe('the tools a station enables for a run', () => {
    const enabled = (tool: string, providedBy: string) =>
      DeclaredTool.of({
        readOnly: false,
        tool: Tool.of(tool),
        description: 'Does it.',
        providedBy,
      });

    it('names the integrations its tools come from, and how to find and call one', () => {
      const briefing = brief(triage(), undefined, [], [], null, [
        enabled('linear.issue-create', 'Linear'),
        enabled('linear.comment', 'Linear'),
        enabled('petstore.pet-add', 'Petstore'),
      ]);

      expect(briefing).toContain(
        '## Tools\n\nYour station enables tools from Linear (2) and Petstore (1).',
      );
      expect(briefing).toContain('`spotlight tools search "<words>"`');
      expect(briefing).toContain('`spotlight tools describe <tool>`');
    });

    it('says nothing of tools where it has only Spotlight’s own enabled', () => {
      const pullRequest = builtInTool(Tool.of('pull-request'))?.declared;

      expect(
        brief(
          triage(),
          undefined,
          [],
          [],
          null,
          pullRequest ? [pullRequest] : [],
        ),
      ).not.toContain('## Tools');
      expect(brief(triage())).not.toContain('spotlight tools search "');
    });
  });

  describe('a station that opens the task’s pull request', () => {
    const pullRequest = builtInTool(Tool.of('pull-request'))?.declared;
    const opening = pullRequest ? [pullRequest] : [];

    it('says to open it with the pull-request tool, not by asking a person', () => {
      const briefing = brief(triage(), undefined, [], [], null, opening);

      expect(briefing).toContain(
        '## Opening the pull request\n\nThis station opens the task’s pull request: open it yourself with `spotlight tools call pull-request --title "…" --body "…"`, not by asking a person.',
      );
      expect(briefing.indexOf('## Opening the pull request')).toBeLessThan(
        briefing.indexOf('## When you are done'),
      );
    });

    it('says nothing of it where a person drives the session', () => {
      const station = triage();
      const line = lineOf(station, at('station_2', 'Spec', 1));
      const briefing = TaskBriefing.brief({
        task: task(station.id.value).briefedOn(line).withDecisions([]),
        line,
        skills: builtIn,
        listedIn: null,
        memories: [],
        memoryFolder: null,
        tools: opening,
        boundSecrets: [],
        sandboxEnv: [],
        grants: AppGrants.unread(),
        drivenByAPerson: true,
      });

      expect(briefing).not.toContain('## Opening the pull request');
    });

    it('says nothing of it at a station that opens none', () => {
      expect(brief(triage())).not.toContain('## Opening the pull request');
    });
  });

  describe('the secrets its profile has egress inject for a run', () => {
    const bound = (
      name: string,
      bindings: BoundSecret['bindings'],
    ): BoundSecret => ({
      name: SecretName.of(name),
      bindings,
      awaitingValue: false,
      allowsSandbox: false,
    });

    it('says where to send the stand-in of each secret, and never a value', () => {
      const briefing = brief(
        triage(),
        undefined,
        [],
        [],
        null,
        [],
        [
          bound('STAGING_VIEWER', [
            {
              host: 'staging.example.com',
              location: 'header',
              name: 'authorization',
              sent: 'Bearer spotlight-egress:STAGING_VIEWER',
            },
          ]),
          bound('MAPS_KEY', [
            {
              host: 'maps.googleapis.com',
              location: 'query',
              name: 'key',
              sent: 'spotlight-egress:MAPS_KEY',
            },
          ]),
          bound('UNBOUND', []),
        ],
      );

      expect(briefing).toContain(
        [
          '## Secrets',
          'Egress puts these workspace secrets into the requests you send. Send the stand-in as shown, and egress replaces it with the value. You never see the values. A request without the stand-in goes out without the secret.',
          [
            '- `STAGING_VIEWER` to staging.example.com: send `Bearer spotlight-egress:STAGING_VIEWER` in the `authorization` header',
            '- `MAPS_KEY` to maps.googleapis.com: send `spotlight-egress:MAPS_KEY` as the `key` query parameter',
            '- `UNBOUND`: bound to no host, so no request gets it',
          ].join('\n'),
        ].join('\n\n'),
      );
    });

    it('says nothing of secrets where its profile injects none', () => {
      expect(brief(triage())).not.toContain('## Secrets');
    });

    it('names each variable that holds a secret’s real value, and warns what is not redacted', () => {
      const briefing = brief(
        triage(),
        undefined,
        [],
        [],
        null,
        [],
        [],
        [
          {
            variable: 'GITHUB_APP_PRIVATE_KEY',
            secret: SecretName.of('DEV_GITHUB_APP_KEY'),
          },
        ],
      );

      expect(briefing).toContain('## Secrets in your environment');
      expect(briefing).toContain(
        '- `GITHUB_APP_PRIVATE_KEY`: secret `DEV_GITHUB_APP_KEY`',
      );
      expect(briefing).toContain(
        'but not in files, attachments, commits or the workspace archive',
      );
    });
  });

  it('says that a handover to no station puts the task in front of a person', () => {
    expect(brief(triage())).toContain('puts the task in front of a person');
  });

  describe('the skills a station enables for a run', () => {
    const listed = (station: Station) => {
      const line = lineOf(station, at('station_2', 'Spec', 1));

      return TaskBriefing.brief({
        task: task(station.id.value).briefedOn(line),
        line,
        skills: builtIn,
        listedIn: '.spotlight/skills',
        memories: [],
        memoryFolder: null,
        tools: [],
        boundSecrets: [],
        sandboxEnv: [],
        grants: AppGrants.unread(),
      });
    };

    it('pastes no skill in, and lists none, where the harness reads them itself', () => {
      const briefing = brief(triage());

      expect(briefing).not.toContain(HANDOVER_TEXT);
      expect(briefing).not.toContain(PULL_REQUEST_TEXT);
      expect(briefing).not.toContain('## Skills');
    });

    it('lists each where it is laid, by what it is for, where the harness does not read them', () => {
      const briefing = listed(triage());

      expect(briefing).toContain('## Skills');
      expect(briefing).toContain(
        '- `.spotlight/skills/spotlight-handover/SKILL.md` — Handing over.',
      );
      expect(briefing).not.toContain(HANDOVER_TEXT);
    });

    it('keeps the station’s own instructions above the skills it lists', () => {
      const briefing = listed(
        at('station_1', 'Triage', 0, '## Role\n\nSort it.', ['station_2']),
      );

      expect(briefing.indexOf('Sort it.')).toBeLessThan(
        briefing.indexOf('## Skills'),
      );
    });
  });

  describe('the review comments that wait for a reply', () => {
    const received = (body: string, named: string | null) =>
      TaskNote.of({
        position: NotePosition.of(0),
        station: StationName.of('Code Review'),
        stationId: StationId.of('station_code_review'),
        body: TaskNoteBody.of(body),
        at: new Date('2026-08-31T12:00:00.000Z'),
        voice: Voice.world(),
        anchor: nonEmpty(named)
          ? Anchor.of({
              body: 'pin this.',
              path: 'compose.yml',
              from: 22,
              reviewComment: named,
            })
          : null,
        kind: 'message',
      });

    const reviewed = () =>
      withNotes(
        task('station_1'),
        received('The pull request was merged.', null),
        received(
          'The pull request was commented on.\n\ncompose.yml:22\npin this.',
          'PRRC_kwDO',
        ),
      );

    it('names each one the way the agent must name it back', () => {
      const briefing = brief(triage(), reviewed());

      expect(briefing).toContain('## Replying to review comments');
      expect(briefing).toContain('- `c1` — compose.yml:22 — pin this.');
    });

    it('lists where and what without reading the note back', () => {
      const briefing = brief(triage(), reviewed());

      expect(briefing).not.toContain('The pull request was commented on. —');
    });

    it('shows the command with a handle that is actually open', () => {
      expect(brief(triage(), reviewed())).toContain('spotlight reply --to c1');
      expect(brief(triage(), reviewed())).not.toContain('--to c0');
    });

    it('leaves out a review comment that has no place to reply to', () => {
      expect(brief(triage(), reviewed())).not.toContain('`c0`');
    });

    it('says nothing about replies where there is no review comment', () => {
      expect(brief(triage())).not.toContain('## Replying to review comments');
    });
  });

  describe('a review that runs again', () => {
    const PULL = PullRequestUrl.of('https://github.com/acme/api/pull/7');

    const reviewing = () =>
      task('station_1').reviews(
        PULL,
        { outside: false },
        lineOf(at('station_1', 'Current', 0)),
        new Date('2026-08-28T09:15:00.000Z'),
      );

    const handedOver = (voice: Voice) =>
      TaskNote.of({
        position: NotePosition.of(0),
        station: StationName.of('Triage'),
        stationId: StationId.of('station_1'),
        body: TaskNoteBody.of('Requested changes: the retry never stops.'),
        at: new Date('2026-08-31T12:00:00.000Z'),
        voice,
        anchor: null,
        kind: 'message',
      });

    it('says the earlier verdict stands until a new review, and to approve what is fixed', () => {
      const briefing = brief(
        triage(),
        withNotes(reviewing(), handedOver(Voice.station(RunId.of('run_1')))),
      );

      expect(briefing).toContain('## Reviewing again');
      expect(briefing).toContain(
        'stays on GitHub, with its verdict, until you submit a new one',
      );
      expect(briefing).toContain('`--verdict approve`');
    });

    it('says that an approval may arrive as a comment, and not to submit again for it', () => {
      expect(
        brief(
          triage(),
          withNotes(reviewing(), handedOver(Voice.station(RunId.of('run_1')))),
        ),
      ).toContain(
        'Spotlight may post an approval as a comment, for example after a push or in a later turn. An earlier request for changes then stays. Do not check for it or submit again.',
      );
    });

    it('says nothing of an earlier review where no run reviewed before', () => {
      expect(
        brief(triage(), withNotes(reviewing(), handedOver(Voice.world()))),
      ).not.toContain('## Reviewing again');
    });

    it('says nothing of an earlier review on a task that reviews no pull request', () => {
      expect(
        brief(
          triage(),
          withNotes(
            task('station_1'),
            handedOver(Voice.station(RunId.of('run_1'))),
          ),
        ),
      ).not.toContain('## Reviewing again');
    });
  });

  describe('what the team has learned', () => {
    it('lists the memories that the team approved, each by its key', () => {
      const briefing = brief(
        triage(),
        undefined,
        [],
        [
          {
            id: 'memory_1',
            key: 'delivery/uploads-queue',
            body: 'Retrying uploads from a queue needs a worker we do not run.',
          },
        ],
      );

      expect(briefing).toContain('## What the team has learned');
      expect(briefing).toContain(
        '- **delivery/uploads-queue**: Retrying uploads from a queue needs a worker we do not run.',
      );
    });

    it('says nothing of memory when the team has approved none that bear on it', () => {
      expect(brief(triage())).not.toContain('What the team has learned');
    });

    it('points at the memory folder, says when to look there, and how to propose something to keep', () => {
      const briefing = brief(
        triage(),
        undefined,
        [],
        [
          {
            id: 'memory_1',
            key: 'memory-12',
            body: 'Uploads retry in the request.',
          },
        ],
        {
          path: '.spotlight/memory',
          guide:
            '```\nteam/       the whole team\nstation/    this station\n```\n\nLook there before you:',
        },
      );

      expect(briefing).toContain('## The rest of what the team remembers');
      expect(briefing).toContain(
        'The list above is only what bears most closely on this work.',
      );
      expect(briefing).toContain('`.spotlight/memory/` in the workspace');
      expect(briefing).toContain(
        '```\nteam/       the whole team\nstation/    this station\n```\n\nLook there before you:\n\nFollow what you find',
      );
      expect(briefing).toContain('changing them changes nothing');
      expect(briefing).toContain(
        '`spotlight remember --body "…" [--scope team|line|station] [--path <path>]`, choosing the widest scope that is still true',
      );
      expect(briefing).toContain(
        'Where one is wrong or no longer applies, run `spotlight forget <key> --because "…"`; a person approves it before the team forgets it.',
      );
      expect(briefing).toContain(
        'one file per memory at `.spotlight/memory/<key>.md`',
      );
      expect(briefing).not.toContain('--kind');
      expect(briefing).not.toContain('--supersedes');
      expect(briefing).not.toContain('spotlight recall "');
    });

    it('says nothing of a memory folder where nothing applies, but still how to propose one', () => {
      const briefing = brief(triage());

      expect(briefing).not.toContain('The rest of what the team remembers');
      expect(briefing).toContain('## Remembering');
    });
  });
  describe('the workspace', () => {
    const inBoth = () =>
      lineIn(
        ['acme/api', 'acme/web'].map((name) =>
          repositoryOf(Repository.of(name)),
        ),
        triage(),
        at('station_2', 'Spec', 1),
      );

    const briefed = (noted: Task) =>
      TaskBriefing.brief({
        task: noted.briefedOn(inBoth()),
        line: inBoth(),
        skills: builtIn,
        listedIn: null,
        memories: [],
        memoryFolder: null,
        tools: [],
        boundSecrets: [],
        sandboxEnv: [],
        grants: AppGrants.unread(),
      });

    it('lists every repository the line works in, side by side', () => {
      const briefing = briefed(task('station_1'));

      expect(briefing).toContain(
        'These repositories are checked out side by side',
      );
      expect(briefing).toContain('- `api/` — acme/api');
      expect(briefing).toContain('- `web/` — acme/web');
    });

    it('lists only the reviewed repository for a review', () => {
      const reviewing = task('station_1').reviews(
        PullRequestUrl.of('https://github.com/acme/web/pull/7'),
        { outside: false },
        lineOf(at('station_1', 'Current', 0)),
        new Date(0),
      );

      const briefing = briefed(reviewing);

      expect(briefing).toContain('The repository is checked out in:');
      expect(briefing).toContain('- `web/` — acme/web');
      expect(briefing).not.toContain('acme/api');
    });

    it('says the workspace persists from one run and station to the next', () => {
      expect(briefed(task('station_1'))).toContain(
        'The task keeps this workspace from one run and station to the next',
      );
    });
  });
});
