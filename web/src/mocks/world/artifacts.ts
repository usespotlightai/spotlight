import type {
  ArtifactResponseDto,
  ArtifactVersionResponseDto,
} from '@/lib/api';
import { daysAgo, hoursAgo } from '@/mocks/clock';
import { perWorld } from '@/mocks/world';

const CONTENTS: Partial<Record<string, string>> = {
  'artifact_flaky/3': `## Summary

Four tests caused 31 of the 38 red builds this month.

| Test | Cause | # |
| --- | --- | --- |
| \`webhook retries back off\` | Waits on the real clock | 14 |
| \`login keeps the return path\` | Shares a user with another test | 9 |
| \`export streams large files\` | Runs out of memory | 5 |
| \`board keeps its order\` | Two writes in the same millisecond | 3 |

## What I did

- Opened a task for each of the first two.
- Asked Tom about the export runner’s memory.

## What is left

The board test needs a decision: sort by position only, or by position and then id.`,
  'artifact_flaky/2': `## Summary

Three tests caused 22 of the 27 red builds this month.`,
  'artifact_flaky/1': `## Summary

Two tests fail more often than the others. I am still counting.`,
  'artifact_build_times/1': `## Summary

A build takes 11 minutes. Installing packages takes 4 of them, and most of that can be cached.`,
  'artifact_dashboard/1': `<!doctype html>
<style>
  body { font: 14px system-ui; margin: 24px; color: #1c1c1f; }
  div { height: 12px; margin: 4px 0 14px; border-radius: 4px; background: #828fff; }
</style>
<h1>Builds this week</h1>
Monday <div style="width: 40%"></div>
Tuesday <div style="width: 72%"></div>
Wednesday <div style="width: 55%"></div>`,
  'artifact_log/1':
    'webhook retries back off: failed, waited 5 000 ms\nlogin keeps the return path: passed',
};

const version = (
  number: number,
  publishedAt: string,
  more: Partial<ArtifactVersionResponseDto> = {},
): ArtifactVersionResponseDto => ({
  number,
  publishedAt,
  format: 'markdown',
  fileName: 'report.md',
  size: 1_200,
  runId: `run_artifact_${number}`,
  ...more,
});

export const FLAKY_TESTS: ArtifactResponseDto = {
  id: 'artifact_flaky',
  title: 'Flaky tests this month',
  agentId: 'juno',
  sharedWithTeam: true,
  versions: [
    version(3, hoursAgo(2)),
    version(2, daysAgo(3)),
    version(1, daysAgo(9)),
  ],
};

export const BUILD_TIMES: ArtifactResponseDto = {
  id: 'artifact_build_times',
  title: 'Where build time goes',
  agentId: 'juno',
  sharedWithTeam: false,
  versions: [version(1, daysAgo(6))],
};

export const DASHBOARD: ArtifactResponseDto = {
  id: 'artifact_dashboard',
  title: 'Builds this week',
  agentId: 'juno',
  sharedWithTeam: true,
  versions: [
    version(1, daysAgo(1), { format: 'page', fileName: 'builds.html' }),
  ],
};

export const LOG: ArtifactResponseDto = {
  id: 'artifact_log',
  title: 'Last night’s log',
  agentId: 'juno',
  sharedWithTeam: true,
  versions: [version(1, daysAgo(1), { format: 'text', fileName: 'night.log' })],
};

export const ARCHIVE: ArtifactResponseDto = {
  id: 'artifact_archive',
  title: 'Failed runs',
  agentId: 'juno',
  sharedWithTeam: true,
  versions: [
    version(1, daysAgo(1), { format: 'file', fileName: 'failed-runs.zip' }),
  ],
};

export const contentOf = (id: string, number: number): string | null =>
  CONTENTS[`${id}/${number}`] ?? null;

export const artifactStore = perWorld((kind) => ({
  artifacts:
    kind === 'empty' ? [] : [FLAKY_TESTS, DASHBOARD, LOG, ARCHIVE, BUILD_TIMES],
}));
