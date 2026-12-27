import type { StackCheckDto } from '@change-review/application/dto/change-stack.dto';
import type { SkipCode } from '@change-review/domain/value-objects/stack-check.vo';

const SKIP_TEXT: Readonly<Record<SkipCode, string>> = {
  'no-base':
    'Spotlight doesn’t know the commit where the run began. The layers can’t be checked without it.',
  'no-checkout': 'Spotlight does not know which checkout the changes are from.',
  'checkout-failed':
    'Spotlight could not lay out a copy of the checkout to check.',
  'setup-failed': 'The setup of the checkout failed before the check ran.',
  'working-copy-failed':
    'The runner could not open a working copy to check the layers.',
  'out-of-time': 'There was no time left to check the layers.',
  'no-image': 'The host couldn’t pull the runner image that the line names.',
  'queue-timeout': 'No runner checked the layers in time.',
  'provision-failed':
    'Spotlight couldn’t provision a runner to check the layers.',
  'content-left-out':
    'The change failed its check, but the check ran without some binary files. Spotlight leaves out a binary file that holds a secret or is too large to send. Files:',
  'secret-redacted':
    'The change contains a secret value, which Spotlight removed. The layers can’t be checked without it.',
};

const WHOLE_FAILED_TEXT =
  'The finished change fails the check. Spotlight didn’t check its layers one by one.';

const detailText = (skip: NonNullable<StackCheckDto['skip']>): string | null =>
  skip.code === 'provision-failed' && skip.attempts !== null
    ? `Attempts: ${skip.attempts}\nLast failure: ${skip.detail ?? ''}`.trimEnd()
    : skip.detail;

const MAX_LISTED = 10;

const listed = (paths: readonly string[]): string =>
  paths.length > MAX_LISTED
    ? `${paths.slice(0, MAX_LISTED).join(', ')} and ${paths.length - MAX_LISTED} more`
    : paths.join(', ');

const uncheckedText = ({
  contents,
  submodules,
}: StackCheckDto['unchecked']): string[] => [
  ...(contents.length > 0
    ? [
        `The check ran without the new content of: ${listed(contents)}. Spotlight leaves out a binary file that holds a secret or is too large to send.`,
      ]
    : []),
  ...(submodules.length > 0
    ? [
        `The check ran without these submodules: ${listed(submodules)}. A check does not fetch submodules.`,
      ]
    : []),
];

export const checkReasonText = (
  check: Pick<StackCheckDto, 'status' | 'skip' | 'wholeFailed' | 'unchecked'>,
): string | null => {
  if (check.skip) {
    return [SKIP_TEXT[check.skip.code], detailText(check.skip)]
      .filter(Boolean)
      .join('\n\n');
  }

  const reasons = [
    ...(check.wholeFailed ? [WHOLE_FAILED_TEXT] : []),
    ...(check.status === 'checked' ? uncheckedText(check.unchecked) : []),
  ];

  return reasons.length > 0 ? reasons.join('\n\n') : null;
};
