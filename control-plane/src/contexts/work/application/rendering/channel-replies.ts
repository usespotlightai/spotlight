import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type { ListedProposal } from '@work/application/contracts/listed-proposal.contract';

const placed = (proposal: ListedProposal): string =>
  nonEmpty(proposal.line) && nonEmpty(proposal.station)
    ? ` (${proposal.line} › ${proposal.station})`
    : '';

export const ChannelReplies = {
  unknownPerson:
    'Sorry, no member of this Spotlight workspace uses the email of your account. Add that email in Spotlight under Settings › Emails, or join the workspace with it. Then try again.',

  notInTeam:
    'Sorry, you are not a member of the Spotlight team that reads these messages. Ask a workspace admin to add you, then try again.',

  notOnTeamOf(agent: string): string {
    return `Sorry, only members of ${agent}’s team can ask it. Ask a workspace admin to add you.`;
  },

  notTheStarter:
    'Only the person who started this chat can talk to it. To ask your own question, mention Spotlight in a new message.',

  nothingSaid: 'Please write your question after the mention.',

  taskCompleted:
    'This task is completed, so Spotlight cannot reopen it. To ask for more, mention Spotlight in a new message.',

  failed: 'Sorry, Spotlight could not finish this answer. Please try again.',

  alreadyMerged:
    'This pull request is already merged, so Spotlight will not review it.',

  mixedImages:
    'Sorry, no line of this team has all its repositories, and the lines run in different images. Ask a workspace admin to give the lines one image, or one line all the repositories.',

  mixedWorkingCopyStores:
    'Sorry, no line of this team has all its repositories, and the lines keep their working copies in different stores. Ask a workspace admin to give the lines one store, or one line all the repositories.',

  noneOpen: 'This chat has no open proposal.',

  unknownHarness(harness: string): string {
    return `Sorry, this integration names the harness ${harness}, which Spotlight does not know. Ask a workspace admin to change it.`;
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
        ? `To create the task, reply “${mention}accept”. To remove it, reply “${mention}dismiss”.`
        : `To create a task, reply “accept” and its number, as in “${mention}accept 1”. To remove one, reply “dismiss” and its number.`,
    ].join('\n');
  },
};
