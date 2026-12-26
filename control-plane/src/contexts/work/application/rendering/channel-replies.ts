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
    'Only the person who started this chat can reply. Mention Spotlight in a new message to start your own chat.',

  nothingSaid: 'Add your question after the mention.',

  taskCompleted:
    'This task is complete and can’t be reopened. Mention Spotlight in a new message to ask a follow-up question.',

  failed: 'Couldn’t finish the reply. Try again.',

  alreadyMerged: 'Spotlight can’t review a merged pull request.',

  mixedImages:
    'No single line includes all team repositories, and the lines use different images. Ask a team admin to use the same image across lines or add all repositories to one line.',

  mixedWorkingCopyStores:
    'No single line includes all team repositories, and the lines use different working copy stores. Ask a team admin to use the same store across lines or add all repositories to one line.',

  noneOpen: 'There are no open proposals in this chat.',

  unknownHarness(harness: string): string {
    return `Spotlight doesn’t recognize the harness “${harness}”. Ask a team admin to update this integration.`;
  },

  unnamed(open: number): string {
    return `This chat has ${open} open proposals. Include the proposal number, for example “accept 2”.`;
  },

  noSuch(number: number): string {
    return `This chat has no open proposal ${number}.`;
  },

  dismissed(title: string): string {
    return `Dismissed “${title}”.`;
  },

  created(title: string): string {
    return `Created the task “${title}”. Follow-up questions will appear in a new thread in this channel.`;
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
        ? 'Reply “accept” to create the task or “dismiss” to remove the proposal.'
        : 'Reply with “accept” or “dismiss” and the proposal number, for example “accept 1”.',
    ].join('\n');
  },
};
