import { Link } from 'react-router';

import { CodeBlock } from '@/components/shared/CodeBlock';
import { t } from '@/lib/i18n';
import { exampleRunAt, type UsageExample } from '@/lib/maintenance';
import { nonEmpty } from '@/lib/non-empty';
import { plainPreview } from '@/lib/plain-preview';
import { runPath } from '@/lib/run';

type UsageExampleRunProps = {
  slug: string;
  teamId: string;
  example: UsageExample;
};

export function UsageExampleRun({
  slug,
  teamId,
  example,
}: UsageExampleRunProps) {
  const testsId = `failed-tests-${example.runId}`;

  return (
    <li
      data-slot="usage-example"
      className="flex flex-col gap-2 py-2 text-sm leading-6"
    >
      <p className="flex flex-wrap gap-x-3">
        <Link
          to={runPath(slug, teamId, example.runId)}
          className="text-foreground underline-offset-2 hover:underline"
        >
          {example.taskTitle ??
            t('maintenance.usageExampleRun.runOnBeganAt', {
              beganAt: exampleRunAt(example.beganAt),
            })}
        </Link>
        <span className="text-muted-foreground">
          {plainPreview(example.note)}
        </span>
      </p>
      {example.failedTests.length > 0 && (
        <div className="flex flex-col gap-0.5">
          <h3 id={testsId} className="text-muted-foreground text-xs">
            {t('maintenance.usageExampleRun.failedTests')}
          </h3>
          <ul
            aria-labelledby={testsId}
            data-slot="failed-tests"
            className="flex flex-col gap-0.5 break-words font-mono text-foreground text-xs"
          >
            {example.failedTests.map((test) => (
              <li key={test}>{test}</li>
            ))}
          </ul>
        </div>
      )}
      {nonEmpty(example.output) && <CodeBlock output={example.output} />}
    </li>
  );
}
