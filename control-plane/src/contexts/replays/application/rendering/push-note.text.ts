import type { AskedPush } from '@replays/domain/value-objects/asked-push.vo';

export const pushNoteOf = ({ ref, standing }: AskedPush): string => {
  const pullRequest = `PR #${ref.pullRequest}`;
  const commit = ref.commit?.slice(0, 7) ?? null;

  if (commit === null) {
    return `No commit was sent, so Spotlight could not tell if this is the newest push of ${pullRequest}. This check runs on its own. It does not stop other checks.`;
  }

  return standing === 'older'
    ? `This checks commit ${commit}, which is not the newest push of ${pullRequest}. The check of the newest push goes on.`
    : `Spotlight could not tell if commit ${commit} is the newest push of ${pullRequest}, so this check runs on its own. It does not stop other checks.`;
};
