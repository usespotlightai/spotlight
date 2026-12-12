import { inertBlock } from '@memory/application/rendering/inert-markdown';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';

export interface DraftedMemory {
  readonly proposal: MemoryProposal;
  readonly path: string;
  readonly run: string | null;
}

/**
 * The pull request's title, and its commit's message, named by the files it changes: never the agent's words, so
 * no closing keyword, issue number or mention in them reaches the default branch.
 */
export const memoryPullRequestTitle = (
  files: readonly { readonly path: string; readonly deletes: boolean }[],
): string => {
  const first = firstOf(files);

  if (first === undefined) {
    throw new InconsistentStateError('memory pull request', 'changes no file');
  }

  const name = first.path.split('/').pop() ?? first.path;
  const more = files.length === 1 ? '' : ` and ${files.length - 1} more`;

  return `${first.deletes ? 'Forget' : 'Remember'}: ${name}${more}`;
};

const stepsOf = (proposal: MemoryProposal): string =>
  proposal.provenance.steps.length === 0
    ? ''
    : ` (step${proposal.provenance.steps.length === 1 ? '' : 's'} ${proposal.provenance.steps.join(', ')})`;

const fromRun = (drafted: DraftedMemory): string =>
  drafted.run === null
    ? `From a run${stepsOf(drafted.proposal)}.`
    : `From [this run](${drafted.run})${stepsOf(drafted.proposal)}.`;

const itemOf = (drafted: DraftedMemory): string => {
  const { proposal } = drafted;
  const quote = inertBlock(proposal.body.value, '  ');

  return proposal.forgets
    ? [
        `- Forget \`${drafted.path}\`, because:`,
        '',
        inertBlock(proposal.forgets.reason, '  '),
        '',
        quote,
        '',
        `  ${fromRun(drafted)}`,
      ].join('\n')
    : [`- \`${drafted.path}\``, '', quote, '', `  ${fromRun(drafted)}`].join(
        '\n',
      );
};

export const memoryPullRequestBody = (
  drafted: readonly DraftedMemory[],
): string =>
  [
    'Runs of this task asked the team to remember what follows. Merge to keep it, or close to let it go.',
    '',
    ...drafted.map(itemOf),
    '',
  ].join('\n');
