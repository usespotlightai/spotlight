import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { ListedProposal } from '@work/application/contracts/listed-proposal.contract';

const placed = (proposal: ListedProposal): string =>
  nonEmpty(proposal.line) && nonEmpty(proposal.station)
    ? ` (${proposal.line} › ${proposal.station})`
    : '';

export const ChannelReplies = {
  unknownPerson:
    'Your account email doesn’t match a member of this Spotlight workspace. Add it in Settings › Emails or join the workspace with that address, then try again.',

  notInTeam:
    'Join the Spotlight team that receives these messages to continue. Ask a team admin to add you, then try again.',

  notTheStarter:
    'Only the person who started this chat can talk to it. To ask your own question, mention Spotlight in a new message.',

  nothingSaid: 'Add your question after the mention.',

  taskCompleted:
    'This task is completed, so Spotlight cannot reopen it. To ask for more, mention Spotlight in a new message.',

  failed: 'Couldn’t finish the reply. Try again.',

  alreadyMerged:
    'This pull request is already merged, so Spotlight will not review it.',

  mixedImages:
    'No single line includes all team repositories, and the lines use different images. Ask a team admin to use the same image across lines or add all repositories to one line.',

  mixedWorkingCopyStores:
    'No single line includes all team repositories, and the lines use different working copy stores. Ask a team admin to use the same store across lines or add all repositories to one line.',

  noneOpen: 'This chat has no open proposal.',

  unknownHarness(harness: string): string {
    return `This integration uses an unknown harness, ${harness}. Ask a team admin to change it.`;
  },

  unnamed(open: number): string {
    return `This chat has ${open} open proposals. Name one, as in “accept 2”.`;
  },

  noSuch(number: number): string {
    return `This chat has no open proposal ${number}.`;
  },

  dismissed(title: string): string {
    return `Dismissed “${title}”.`;
  },

  created(title: string): string {
    return `Created the task “${title}”. Its questions come in a new thread in this channel.`;
  },

  answered(said: string | null, open: readonly ListedProposal[]): string {
    if (open.length === 0) {
      return said ?? '';
    }

    const only = open.length === 1;
    const listed = open.map(
      (each) => `${each.number}. ${each.title}${placed(each)}`,
    );

    return [
      ...(nonEmpty(said) ? [said, ''] : []),
      only ? 'Open proposal:' : 'Open proposals:',
      ...listed,
      only
        ? 'To create the task, reply “accept”. To remove it, reply “dismiss”.'
        : 'To create a task, reply “accept” and its number, as in “accept 1”. To remove one, reply “dismiss” and its number.',
    ].join('\n');
  },
};
