// Ann has just added an address to her account, and Bob may add the same one. Whose is it in the end?
//
//   Bob adds it, Bob opens his newest link, Ann opens her newest link    // → Bob's: Ann is told that it belongs to another account
//   Ann opens her newest link, Ann removes it, Bob adds it, Bob opens his newest link    // → Bob's
//   Cleo signs up with it, Ann opens her newest link    // → refused: it belongs to another account
//   Ann resends the link    // → refused: less than a minute ago

import { AddUserEmailCommand } from '@identity/application/commands/add-user-email.command';
import { AddUserEmailHandler } from '@identity/application/commands/handlers/add-user-email.handler';
import { RemoveUserEmailHandler } from '@identity/application/commands/handlers/remove-user-email.handler';
import { ResendUserEmailVerificationHandler } from '@identity/application/commands/handlers/resend-user-email-verification.handler';
import { VerifyUserEmailHandler } from '@identity/application/commands/handlers/verify-user-email.handler';
import { RemoveUserEmailCommand } from '@identity/application/commands/remove-user-email.command';
import { ResendUserEmailVerificationCommand } from '@identity/application/commands/resend-user-email-verification.command';
import { VerifyUserEmailCommand } from '@identity/application/commands/verify-user-email.command';
import { VerificationSending } from '@identity/application/services/verification-sending.service';
import { UserEmail } from '@identity/domain/aggregates/user-email.aggregate';
import { EmailAlreadyVerifiedError } from '@identity/domain/exceptions/email-already-verified.error';
import { EmailInUseError } from '@identity/domain/exceptions/email-in-use.error';
import { EmailVerificationExpiredError } from '@identity/domain/exceptions/email-verification-expired.error';
import { NotYourEmailError } from '@identity/domain/exceptions/not-your-email.error';
import { UserEmailVersionConflictError } from '@identity/domain/exceptions/user-email-version-conflict.error';
import { VerificationSentRecentlyError } from '@identity/domain/exceptions/verification-sent-recently.error';
import type { UserEmailRepository } from '@identity/domain/repositories/user-email.repository';
import { TranslatedDomainError } from '@shared-kernel/application/errors/translated-domain-error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';
import { QUIET } from './live-stream-in-memory';

const STEPS = [
  'Ann adds it',
  'Bob adds it',
  'Ann resends the link',
  'Ann opens her first link',
  'Ann opens her newest link',
  'Bob opens his newest link',
  "Bob opens Ann's newest link",
  'Ann removes it',
  'Cleo signs up with it',
  'a minute passes',
  'a day passes',
] as const;

type Step = (typeof STEPS)[number];

type Person = 'Ann' | 'Bob';

const MINUTE = 60_000;

const DAY = 24 * 60 * MINUTE;

// ---- What must become of it ----

interface Held {
  readonly link: number;
  readonly sentAt: number;
  readonly verified: boolean;
}

interface Expected {
  readonly now: number;
  readonly mails: readonly Person[];
  readonly cleoSignsIn: boolean;
  readonly held: Readonly<Record<Person, Held | null>>;
}

const BEGUN: Expected = {
  now: 0,
  mails: ['Ann'],
  cleoSignsIn: false,
  held: { Ann: { link: 0, sentAt: 0, verified: false }, Bob: null },
};

const newestOf = (mails: readonly Person[], person: Person): number =>
  mails.lastIndexOf(person);

const sent = (so: Expected, person: Person): [string, Expected] => {
  const held = so.held[person];

  if (held?.verified) {
    return ['already verified', so];
  }

  if (held && so.now - held.sentAt < MINUTE) {
    return ['less than a minute ago', so];
  }

  return [
    'done',
    {
      ...so,
      mails: [...so.mails, person],
      held: {
        ...so.held,
        [person]: { link: so.mails.length, sentAt: so.now, verified: false },
      },
    },
  ];
};

