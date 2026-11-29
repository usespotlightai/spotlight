import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';

const MAINTENANCE_FILINGS = ['ask', 'automatic'] as const;

export type MaintenanceFiling = (typeof MAINTENANCE_FILINGS)[number];

const MAX_OPEN_LIMIT = 20;

interface MaintenanceSettings {
  readonly enabled: boolean;
  readonly station: string | null;
  readonly maxOpen: number;
  readonly file: string;
}

const BY_DEFAULT: MaintenanceSettings = {
  enabled: true,
  station: null,
  maxOpen: 2,
  file: 'ask',
};

const filingOf = (raw: string): MaintenanceFiling => {
  const filing = MAINTENANCE_FILINGS.find((each) => each === raw);

  if (!filing) {
    throw new InvalidMaintenancePolicyError(
      'file',
      `must be one of ${MAINTENANCE_FILINGS.join(', ')}`,
    );
  }

  return filing;
};

const stationOf = (raw: string | null): StationKey | null => {
  if (raw === null) {
    return null;
  }

  try {
    return StationKey.of(raw);
  } catch {
    throw new InvalidMaintenancePolicyError('station', 'must be a station key');
  }
};

export class MaintenancePolicy {
  private constructor(
    readonly enabled: boolean,
    readonly station: StationKey | null,
    readonly maxOpen: number,
    readonly file: MaintenanceFiling,
  ) {}

  static unwritten(enabled: boolean): MaintenancePolicy {
    return MaintenancePolicy.withDefaults({ enabled });
  }

  static withDefaults(
    written: Partial<MaintenanceSettings>,
  ): MaintenancePolicy {
    return MaintenancePolicy.of({
      enabled: written.enabled ?? BY_DEFAULT.enabled,
      station: written.station ?? BY_DEFAULT.station,
      maxOpen: written.maxOpen ?? BY_DEFAULT.maxOpen,
      file: written.file ?? BY_DEFAULT.file,
    });
  }

  static of(input: MaintenanceSettings): MaintenancePolicy {
    if (
      !Number.isInteger(input.maxOpen) ||
      input.maxOpen < 1 ||
      input.maxOpen > MAX_OPEN_LIMIT
    ) {
      throw new InvalidMaintenancePolicyError(
        'maxOpen',
        `must be a whole number from 1 to ${MAX_OPEN_LIMIT}`,
      );
    }

    return new MaintenancePolicy(
      input.enabled,
      stationOf(input.station),
      input.maxOpen,
      filingOf(input.file),
    );
  }

  get files(): boolean {
    return this.enabled && this.file === 'automatic';
  }

  equals(other: MaintenancePolicy): boolean {
    return (
      this.enabled === other.enabled &&
      this.maxOpen === other.maxOpen &&
      this.file === other.file &&
      (this.station === null
        ? other.station === null
        : other.station !== null && this.station.equals(other.station))
    );
  }
}
