import { Injectable, Logger } from '@nestjs/common';
import type { Opportunity, ScanResult, ExecutionResult } from '@arb/shared-types';

@Injectable()
export class ArbService {
  private readonly logger = new Logger(ArbService.name);

  scan(): ScanResult {
    return {
      scannedAt: new Date().toISOString(),
      opportunities: [] as Opportunity[],
      scanDurationMs: 10,
      exchangesPolled: 0,
    };
  }

  async execute(opportunityId: string): Promise<ExecutionResult> {
    return { opportunityId, status: 'skipped', reason: 'not configured', executedAt: new Date().toISOString() };
  }

  getHistory(limit = 50): ExecutionResult[] {
    return [];
  }
}
