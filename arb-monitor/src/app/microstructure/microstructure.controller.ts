import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import type { ChartSeries, FollowStudy, LeadLagOverview } from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { MicrostructureService } from './microstructure.service';
import { Parsed, parseFollowQuery, parseOverviewQuery, parseSeriesQuery } from './query';

function ok<T>(parsed: Parsed<T>): T {
  if (parsed.ok === false) throw new BadRequestException({ code: 'invalid_input', message: parsed.message });
  return parsed.value;
}

/** Read-only analytics over public market data. Nothing here touches an account or places an order. */
@Controller('analytics')
export class MicrostructureController {
  constructor(private readonly micro: MicrostructureService) {}

  @Get('overview')
  overview(@Query() q: Record<string, unknown>): LeadLagOverview {
    const { windowSec, binMs } = ok(parseOverviewQuery(q));
    return this.micro.overview(windowSec, binMs);
  }

  @Get('series')
  series(@Query() q: Record<string, unknown>): ChartSeries {
    const { windowSec, points } = ok(parseSeriesQuery(q));
    return this.micro.series(windowSec, points);
  }

  @Get('follow')
  follow(@Query() q: Record<string, unknown>): FollowStudy {
    const params = ok(parseFollowQuery(q, (venue) => appConfig.takerFeeBps[venue]));
    return this.micro.follow(params);
  }
}
