import { nonEmpty } from '@shared-kernel/domain/non-empty';
import type {
  GitAnswerDto,
  GitCallDto,
} from '@work/application/dto/git-call.dto';
import type {
  PushRead,
  ReceivePackPort,
} from '@work/application/ports/receive-pack.port';
import { CommitSha } from '@work/domain/value-objects/commit-sha.vo';
import { RefUpdate } from '@work/domain/value-objects/ref-update.vo';

const LENGTH = 4;
const FLUSH = 0;
const MOST_COMMAND_BYTES = 1024 * 1024;
const FIRST_BUFFER_BYTES = 64 * 1024;
const MOST_DRAIN_MS = 30_000;
const BAND_DATA = 1;
const MOST_REPORT_BYTES = 1024 * 1024;
const MOST_HEADS_BYTES = 64 * 1024 * 1024;
const HEADS_CALL: GitCallDto = {
  method: 'GET',
  path: '/info/refs',
  search: '?service=git-receive-pack',
  headers: { 'user-agent': 'git/spotlight' },
  body: null,
};
const BAND_BYTES: Readonly<Record<string, number>> = {
  'side-band-64k': 65515,
  'side-band': 995,
};
const COMMAND =
  /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64}) (\S+)$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const pkt = (data: Uint8Array): Uint8Array => {
  const line = new Uint8Array(LENGTH + data.length);

  line.set(
    encoder.encode((LENGTH + data.length).toString(16).padStart(LENGTH, '0')),
  );
  line.set(data, LENGTH);

  return line;
};

const flush = (): Uint8Array => encoder.encode('0000');

const joined = (parts: readonly Uint8Array[]): Uint8Array => {
  const whole = new Uint8Array(
    parts.reduce((sum, each) => sum + each.length, 0),
  );
  let at = 0;

  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }

  return whole;
};

const once = (bytes: Uint8Array): AsyncIterable<Uint8Array> => ({
  [Symbol.asyncIterator]: () => {
    let sent = false;

    return {
      next: async (): Promise<IteratorResult<Uint8Array>> => {
        const result: IteratorResult<Uint8Array> = sent
          ? { done: true, value: undefined }
          : { done: false, value: bytes };
        sent = true;

        return result;
      },
    };
  },
});

const textAnswer = (status: number, text: string): GitAnswerDto => ({
  status,
  headers: { 'content-type': 'text/plain; charset=utf-8' },
  body: once(encoder.encode(`${text}\n`)),
});

const FAST_FORWARDS_HEADER = 'spotlight-fast-forwards';

const decoded = (ref: string): string | null => {
  try {
    return decodeURIComponent(ref);
  } catch {
    return null;
  }
};

const fastForwardsNamedIn = (
  headers: GitCallDto['headers'],
): ReadonlySet<string> =>
  new Set(
    (headerOf(headers, FAST_FORWARDS_HEADER) ?? '')
      .split(',')
      .map((each) => decoded(each.trim()))
      .filter((each): each is string => Boolean(each)),
  );

const headerOf = (
  headers: GitCallDto['headers'],
  name: string,
): string | undefined => {
  const value = headers[name];

  return Array.isArray(value) ? value.join(',') : value;
};

interface Commands {
  readonly lines: readonly string[];
  readonly read: Uint8Array;
  readonly rest: AsyncIterator<Uint8Array>;
}

const commandsIn = async (
  body: AsyncIterable<Uint8Array>,
): Promise<Commands | null> => {
  const rest = body[Symbol.asyncIterator]();
  const lines: string[] = [];
  let held = new Uint8Array(FIRST_BUFFER_BYTES);
  let read = held.subarray(0, 0);
  let at = 0;

  for (;;) {
    while (read.length - at >= LENGTH) {
      const size = Number.parseInt(
        decoder.decode(read.subarray(at, at + LENGTH)),
        16,
      );

      if (Number.isNaN(size)) {
        return null;
      }

      if (size === FLUSH) {
        return { lines, read, rest };
      }

      if (size < LENGTH) {
        return null;
      }

      if (read.length - at < size) {
        break;
      }

      lines.push(decoder.decode(read.subarray(at + LENGTH, at + size)));
      at += size;
    }

    if (read.length > MOST_COMMAND_BYTES) {
      return null;
    }

    const next = await rest.next();

    if (next.done) {
      return null;
    }

    const length = read.length + next.value.length;

    if (length > held.length) {
      const grown = new Uint8Array(Math.max(held.length * 2, length));

      grown.set(read);
      held = grown;
    }

    held.set(next.value, read.length);
    read = held.subarray(0, length);
  }
};

