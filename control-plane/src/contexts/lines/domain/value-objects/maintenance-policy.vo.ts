import { InvalidMaintenancePolicyError } from '@lines/domain/exceptions/invalid-maintenance-policy.error';
import {
  CanaryPolicy,
  type CanarySettings,
} from '@lines/domain/value-objects/canary-policy.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';

const MAINTENANCE_FILINGS = ['ask', 'automatic'] as const;

export type MaintenanceFiling = (typeof MAINTENANCE_FILINGS)[number];

const MAX_OPEN_LIMIT = 20;

interface MaintenanceSettings {
  readonly enabled: boolean;
  readonly station: string | null;
  readonly maxOpen: number;
  // How many station searches it asks for by itself at once, apart from its maintenance tasks.
  readonly searchMaxOpen: number;
  readonly file: string;
  // Whether a line that files by itself also files its station patterns to station searches by itself.
  readonly search: string;
  readonly canary?: Partial<CanarySettings>;
}

const BY_DEFAULT: MaintenanceSettings = {
  enabled: true,
  station: null,
  maxOpen: 2,
  searchMaxOpen: 1,
  file: 'ask',
  search: 'automatic',
};

const filingOf = (raw: string, field: 'file' | 'search'): MaintenanceFiling => {
  const filing = MAINTENANCE_FILINGS.find((each) => each === raw);

  if (!filing) {
    throw new InvalidMaintenancePolicyError(
      field,
      `must be one of ${MAINTENANCE_FILINGS.join(', ')}`,
    );
  }

  return filing;
};

const openOf = (raw: number, field: 'maxOpen' | 'searchMaxOpen'): number => {
  if (!Number.isInteger(raw) || raw < 1 || raw > MAX_OPEN_LIMIT) {
    throw new InvalidMaintenancePolicyError(
      field,
      `must be a whole number from 1 to ${MAX_OPEN_LIMIT}`,
    );
  }

  return raw;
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
    readonly searchMaxOpen: number,
    readonly file: MaintenanceFiling,
    readonly search: MaintenanceFiling,
    readonly canary: CanaryPolicy,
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
      searchMaxOpen: written.searchMaxOpen ?? BY_DEFAULT.searchMaxOpen,
      file: written.file ?? BY_DEFAULT.file,
      search: written.search ?? BY_DEFAULT.search,
      canary: written.canary ?? {},
    });
  }

  static of(input: MaintenanceSettings): MaintenancePolicy {
    return new MaintenancePolicy(
      input.enabled,
      stationOf(input.station),
      openOf(input.maxOpen, 'maxOpen'),
      openOf(input.searchMaxOpen, 'searchMaxOpen'),
      filingOf(input.file, 'file'),
      filingOf(input.search, 'search'),
      CanaryPolicy.withDefaults(input.canary ?? {}),
    );
  }

  get files(): boolean {
    return this.enabled && this.file === 'automatic';
  }

  equals(other: MaintenancePolicy): boolean {
    return (
      this.enabled === other.enabled &&
      this.maxOpen === other.maxOpen &&
      this.searchMaxOpen === other.searchMaxOpen &&
      this.file === other.file &&
      this.search === other.search &&
      this.canary.equals(other.canary) &&
      (this.station === null
        ? other.station === null
        : other.station !== null && this.station.equals(other.station))
    );
  }
}
