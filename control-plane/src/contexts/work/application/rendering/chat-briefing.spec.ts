import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Release } from '@shared-kernel/domain/value-objects/release.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  BriefedMemory,
  MemoryFolder,
} from '@work/application/ports/team-memories.port';
import { ChatBriefing } from '@work/application/rendering/chat-briefing';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import { CiSetup } from '@work/domain/value-objects/ci-setup.vo';
import { ConfigFolder } from '@work/domain/value-objects/config-folder.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TargetStation } from '@work/domain/value-objects/target-station.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TraceReference } from '@work/domain/value-objects/trace-reference.vo';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { z } from 'zod';

const WORKFLOW = z.object({
  jobs: z.record(
    z.string(),
    z.object({
      steps: z.array(
        z.object({ name: z.string().optional(), run: z.string().optional() }),
      ),
    }),
  ),
});

const NOW = new Date('2026-09-26T09:00:00.000Z');
const LEON = UserId.of('user_1');

const traceOf = (id: string, title: string) =>
  TraceReference.of({
    taskId: TaskId.of(id),
    title: TaskTitle.of(title),
    teamId: TeamId.of('team_1'),
  });

const started = (traces: readonly TraceReference[] = []) =>
  Chat.start({
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: LEON,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.fromInput('Why did these fail?'),
    traces,
    now: NOW,
    newId: () => 'chat_1',
  });

const brief = (
  chat: Chat,
  memories: readonly BriefedMemory[] = [],
  memoryFolder: MemoryFolder | null = null,
  lines: readonly LineMap[] = [],
  release: Release | null = null,
  extensions: readonly string[] = [],
) =>
  ChatBriefing.brief({
    chat,
    team: 'Core',
    lines,
    memories,
    memoryFolder,
    spotlightUrl: 'https://app.usespotlight.ai',
    release,
    extensions,
  });

const DELIVERY = lineMapOf({
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationOf({
      id: StationId.of('station_0'),
      key: StationKey.of('backlog'),
      name: StationName.of('Backlog'),
      position: 0,
      color: '#a3a8b0',
      kind: 'backlog',
    }),
    stationOf({
      id: StationId.of('station_2'),
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 2,
      color: '#a3a8b0',
      kind: 'completed',
    }),
    stationOf({
      id: StationId.of('station_1'),
      key: StationKey.of('implementation'),
      name: StationName.of('Building'),
      position: 1,
      color: '#a3a8b0',
      harness: HarnessId.of('claude-code'),
      kind: 'work',
    }),
  ],
});

const followingUp = (chat: Chat, traces: readonly TraceReference[]) => {
  const handed = chat
    .assignRun(RunId.of('run_1'), NOW)
    .runEnded(RunId.of('run_1'), {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    })
    .chat.addMessage({
      by: LEON,
      body: ChatMessageBody.fromInput('And this one?'),
      traces,
      at: NOW,
    })
    .assignRun(RunId.of('run_2'), NOW);
  const event = handed
    .pullEvents()
    .filter((each): each is ChatRunAssigned => each instanceof ChatRunAssigned)
    .pop();

  return ChatBriefing.followUp(handed, event?.acknowledged ?? []);
};

const targetStationChat = () =>
  Chat.start({
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: LEON,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.fromInput('Improve this station.'),
    targetStation: IMPLEMENTATION,
    now: NOW,
    newId: () => 'chat_1',
  });

const IMPLEMENTATION = TargetStation.rehydrate({
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  lineKey: LineKey.of('delivery'),
  lineName: LineName.of('Delivery'),
  stationId: StationId.of('station_1'),
  stationKey: StationKey.of('implementation'),
  stationName: StationName.of('Implementation'),
});