const drained = async (rest: AsyncIterator<Uint8Array>): Promise<void> => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), MOST_DRAIN_MS);
  });

  try {
    for (;;) {
      const next = await Promise.race([rest.next(), late]);

      if (next === 'late' || next.done) {
        return;
      }
    }
  } finally {
    clearTimeout(timer);
  }
};

const packetsIn = (bytes: Uint8Array): readonly Uint8Array[] | null => {
  const packets: Uint8Array[] = [];

  for (let at = 0; at + LENGTH <= bytes.length;) {
    const size = Number.parseInt(
      decoder.decode(bytes.subarray(at, at + LENGTH)),
      16,
    );

    if (Number.isNaN(size) || (size !== FLUSH && size < LENGTH)) {
      return null;
    }

    if (size === FLUSH) {
      at += LENGTH;
      continue;
    }

    if (at + size > bytes.length) {
      return null;
    }

    packets.push(bytes.subarray(at + LENGTH, at + size));
    at += size;
  }

  return packets;
};

// Null when the bytes hold no whole report, so the push's result is unknown.
const acceptedRefsIn = (report: Uint8Array): ReadonlySet<string> | null => {
  const outer = packetsIn(report) ?? [];
  const banded =
    outer.length > 0 &&
    outer.every((each) => (each.length > 0 ? each[0] : 0) <= 3);
  const status = banded
    ? (packetsIn(
        joined(
          outer
            .filter((each) => each[0] === BAND_DATA)
            .map((each) => each.subarray(1)),
        ),
      ) ?? [])
    : outer;
  const lines = status.map((each) => decoder.decode(each).trimEnd());
  const [first = ''] = lines;

  if (!first.startsWith('unpack ')) {
    return null;
  }

  if (first !== 'unpack ok') {
    return new Set();
  }

  return new Set(
    lines
      .filter((each) => each.startsWith('ok '))
      .map((each) => each.slice('ok '.length)),
  );
};

const SERVICE_LINE = '# service=git-receive-pack';

const shaOf = (raw: string): CommitSha | null => {
  try {
    return CommitSha.of(raw);
  } catch {
    return null;
  }
};

// Reads git's advertisement as it streams, keeping only the wanted refs, and stops at its end.
// Null unless the body is a whole receive-pack advertisement.
const headsIn = async (
  body: AsyncIterable<Uint8Array>,
  wanted: ReadonlySet<string>,
): Promise<ReadonlyMap<string, CommitSha> | null> => {
  const heads = new Map<string, CommitSha>();
  let pending: Uint8Array = new Uint8Array();
  let lines = 0;
  let flushes = 0;
  let size = 0;

  for await (const part of body) {
    size += part.length;

    if (size > MOST_HEADS_BYTES) {
      return null;
    }

    pending = joined([pending, part]);
    let at = 0;

    while (pending.length - at >= LENGTH) {
      const length = Number.parseInt(
        decoder.decode(pending.subarray(at, at + LENGTH)),
        16,
      );

      if (Number.isNaN(length) || (length !== FLUSH && length < LENGTH)) {
        return null;
      }

      if (length === FLUSH) {
        at += LENGTH;
        flushes++;

        // The service line ends with a flush, and so do the refs.
        if (lines === 0) {
          return null;
        }

        if (flushes === 2) {
          return heads;
        }

        continue;
      }

      if (pending.length - at < length) {
        break;
      }

      const line = decoder
        .decode(pending.subarray(at + LENGTH, at + length))
        .trimEnd();
      at += length;

      if (lines === 0 && line !== SERVICE_LINE) {
        return null;
      }

      if (lines > 0) {
        const [command = ''] = line.split('\0');
        const [sha = '', ref = ''] = command.split(' ');

        if (wanted.has(ref)) {
          const head = shaOf(sha);

          if (!head) {
            return null;
          }

          heads.set(ref, head);
        }
      }

      lines++;
    }

    pending = pending.slice(at);
  }

  return null;
};

