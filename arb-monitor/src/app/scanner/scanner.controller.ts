import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import type { ScanResult, ScannerStatus, ShadowPayload } from '@arb-monitor/shared-types';
import type { Parsed } from '../microstructure/query';
import { parseOpportunitiesQuery, parseShadowQuery } from './query';
import { ScannerService } from './scanner.service';

function ok<T>(parsed: Parsed<T>): T {
  if (parsed.ok === false) throw new BadRequestException({ code: 'invalid_input', message: parsed.message });
  return parsed.value;
}

/** Read-only: what the arbitrage scanner sees and has seen. It places nothing and needs no keys. */
@Controller('scanner')
export class ScannerController {
  constructor(private readonly scanner: ScannerService) {}

  @Get('opportunities')
  opportunities(@Query() query: Record<string, unknown>): ScanResult {
    return this.scanner.opportunities(ok(parseOpportunitiesQuery(query)));
  }

  @Get('shadow')
  shadow(@Query() query: Record<string, unknown>): ShadowPayload {
    return this.scanner.shadow(ok(parseShadowQuery(query)).limit);
  }

  @Get('status')
  status(): ScannerStatus {
    return this.scanner.status();
  }
}
