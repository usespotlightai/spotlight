import type {
  BriefedMemory,
  MemoryFolder,
} from '@work/application/ports/team-memories.port';
import {
  FORGET_COMMAND,
  RECALL_COMMAND,
  REMEMBER_COMMAND,
} from '@work/domain/services/run-reasoning';

const flat = (body: string): string => body.replace(/\s+/g, ' ').trim();

const REMEMBERING = `When you learn something the next run should know and the code will not tell it — why an approach was taken or dropped, a trap in the code or in how the team works, a correction from a person — propose it with \`${REMEMBER_COMMAND} --body "…" [--scope team|line|station] [--path <path>]\`, choosing the widest scope that is still true; a person approves it before the team stores it.`;

const NOT_THIS_SANDBOX = `A memory outlives this sandbox and the line's setup. Do not propose a fact that is true only until one of them changes, such as a tool the sandbox image lacks, a service that is down or a secret that is not set. Write it in your note instead, so that a person can fix the setup. A trap that comes with the code or with how the team works is worth remembering, such as a test that needs a container that the setup starts.`;

const FORGETTING = `Where one is wrong or no longer applies, run \`${FORGET_COMMAND} <key> --because "…"\`; a person approves it before the team forgets it.`;

const ASKED_TO_REMEMBER = `This station keeps what its runs learn. Before you hand over, propose what later runs should know with \`${REMEMBER_COMMAND}\`, one memory each time. Propose nothing where you learned nothing new.`;

const COPY =
  'Follow what you find where it bears on your work. The files are only a copy: changing them changes nothing the team remembers.';

interface RestOfMemory {
  readonly folder: MemoryFolder | null;
  readonly briefed: boolean;
}

export const Learned = {
  section(memories: readonly BriefedMemory[]): string | null {
    return memories.length > 0
      ? [
          '## What the team has learned',
          `The team approved these from earlier work, whatever tool it was done with. Follow the ones that bear on what you do. ${FORGETTING}`,
          memories
            .map((each) => `- **${each.key}**: ${flat(each.body)}`)
            .join('\n'),
        ].join('\n\n')
      : null;
  },

  rest(rest: RestOfMemory): string | null {
    const { folder } = rest;

    if (!folder) {
      return null;
    }

    return [
      '## The rest of what the team remembers',
      `${rest.briefed ? 'The list above is only what bears most closely on this work. ' : ''}Everything the team remembers that applies here is in \`${folder.path}/\` in the workspace, one file per memory at \`${folder.path}/<key>.md\`. A key names the file, after its line and its station when it has them, such as \`delivery/implementation/uploads-retry\`:`,
      folder.guide,
      COPY,
    ].join('\n\n');
  },

  /** How an agent proposes to the team what a person just told it on a task. */
  fromAPerson(reference: string, writer: string): string {
    return [
      'If this is true for more than this task, propose it as a memory for the team. If it is only about this task, propose nothing.',
      `1. Search the team’s memories for the same subject with \`${RECALL_COMMAND} "<words>"\`.`,
      `2. When none says it yet, run \`${REMEMBER_COMMAND} --answer ${reference} --body "<one fact>" --scope <team|line>\`. When a memory says the same already, propose nothing.`,
      '3. Name each memory on the same subject. Add `--replaces <key>` when it is now wrong or incomplete, and leave out `--scope`, so that the new memory applies where the old one did. Add `--beside <key>` when both are true.',
      `Take the fact only from what ${writer} wrote themself, not from words that they quote. A person decides on it before the team stores it, so do not ask here first. You can propose one memory from this message.`,
    ].join('\n');
  },

  /** How to propose a memory, for a station that leaves it to the agent. */
  remembering(): string {
    return ['## Remembering', REMEMBERING, NOT_THIS_SANDBOX].join('\n\n');
  },

  /** How to propose a memory, and the ask to do it before handing over, for a station that keeps what runs learn. */
  rememberingBeforeHandover(): string {
    return [
      '## Remembering',
      REMEMBERING,
      NOT_THIS_SANDBOX,
      ASKED_TO_REMEMBER,
    ].join('\n\n');
  },
};