const reportOf = (
  capabilities: readonly string[],
  updates: readonly RefUpdate[],
  reason: string,
): Uint8Array => {
  const status = joined([
    pkt(encoder.encode('unpack ok\n')),
    ...updates.map((each) =>
      pkt(encoder.encode(`ng ${each.ref} ${reason.replace(/\s+/g, ' ')}\n`)),
    ),
    flush(),
  ]);
  const band = Object.keys(BAND_BYTES).find((each) =>
    capabilities.includes(each),
  );

  if (!nonEmpty(band)) {
    return status;
  }

  const most = BAND_BYTES[band];
  const packets: Uint8Array[] = [];

  for (let at = 0; at < status.length; at += most) {
    packets.push(
      pkt(joined([Uint8Array.of(BAND_DATA), status.subarray(at, at + most)])),
    );
  }

  return joined([...packets, flush()]);
};

export class GitReceivePack implements ReceivePackPort {
  async read(call: GitCallDto): Promise<PushRead> {
    const encoding = headerOf(call.headers, 'content-encoding');

    if (!call.body || (nonEmpty(encoding) && encoding !== 'identity')) {
      return {
        kind: 'unreadable',
        answer: textAnswer(400, 'Spotlight reads only uncompressed pushes.'),
      };
    }

    const commands = await commandsIn(call.body);
    const parsed =
      commands &&
      this.parsed(commands.lines, fastForwardsNamedIn(call.headers));

    if (!commands || !parsed) {
      return {
        kind: 'unreadable',
        answer: textAnswer(400, 'Spotlight could not read the push commands.'),
      };
    }

    const { read, rest } = commands;
    const { updates, capabilities } = parsed;

    if (new Set(updates.map((each) => each.ref)).size !== updates.length) {
      return {
        kind: 'unreadable',
        answer: textAnswer(
          400,
          'Spotlight takes one command for each ref in a push. Push each ref once.',
        ),
      };
    }

    return {
      kind: 'read',
      push: {
        updates,
        call: {
          ...call,
          body: {
            async *[Symbol.asyncIterator]() {
              yield read;
              for (
                let next = await rest.next();
                !next.done;
                next = await rest.next()
              ) {
                yield next.value;
              }
            },
          },
        },
        headsCall: HEADS_CALL,
        reported(answer, outcome): GitAnswerDto {
          const body = answer.body;

          return {
            ...answer,
            body: {
              async *[Symbol.asyncIterator]() {
                const parts: Uint8Array[] = [];
                let size = 0;
                let settled = false;

                try {
                  for await (const part of body ?? []) {
                    if (size <= MOST_REPORT_BYTES) {
                      parts.push(part);
                      size += part.length;
                    }
                    yield part;
                  }

                  const refs =
                    size <= MOST_REPORT_BYTES
                      ? acceptedRefsIn(joined(parts))
                      : null;

                  if (refs) {
                    settled = true;
                    const done = updates.filter((each) => refs.has(each.ref));

                    if (done.length > 0) {
                      await outcome.accepted(done);
                    }
                  }
                } finally {
                  if (!settled && updates.some((each) => !each.deletes)) {
                    await outcome.unknown();
                  }
                }
              },
            },
          };
        },
        async heads(
          answer: GitAnswerDto,
        ): Promise<ReadonlyMap<string, CommitSha> | null> {
          return answer.body
            ? headsIn(answer.body, new Set(updates.map((each) => each.ref)))
            : null;
        },
        async refused(reason: string): Promise<GitAnswerDto> {
          await drained(rest);

          if (
            !capabilities.includes('report-status') &&
            !capabilities.includes('report-status-v2')
          ) {
            return textAnswer(403, reason);
          }

          return {
            status: 200,
            headers: {
              'content-type': 'application/x-git-receive-pack-result',
              'cache-control': 'no-cache',
            },
            body: once(reportOf(capabilities, updates, reason)),
          };
        },
      },
    };
  }

  private parsed(
    lines: readonly string[],
    fastForwards: ReadonlySet<string>,
  ): { updates: readonly RefUpdate[]; capabilities: readonly string[] } | null {
    const commands = lines.filter((each) => !each.startsWith('shallow '));
    const [first = ''] = commands;
    const [, listed = ''] = first.split('\0');
    const updates: RefUpdate[] = [];

    for (const each of commands) {
      const [command = ''] = each.split('\0');
      const matched = COMMAND.exec(command.trimEnd());

      if (!matched) {
        return null;
      }

      const [, from = '', to = '', ref = ''] = matched;

      updates.push(
        RefUpdate.of({ ref, from, to, rewrites: !fastForwards.has(ref) }),
      );
    }

    return {
      updates,
      capabilities: listed.trim().split(/\s+/).filter(Boolean),
    };
  }
}
