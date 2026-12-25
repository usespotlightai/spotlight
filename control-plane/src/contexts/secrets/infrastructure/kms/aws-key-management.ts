import {
  DecryptCommand,
  GenerateDataKeyCommand,
  IncorrectKeyException,
  InvalidCiphertextException,
  type KMSClient,
} from '@aws-sdk/client-kms';
import { DecryptionFailedError } from '@secrets/infrastructure/crypto/envelope';
import type {
  IssuedDataKey,
  KeyContext,
  KeyManagement,
} from '@secrets/infrastructure/kms/key-management';
import { OutageError } from '@shared-kernel/application/errors/outage.error';

type Kms = Pick<KMSClient, 'send'>;

// KMS takes no wrapped key of another length, and refuses it with the same error as a wrong setting of its own.
const LONGEST_WRAPPED_BYTES = 6_144;

// Whether throttled, disabled, refused or out of reach, the one key serves every workspace, so none of them is at fault.
const unanswered = (error: unknown): OutageError =>
  new OutageError('AWS KMS gave no data key', error);

export class AwsKeyManagement implements KeyManagement {
  constructor(
    private readonly kms: Kms,
    readonly keyId: string,
  ) {}

  async issue(context: KeyContext): Promise<IssuedDataKey> {
    const issued = await this.kms
      .send(
        new GenerateDataKeyCommand({
          KeyId: this.keyId,
          KeySpec: 'AES_256',
          EncryptionContext: { ...context },
        }),
      )
      .catch((error: unknown) => {
        throw unanswered(error);
      });

    if (!issued.Plaintext || !issued.CiphertextBlob) {
      throw new Error('AWS KMS issued a data key without its parts');
    }

    return {
      plain: issued.Plaintext,
      wrapped: Buffer.from(issued.CiphertextBlob).toString('base64'),
    };
  }

  async unwrap(wrapped: string, context: KeyContext): Promise<Uint8Array> {
    const blob = Buffer.from(wrapped, 'base64');

    if (blob.length === 0 || blob.length > LONGEST_WRAPPED_BYTES) {
      throw new DecryptionFailedError(
        `The stored data key has ${blob.length} bytes, which no wrapped key has`,
      );
    }

    const unwrapped = await this.kms
      .send(
        new DecryptCommand({
          KeyId: this.keyId,
          CiphertextBlob: blob,
          EncryptionContext: { ...context },
        }),
      )
      .catch((error: unknown) => {
        if (
          error instanceof InvalidCiphertextException ||
          error instanceof IncorrectKeyException
        ) {
          throw new DecryptionFailedError(
            `AWS KMS does not unwrap the data key (${error.name})`,
          );
        }

        throw unanswered(error);
      });

    if (!unwrapped.Plaintext) {
      throw new Error('AWS KMS unwrapped a data key to nothing');
    }

    return unwrapped.Plaintext;
  }
}