describe('ChatBriefing', () => {
  it('briefs a chat with what its offered tool extensions say', () => {
    const briefed = brief(targetStationChat(), [], null, [DELIVERY], null, [
      '## Improving a station\n\nRead its history first.',
    ]);

    expect(briefed).toContain('## Improving a station');
    expect(briefed).toContain('Read its history first.');
  });

  it('asks for the choices that tasks of one plan share to be written in each of them', () => {
    const briefed = brief(started());

    expect(briefed).toContain(
      'Tasks of a plan that do not wait for each other can run at the same time, also when they wait for the same earlier task.',
    );
    expect(briefed).toContain(
      'Write it in the same words in the description of each',
    );
  });

  it('says nothing of a target station where none was shared', () => {
    expect(brief(started())).not.toContain('spotlight history --line');
  });

  it('tells where Spotlight’s configuration and docs are, and asks to follow the docs to set Spotlight up', () => {
    const briefing = brief(started());

    expect(briefing).toContain('## Configuring Spotlight');
    expect(briefing).toContain('`usespotlightai/spotlight`');
    expect(briefing).toContain('`usespotlightai/slack/spotlight`');
    expect(briefing).toContain('https://docs.usespotlight.ai/llms.txt');
    expect(briefing).toContain('how to configure their Spotlight');
    expect(briefing).toContain('first read the docs page for it');
    expect(briefing).toContain('If you cannot open the docs, say so');
  });

  it('lists what the spotlight CLI can do, and requests a check of it before saying something cannot be known', () => {
    const briefing = brief(started());

    expect(briefing).toContain('## What the `spotlight` CLI can do');
    expect(briefing).toContain('`spotlight history`');
    expect(briefing).toContain('`spotlight trace`');
    expect(briefing).toContain('`spotlight recall`');
    expect(briefing).toContain('`spotlight --help`');
  });

  it('names the command for each shared trace, and how to read one', () => {
    const briefed = brief(started([traceOf('task_1', 'Retries back off')]));

    expect(briefed).toContain(
      '- Retries back off: `spotlight trace --task task_1`',
    );
    expect(briefed).toContain('## Reading a trace');
  });

  it('says nothing of traces where none was shared', () => {
    const briefed = brief(started());

    expect(briefed).not.toContain('spotlight trace --task');
    expect(briefed).not.toContain('## Reading a trace');
  });

  it('follows up with the messages sent since the last run', () => {
    const followed = followingUp(started(), []);

    expect(followed).toBe('And this one?');
  });

  it('explains reading a trace when the first one comes later', () => {
    const followed = followingUp(started(), [
      traceOf('task_2', 'Checks go red'),
    ]);

    expect(followed).toContain('`spotlight trace --task task_2`');
    expect(followed).toContain('## Reading a trace');
  });

  it('does not explain reading a trace twice', () => {
    const followed = followingUp(
      started([traceOf('task_1', 'Retries back off')]),
      [traceOf('task_2', 'Checks go red')],
    );

    expect(followed).toContain('`spotlight trace --task task_2`');
    expect(followed).not.toContain('## Reading a trace');
  });

  it('briefs a fresh chat with what the team has learned', () => {
    const briefing = brief(started(), [
      {
        id: 'memory_1',
        handle: 'M-3',
        kind: 'preference',
        body: 'Name branches after the ticket.',
      },
    ]);

    expect(briefing).toContain('## What the team has learned');
    expect(briefing).toContain(
      '- **M-3** · preference: Name branches after the ticket.',
    );
  });

  it('points a chat at the memory folder, without the line or station, and never tells it to remember', () => {
    const briefing = brief(started(), [], {
      path: '.spotlight/memory',
      guide: '```\nteam/    the whole team\n```',
    });

    expect(briefing).toContain('## The rest of what the team remembers');
    expect(briefing).toContain('`.spotlight/memory/`');
    expect(briefing).not.toContain('station/ ');
    expect(briefing).not.toContain('spotlight remember --kind');
  });

  it('says nothing of a memory folder where nothing applies', () => {
    expect(brief(started())).not.toContain(
      'The rest of what the team remembers',
    );
  });

  describe('a chat that makes a change itself', () => {
    const WEB = PullRequestUrl.of('https://github.com/acme/web/pull/7');
    const withPullRequest = () =>
      Chat.start({
        lines: [],
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        startedBy: LEON,
        harness: HarnessId.of('claude-code'),
        repositories: [Repository.of('acme/web')],
        body: ChatMessageBody.fromInput('Show icons for videos.'),
        now: NOW,
        newId: () => 'chat_1',
      })
        .assignRun(RunId.of('run_1'), NOW)
        .openedPullRequest({
          runId: RunId.of('run_1'),
          title: 'Show video icons',
          repository: Repository.of('acme/web'),
          pullRequest: ChatPullRequest.of({
            task: TaskId.of('task_1'),
            url: WEB,
          }),
          at: NOW,
        });

    it('says when to make a change here and how to open its pull request', () => {
      const briefing = brief(started());

      expect(briefing).toMatch(/^You are working together with a person/);
      expect(briefing).toContain('## Making a change here');
      expect(briefing).toContain(
        'spotlight tools call open-pull-request --repository <owner/name> --branch <branch>',
      );
      expect(briefing).not.toContain('## Your pull requests');
    });

    it('lists the pull requests it opened so far', () => {
      expect(brief(withPullRequest())).toContain(
        `## Your pull requests\n\n- ${WEB.value}`,
      );
    });

    it('follows up with what happened to the pull request, saying where it came from', () => {
      const handed = withPullRequest()
        .runEnded(RunId.of('run_1'), {
          session: HarnessSession.of('session_1'),
          claimedBy: null,
          lastWordsAt: null,
          endedAt: NOW,
        })
        .chat.heard({
          task: TaskId.of('task_1'),
          body: ChatMessageBody.of('Checks failed on web.'),
          wakes: true,
          at: NOW,
        })
        .assignRun(RunId.of('run_2'), NOW);
      const event = handed
        .pullEvents()
        .filter(
          (each): each is ChatRunAssigned => each instanceof ChatRunAssigned,
        )
        .pop();

      expect(ChatBriefing.followUp(handed, event?.acknowledged ?? [])).toBe(
        "From the pull request's task:\n\nChecks failed on web.",
      );
    });
  });

  describe('a setup chat', () => {
    const setup = Chat.start({
      lines: [],
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      startedBy: LEON,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.fromInput('Set up our configuration.'),
      setup: ConfigFolder.of({ repository: 'acme/infra', folder: 'spotlight' }),
      now: NOW,
      newId: () => 'chat_1',
    });

    it('requests a pull request with the team’s Terraform, never an apply', () => {
      const briefing = brief(setup);

      expect(briefing).toContain('Spotlight configuration as code');
      expect(briefing).toContain('Never run `terraform apply`');
      expect(briefing).not.toContain(
        'You are not here to make the change yourself',
      );
    });

    it('tells where Spotlight’s docs are', () => {
      const briefing = brief(setup);

      expect(briefing).toContain('## Configuring Spotlight');
      expect(briefing).toContain('https://docs.usespotlight.ai/llms.txt');
    });

    it('names where the configuration goes, as checked out', () => {
      const briefing = brief(setup);

      expect(briefing).toContain('`acme/infra`, under `spotlight/`');
      expect(briefing).toContain('`infra/spotlight/`');
      expect(briefing).toContain('spotlight tools call setup-pull-request');
      expect(briefing).toContain(
        '"$SPOTLIGHT_URL/api/v1/resources/workspaces/ws_1/export"',
      );
      expect(briefing).toContain('terraform plan');
    });

    it('offers Spotlight’s state backend, and signs in to it with the run’s token', () => {
      const briefing = brief(setup);

      expect(briefing).toContain('recommend that Spotlight keeps the state');
      expect(briefing).toContain(
        '"$SPOTLIGHT_URL/api/v1/resources/workspaces/ws_1"',
      );
      expect(briefing).toContain(
        'address        = "https://app.usespotlight.ai/api/terraform/workspaces/<slug>/states/default"',
      );
      expect(briefing).toContain(
        'lock_address   = "https://app.usespotlight.ai/api/terraform/workspaces/<slug>/states/default/lock"',
      );
      expect(briefing).toContain('username       = "spotlight"');
      expect(briefing).toContain(
        'keep the `provider "spotlight"` block in `terraform.tf` as the export wrote it',
      );
      expect(briefing).toContain('TF_HTTP_PASSWORD=$(spotlight token)');
      expect(briefing).toContain(
        'export TF_HTTP_PASSWORD=$SPOTLIGHT_API_TOKEN',
      );
    });

    it('suggests Docker Compose as the setup command of a repository that has a Compose file', () => {
      const briefing = brief(setup);

      expect(briefing).toContain('a Compose file (`compose.yaml`');
      expect(briefing).toContain(
        'suggest `docker compose up -d --wait` as its `setup` command',
      );
      expect(briefing).toContain('needs Docker where their runs run');
    });

    it('leads the team to own what it ships in production', () => {
      const briefing = brief(setup);

      expect(briefing).toContain('### 5. Connect operations');
      expect(briefing).toContain('Always talk about operations.');
      expect(briefing).toContain('`events[].raise.opens`');
      expect(briefing).toContain(
        'Do not connect a tool that the team does not use.',
      );
    });

    it('warns when the configuration’s repository is all it can read', () => {
      expect(brief(setup)).toContain(
        'Only `acme/infra` is checked out. If the team’s code is in other repositories, you cannot read it in this chat.',
      );
    });

    it('does not warn when the team’s repositories are checked out too', () => {
      const reading = Chat.start({
        lines: [],
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        startedBy: LEON,
        harness: HarnessId.of('claude-code'),
        body: ChatMessageBody.fromInput('Set up our configuration.'),
        repositories: [Repository.of('acme/api')],
        setup: ConfigFolder.of({
          repository: 'acme/infra',
          folder: 'spotlight',
        }),
        now: NOW,
        newId: () => 'chat_1',
      });

      expect(brief(reading)).not.toContain(
        'is checked out. If the team’s code',
      );
    });

    const withCi = (ci: Partial<Parameters<typeof CiSetup.of>[0]> = {}) =>
      Chat.start({
        lines: [],
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        startedBy: LEON,
        harness: HarnessId.of('claude-code'),
        body: ChatMessageBody.fromInput('Set up our configuration.'),
        setup: ConfigFolder.of({
          repository: 'acme/infra',
          folder: 'spotlight',
        }).withCi(
          CiSetup.of({
            defaultBranch: 'main',
            defaultBranchProtected: true,
            pullRequestsTrustId: 'trust_plan',
            defaultBranchTrustId: 'trust_apply',
            variables: 'written',
            workflows: 'permitted',
            ...ci,
          }),
        ),
        now: NOW,
        newId: () => 'chat_1',
      });

    it('adds a workflow that plans pull requests and applies the default branch through the trusts', () => {
      const briefing = brief(withCi());

      expect(briefing).toContain('### 7. Run Terraform in GitHub Actions');
      expect(briefing).toContain('`github-pull-requests` (`trust_plan`)');
      expect(briefing).toContain(
        '`github-apply` (`trust_apply`): a push to `main` may apply',
      );
      expect(briefing).toContain('.github/workflows/spotlight.yml');
      expect(briefing).toContain(
        // oxlint-disable-next-line no-template-curly-in-string -- GitHub Actions expression syntax
        'SPOTLIGHT_OIDC_TRUST: ${{ vars.SPOTLIGHT_PLAN_TRUST }}',
      );
      expect(briefing).toContain(
        // oxlint-disable-next-line no-template-curly-in-string -- GitHub Actions expression syntax
        'SPOTLIGHT_OIDC_TRUST: ${{ vars.SPOTLIGHT_APPLY_TRUST }}',
      );
      expect(briefing).toContain('working-directory: spotlight');
      expect(briefing).toContain('### 8. Open the pull request');
      expect(briefing).toContain('Spotlight set the repository variables');
    });

    it('downloads the spotlight CLI of the control plane release', () => {
      const briefing = brief(withCi(), [], null, [], Release.of('v0.1.0'));

      expect(briefing).toContain(
        'base=https://github.com/usespotlightai/spotlight/releases/download/v0.1.0',
      );
    });

    it('downloads the canary spotlight CLI when the control plane has no published release', () => {
      const briefing = brief(withCi());

      expect(briefing).toContain(
        'base=https://github.com/usespotlightai/spotlight/releases/download/canary',
      );
      expect(briefing).not.toContain('releases/latest');
    });

    it('signs both jobs in to the state, with a workflow GitHub can read', () => {
      const briefing = brief(withCi());
      const workflow = /```yaml\n([\s\S]*?)\n```/.exec(briefing)?.[1] ?? '';
      const jobs = new Map(
        Object.entries(WORKFLOW.parse(parse(workflow)).jobs),
      );

      for (const job of ['plan', 'apply']) {
        const steps = jobs.get(job)?.steps ?? [];
        const signIn = steps.findIndex(
          (step) => step.name === 'Sign in to the state',
        );
        const init = steps.findIndex(
          (step) => step.run?.startsWith('terraform init') === true,
        );

        expect(signIn).toBeGreaterThan(0);
        expect(signIn).toBeLessThan(init);
        expect(steps[signIn]?.run).toContain('spotlight" token)');
        expect(steps[signIn]?.run).toContain('::add-mask::');
      }
      expect(briefing).toContain(
        'If the team keeps the state elsewhere, replace those two steps',
      );
      expect(briefing).toContain(
        'CI may not change trusts, so an admin changes them',
      );
      expect(briefing).toContain(
        'a pull request from a fork gets no OIDC token from GitHub',
      );
    });

    it('asks the person to add the variables when the GitHub App may not', () => {
      expect(brief(withCi({ variables: 'not-permitted' }))).toContain(
        '`SPOTLIGHT_PLAN_TRUST` = `trust_plan`, `SPOTLIGHT_APPLY_TRUST` = `trust_apply`',
      );
    });

    it('tells the agent to add the workflow when the GitHub App may change workflows', () => {
      const briefing = brief(withCi());

      expect(briefing).toContain(
        'Add `.github/workflows/spotlight.yml` at the repository root.',
      );
      expect(briefing).not.toContain('may not change workflows');
    });

    it('tells the agent not to push the workflow, but to put it in the pull request, when the GitHub App may not change workflows', () => {
      const briefing = brief(withCi({ workflows: 'not-permitted' }));

      expect(briefing).toContain(
        'The GitHub App may not change workflows, so GitHub refuses a push that adds `.github/workflows/spotlight.yml`',
      );
      expect(briefing).toContain(
        'Do not commit one unless the person tells you that the App may now change workflows.',
      );
      expect(briefing).toContain(
        'Put the workflow in the pull request description instead',
      );
      expect(briefing).toContain('accepting its updated permissions on GitHub');
      expect(briefing).not.toContain(
        'Add `.github/workflows/spotlight.yml` at the repository root.',
      );
      expect(briefing).toContain(
        // oxlint-disable-next-line no-template-curly-in-string -- GitHub Actions expression syntax
        'SPOTLIGHT_OIDC_TRUST: ${{ vars.SPOTLIGHT_APPLY_TRUST }}',
      );
      expect(briefing).toContain(
        'the person must add it as `.github/workflows/spotlight.yml` themselves, because the App may not. They can let the App change workflows by accepting its updated permissions on GitHub. Start from this, and add the `TF_VAR_` secrets that the variables need.',
      );
      expect(briefing).toContain(
        'If the team keeps the state elsewhere, replace those two steps',
      );
    });

    it('warns first when the default branch has no protection', () => {
      expect(brief(withCi({ defaultBranchProtected: false }))).toContain(
        'As far as Spotlight can see, `main` does not require an approving review. Anyone who can push to `main` can change',
      );
      expect(brief(withCi())).not.toContain(
        'does not require an approving review',
      );
    });

    it('leaves CI out of a setup that has none', () => {
      expect(brief(setup)).not.toContain('Run Terraform in GitHub Actions');
      expect(brief(setup)).toContain('### 7. Open the pull request');
    });

    it('checks out the configuration’s repository', () => {
      expect(setup.repositories.map((each) => each.value)).toEqual([
        'acme/infra',
      ]);
    });
  });

  it('numbers the proposals so far, so a new proposal can name the ones it replaces', () => {
    const proposing = started().assignRun(RunId.of('run_1'), NOW);
    const placement = ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_0'),
    });
    const twice = proposing
      .propose({
        runId: RunId.of('run_1'),
        placement,
        title: TaskTitle.of('Keep the draft'),
        description: null,
        base: null,
        at: NOW,
      })
      .propose({
        runId: RunId.of('run_1'),
        placement,
        title: TaskTitle.of('Keep the draft and its files'),
        description: null,
        base: null,
        replaces: [1],
        at: NOW,
      });

    const text = brief(twice, [], null, [DELIVERY]);

    expect(text).toContain(
      '1. Keep the draft (Backlog, replaced)\n2. Keep the draft and its files (Backlog, open)',
    );
    expect(text).toContain('--replaces <number>');
  });
});