const opened = (so: Expected, by: Person, link: number): [string, Expected] => {
  const whose = (['Ann', 'Bob'] as const).find(
    (each) => so.held[each]?.link === link,
  );
  const held = whose ? so.held[whose] : null;

  if (!whose || !held) {
    return ['nothing there', so];
  }

  if (whose !== by) {
    return ['added by another account', so];
  }

  if (held.verified) {
    return ['done', so];
  }

  if (so.now - held.sentAt >= DAY) {
    return ['has expired', so];
  }

  return so.cleoSignsIn || so.held[by === 'Ann' ? 'Bob' : 'Ann']?.verified
    ? ['belongs to another', so]
    : [
        'done',
        { ...so, held: { ...so.held, [by]: { ...held, verified: true } } },
      ];
};

const mustBecome = (so: Expected, step: Step): [string, Expected] => {
  switch (step) {
    case 'Ann adds it':
      return sent(so, 'Ann');
    case 'Bob adds it':
      return sent(so, 'Bob');
    case 'Ann resends the link':
      return so.held.Ann ? sent(so, 'Ann') : ['nothing there', so];
    case 'Ann opens her first link':
      return opened(so, 'Ann', 0);
    case 'Ann opens her newest link':
      return opened(so, 'Ann', newestOf(so.mails, 'Ann'));
    case 'Bob opens his newest link':
      return opened(so, 'Bob', newestOf(so.mails, 'Bob'));
    case "Bob opens Ann's newest link":
      return opened(so, 'Bob', newestOf(so.mails, 'Ann'));
    case 'Ann removes it':
      return so.held.Ann
        ? ['done', { ...so, held: { ...so.held, Ann: null } }]
        : ['nothing there', so];
    case 'Cleo signs up with it':
      return ['done', { ...so, cleoSignsIn: true }];
    case 'a minute passes':
      return ['done', { ...so, now: so.now + MINUTE }];
    case 'a day passes':
      return ['done', { ...so, now: so.now + DAY }];
  }
};

const endOf = ({ now, held, mails }: Expected) => {
  const statusOf = (each: Held | null): string | null =>
    each &&
    (each.verified
      ? 'verified'
      : now - each.sentAt >= DAY
        ? 'expired'
        : 'pending');

  return {
    Ann: statusOf(held.Ann),
    Bob: statusOf(held.Bob),
    mails: mails.length,
  };
};

// ---- What does become of it ----

const ADDRESS = 'shared@example.com';

const ANSWERS = [
  [EmailAlreadyVerifiedError, 'already verified'],
  [VerificationSentRecentlyError, 'less than a minute ago'],
  [NotYourEmailError, 'added by another account'],
  [EmailVerificationExpiredError, 'has expired'],
  [EmailInUseError, 'belongs to another'],
] as const;

class Accounts {
  readonly #emails = new Map<string, UserEmail>();
  readonly #sends: { readonly by: string; readonly at: Date }[] = [];
  readonly #mails: { readonly to: string; readonly token: string }[] = [];
  #now = new Date('2026-09-12T09:00:00.000Z');
  #issued = 0;
  #cleoSignsIn = false;

  readonly #clock = { now: () => this.#now, sleep: async () => {} };

