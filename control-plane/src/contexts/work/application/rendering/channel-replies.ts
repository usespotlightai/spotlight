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
    'Join the Spotlight team that receives these messages to continue. Ask a workspace admin to add you, then try again.',

  notOnTeamOf(agent: string): string {
    return `Only members of ${agent}’s team can ask it. Ask a workspace admin to add you.`;
  },

  notTheStarter:
    'Only the person who started this chat can reply. Mention Spotlight in a new message to start your own chat.',

  nothingSaid: 'Add your question after the mention.',

  taskCompleted:
    'This task is complete and can’t be reopened. Mention Spotlight in a new message to ask a follow-up question.',

  failed: 'Couldn’t finish the reply. Try again.',

  alreadyMerged: 'Spotlight can’t review a merged pull request.',

  mixedImages:
    'No single line includes all team repositories, and the lines use different images. Ask a workspace admin to use the same image across lines or add all repositories to one line.',

  mixedWorkingCopyStores:
    'No single line includes all team repositories, and the lines use different working copy stores. Ask a workspace admin to use the same store across lines or add all repositories to one line.',

  noneOpen: 'There are no open proposals in this chat.',

  unknownHarness(harness: string): string {
    return `Spotlight doesn’t recognize the harness “${harness}”. Ask a workspace admin to update this integration.`;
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

  // The mention is what a reply starts with where only a mention is heard, as in “@spotlight ask Juno ”.
  answered(
    said: string | null,
    open: readonly ListedProposal[],
    mention = '',
  ): string {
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
        ? `Reply “${mention}accept” to create the task or “${mention}dismiss” to remove the proposal.`
        : `Reply with “${mention}accept” or “${mention}dismiss” and the proposal number, for example “${mention}accept 1”.`,
    ].join('\n');
  },
};
