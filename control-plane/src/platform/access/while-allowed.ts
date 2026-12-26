import type { AccessRecheck } from '@platform/access/access-rechecks';
import {
  exhaustMap,
  filter,
  type MonoTypeOperatorFunction,
  takeUntil,
  timer,
} from 'rxjs';

// Ends a stream once the person who watches it may not watch it any more. Streams that open together ask apart from each other with a first wait of their own.
export const whileAllowed = <T>(
  access: AccessRecheck,
  everyMs: number,
  firstMs = everyMs,
): MonoTypeOperatorFunction<T> =>
  takeUntil(
    timer(firstMs, everyMs).pipe(
      exhaustMap(() => access.refusal()),
      filter((refusal) => refusal !== null),
    ),
  );