  readonly #tokens = {
    issue: () => {
      this.#issued += 1;

      return {
        token: `${this.#issued}`,
        hash: this.#hashOf(`${this.#issued}`),
      };
    },
    hash: (token: string) => this.#hashOf(token),
  };

  readonly #repository = partial<UserEmailRepository>({
    add: async (added) => this.#keep(added, 0),
    save: async (saved) => {
      this.#assertCurrent(saved);
      this.#keep(saved, saved.version + 1);
    },
    remove: async (removed) => {
      this.#assertCurrent(removed);
      this.#emails.delete(removed.id.value);
    },
    countOfUser: async (user) =>
      this.#all.filter((each) => each.userId.equals(user)).length,
    ofUser: async (user, id) =>
      this.#all.find(
        (each) => each.userId.equals(user) && each.id.equals(id),
      ) ?? null,
    ofUserByAddress: async (user, email) =>
      this.#all.find(
        (each) => each.userId.equals(user) && each.email.equals(email),
      ) ?? null,
    withToken: async (hash) =>
      this.#all.find((each) => each.tokenHash.equals(hash)) ?? null,
  });

  readonly #ledger = {
    lockAndCountSince: async (user: { readonly value: string }, since: Date) =>
      this.#sends.filter((each) => each.by === user.value && each.at >= since)
        .length,
    record: async (user: { readonly value: string }, at: Date) => {
      this.#sends.push({ by: user.value, at });
    },
  };

  readonly #transaction = {
    inTransaction: <T,>(work: () => Promise<T>): Promise<T> => work(),
  };

  readonly #sending = new VerificationSending(
    {
      send: async ({ token, signInEmail }) => {
        this.#mails.push({ to: signInEmail, token });
      },
    },
    QUIET,
  );

  get #all(): readonly UserEmail[] {
    return [...this.#emails.values()];
  }

  #hashOf(token: string): string {
    return token.padStart(64, '0');
  }

  #keep(email: UserEmail, version: number): void {
    this.#emails.set(
      email.id.value,
      UserEmail.rehydrate({
        id: email.id,
        userId: email.userId,
        email: email.email,
        tokenHash: email.tokenHash,
        addedAt: email.addedAt,
        sentAt: email.sentAt,
        expiresAt: email.expiresAt,
        verifiedAt: email.verifiedAt,
        version,
      }),
    );
  }

  #assertCurrent(email: UserEmail): void {
    if (this.#emails.get(email.id.value)?.version !== email.version) {
      throw new UserEmailVersionConflictError(email.id.value);
    }
  }

  async take(step: Step): Promise<string> {
    try {
      const answer = await this.#request(step);

      return answer === null || answer === false ? 'nothing there' : 'done';
    } catch (error) {
      const refusal =
        error instanceof TranslatedDomainError ? error.refusal : error;
      const said = ANSWERS.find(([type]) => refusal instanceof type)?.[1];

      if (said === undefined) {
        throw error;
      }

      return said;
    }
  }

  end() {
    const statusOf = (person: Person): string | null =>
      this.#held(person)?.statusAt(this.#now) ?? null;

    return {
      Ann: statusOf('Ann'),
      Bob: statusOf('Bob'),
      mails: this.#mails.length,
    };
  }

  #held(person: Person): UserEmail | undefined {
    return this.#all.find((each) => each.userId.value === person);
  }

  #linksOf(person: Person): readonly string[] {
    return this.#mails
      .filter((each) => each.to === this.#signInEmailOf(person))
      .map((each) => each.token);
  }

  #signInEmailOf(person: Person): string {
    return `${person.toLowerCase()}@example.com`;
  }

  async #request(step: Step): Promise<unknown> {
    const anns = this.#linksOf('Ann');
    const bobs = this.#linksOf('Bob');

    switch (step) {
      case 'Ann adds it':
        return this.#add('Ann');
      case 'Bob adds it':
        return this.#add('Bob');
      case 'Ann resends the link':
        return new ResendUserEmailVerificationHandler(
          this.#repository,
          this.#ledger,
          this.#sending,
          this.#tokens,
          this.#clock,
          this.#transaction,
        ).execute(
          new ResendUserEmailVerificationCommand(
            this.#held('Ann')?.id.value ?? 'gone',
            'Ann',
            this.#signInEmailOf('Ann'),
          ),
        );
      case 'Ann opens her first link':
        return this.#open('Ann', anns[0]);
      case 'Ann opens her newest link':
        return this.#open('Ann', anns[anns.length - 1]);
      case 'Bob opens his newest link':
        return this.#open('Bob', bobs[bobs.length - 1]);
      case "Bob opens Ann's newest link":
        return this.#open('Bob', anns[anns.length - 1]);
      case 'Ann removes it':
        return new RemoveUserEmailHandler(this.#repository).execute(
          new RemoveUserEmailCommand(
            this.#held('Ann')?.id.value ?? 'gone',
            'Ann',
          ),
        );
      case 'Cleo signs up with it':
        this.#cleoSignsIn = true;
        return true;
      case 'a minute passes':
        this.#now = new Date(this.#now.getTime() + MINUTE);
        return true;
      case 'a day passes':
        this.#now = new Date(this.#now.getTime() + DAY);
        return true;
    }
  }

  #add(person: Person): Promise<unknown> {
    return new AddUserEmailHandler(
      this.#repository,
      this.#ledger,
      this.#sending,
      this.#tokens,
      { generate: () => `email_${this.#issued}` },
      this.#clock,
      this.#transaction,
    ).execute(
      new AddUserEmailCommand(ADDRESS, person, this.#signInEmailOf(person)),
    );
  }

  #open(person: Person, link = '0'): Promise<unknown> {
    return new VerifyUserEmailHandler(
      this.#repository,
      {
        ownerOf: async (email) =>
          this.#cleoSignsIn
            ? UserId.of('Cleo')
            : (this.#all.find(
                (each) => each.email.equals(email) && each.verifiedAt !== null,
              )?.userId ?? null),
      },
      this.#tokens,
      this.#clock,
    ).execute(new VerifyUserEmailCommand(link, person));
  }
}

