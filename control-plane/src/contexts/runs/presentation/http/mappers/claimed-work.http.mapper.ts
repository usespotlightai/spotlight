import type { RunCheckoutShape } from '@runs/application/contracts/run-spec.contract';
import type { ClaimedWorkDto } from '@runs/application/dto/run.dto';
import type { ClaimedChange } from '@runs/application/ports/review-work.port';
import {
  ClaimedChangeResponseDto,
  ClaimedCheckResponseDto,
  ClaimedCheckStepResponseDto,
  ClaimedFileResponseDto,
  ClaimedHunkResponseDto,
  ClaimedPushDiffResponseDto,
  ClaimedRunResponseDto,
  ClaimedWorkResponseDto,
} from '@runs/presentation/http/dto/runner.response.dto';

type ClaimedRun = Extract<ClaimedWorkDto, { kind: 'run' }>['run'];

const wireCheckoutOf = ({
  repository: _repository,
  ...checkout
}: RunCheckoutShape): Omit<RunCheckoutShape, 'repository'> => checkout;

const wireSpecOf = (run: ClaimedRun): Readonly<Record<string, unknown>> => ({
  ...run.extensions,
  ...run.spec,
  ...(run.spec.checkouts
    ? { checkouts: run.spec.checkouts.map(wireCheckoutOf) }
    : {}),
  resume: {
    key: run.workingCopyKey ?? '',
    ...(run.restoreOnly ? { restoreOnly: true } : {}),
    ...run.spec.resume,
  },
});

const wireChangeOf = ({
  files,
  steps,
}: ClaimedChange): ClaimedChangeResponseDto =>
  new ClaimedChangeResponseDto(
    files.map(
      (file) =>
        new ClaimedFileResponseDto(
          file.header,
          file.hunks.map(
            (hunk) =>
              new ClaimedHunkResponseDto(
                hunk.id,
                hunk.oldStart,
                hunk.oldLines,
                hunk.newLines,
                hunk.lines,
              ),
          ),
        ),
    ),
    steps.map(
      (step) =>
        new ClaimedCheckStepResponseDto(
          step.id,
          step.startsOver,
          step.hunks,
          step.stopsOnFailure,
          step.runsSetup,
        ),
    ),
  );

export const ClaimedWorkHttpMapper = {
  toResponse(claimed: ClaimedWorkDto): ClaimedWorkResponseDto {
    if (claimed.kind === 'run') {
      return new ClaimedWorkResponseDto(
        'run',
        new ClaimedRunResponseDto(
          claimed.run.id,
          claimed.run.harness,
          claimed.run.attempt,
          wireSpecOf(claimed.run),
        ),
        null,
      );
    }

    if (claimed.kind === 'diff') {
      const { diff } = claimed;

      return new ClaimedWorkResponseDto(
        'diff',
        null,
        null,
        null,
        new ClaimedPushDiffResponseDto(
          diff.diffId.value,
          diff.repository,
          diff.baseTip,
          diff.head,
        ),
      );
    }

    const { check } = claimed;

    return new ClaimedWorkResponseDto(
      'check',
      null,
      new ClaimedCheckResponseDto(
        check.checkId.value,
        check.recheck,
        check.repository,
        check.base,
        check.setup,
        check.command,
        wireChangeOf(check.change),
      ),
    );
  },
};
