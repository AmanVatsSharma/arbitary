import type { ExchangeType } from '@arb-monitor/shared-types';
import type { ExchangeVenue } from './venue';

/** Maps an exchange id to its adapter and says which exchanges may place orders at all. */
export class VenueRegistry {
  private readonly byId = new Map<ExchangeType, ExchangeVenue>();

  constructor(
    venues: ExchangeVenue[],
    private readonly enabled: readonly ExchangeType[],
  ) {
    for (const v of venues) this.byId.set(v.id, v);
  }

  isEnabled(id: ExchangeType): boolean {
    return this.enabled.includes(id);
  }

  get(id: ExchangeType): ExchangeVenue | undefined {
    return this.byId.get(id);
  }

  all(): ExchangeVenue[] {
    return [...this.byId.values()];
  }

  enabledIds(): ExchangeType[] {
    return [...this.enabled];
  }
}