oracleProperty({
  id: 'additional-emails',
  law: {
    statement:
      'An additional address belongs to the account that first opened its own newest link within a day, and to that account alone until it removes the address. Any number of accounts may wait for it, but once somebody signs in with it, nobody else can verify it. Whoever verified it before keeps it on their account. A new link ends the one before, and no account gets two links for it within a minute.',
    authority:
      "user-email.aggregate.spec.ts: 'is verified by the account that added it', 'refuses verification of an address another account has', 'refuses verification after the link runs out', 'sends no second link within a minute'. The controller of emails: 'Once verified, Spotlight can recognize you by the address', 'Spotlight no longer matches the address to you.'",
    limits:
      'One address, two accounts and four steps after Ann added it. That two accounts verify at the same moment is stopped by an index of the database, which is not here. The most addresses and links an account may have are in plain tests.',
  },
  owns: [
    'src/contexts/identity/domain/aggregates/user-email.aggregate.ts#UserEmail.verify',
    'src/contexts/identity/domain/aggregates/user-email.aggregate.ts#UserEmail.resend',
    'src/contexts/identity/domain/aggregates/user-email.aggregate.ts#UserEmail.statusOf',
    'src/contexts/identity/application/commands/handlers/add-user-email.handler.ts#AddUserEmailHandler.execute',
    'src/contexts/identity/application/commands/handlers/verify-user-email.handler.ts#VerifyUserEmailHandler.execute',
    'src/contexts/identity/application/commands/handlers/remove-user-email.handler.ts#RemoveUserEmailHandler.execute',
    'src/contexts/identity/application/commands/handlers/resend-user-email-verification.handler.ts#ResendUserEmailVerificationHandler.execute',
  ],
  histories: sequences(STEPS, 4),
  label: (steps) => steps.join(', ') || 'nothing happens',
  resolve: (steps: readonly Step[]) => steps,
  model: (steps) => {
    const answers: string[] = [];
    let so = BEGUN;

    for (const step of steps) {
      const [answer, then] = mustBecome(so, step);

      answers.push(answer);
      so = then;
    }

    return { answers, end: endOf(so) };
  },
  driver: noting(async (steps, observe) => {
    const accounts = new Accounts();
    const answers: string[] = [];

    await accounts.take('Ann adds it');

    for (const step of steps) {
      answers.push(await accounts.take(step));
    }

    observe('answers', answers);
    observe('end', accounts.end());
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'answers',
      'each is told what became of it',
      seen(observations, 'answers'),
      expected.answers,
    ) ??
    differs(
      'end',
      'it belongs to one account at most',
      seen(observations, 'end'),
      expected.end,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nobody is told',
      law: 'each is told what became of it',
      history: { enumerated: 0 },
      corrupt: saying('answers', null),
    },
    {
      name: 'nothing became of it',
      law: 'it belongs to one account at most',
      history: { enumerated: 0 },
      corrupt: saying('end', null),
    },
  ],
});
