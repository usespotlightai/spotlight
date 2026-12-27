import { Navigate, useParams, useSearchParams } from 'react-router';

import { nonEmpty } from '@/lib/non-empty';
import { slackReturnPath } from '@/lib/slack-return';
import { workspacePath } from '@/lib/workspace';
import { PageNotFound } from '@/routes/PageNotFound';

/** Slack returns to the address of the workspace alone. */
export function SlackReturn() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const result = params.get('slack');

  return nonEmpty(slug) && nonEmpty(result) ? (
    <Navigate
      to={slackReturnPath(result, slug) ?? workspacePath(slug)}
      replace
    />
  ) : (
    <PageNotFound />
  );
}
