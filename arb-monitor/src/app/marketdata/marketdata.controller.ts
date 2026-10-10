import {
  BadGatewayException,
  BadRequestException,
  Controller,
  Get,
  HttpException,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { CandleSeries, DepthSnapshot, TradeTape } from '@arb-monitor/shared-types';
import type { Parsed } from '../microstructure/query';
import { MarketDataBusyError, MarketDataDisabledError, MarketDataService, MarketDataUnavailableError } from './marketdata.service';
import { parseCandlesQuery, parseDepthQuery, parseTradesQuery } from './query';

function ok<T>(parsed: Parsed<T>): T {
  if (parsed.ok === false) throw new BadRequestException({ code: 'invalid_input', message: parsed.message });
  return parsed.value;
}

/** Turns the service's errors into HTTP answers the UI can act on; anything else is a bug and passes through. */
async function answer<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof MarketDataDisabledError) throw new ServiceUnavailableException({ code: 'market_data_disabled', message: err.message });
    if (err instanceof MarketDataBusyError) throw new HttpException({ code: 'busy', message: err.message }, 429);
    if (err instanceof MarketDataUnavailableError) throw new BadGatewayException({ code: 'market_data_unavailable', message: err.message });
    throw err;
  }
}

/** Read-only public market data for the chart: candles, the order book and recent trades. No keys, no orders. */
@Controller('market')
export class MarketDataController {
  constructor(private readonly marketData: MarketDataService) {}

  @Get('candles')
  async candles(@Query() query: Record<string, unknown>): Promise<CandleSeries> {
    return answer(this.marketData.candles(ok(parseCandlesQuery(query))));
  }

  @Get('depth')
  async depth(@Query() query: Record<string, unknown>): Promise<DepthSnapshot> {
    return answer(this.marketData.depth(ok(parseDepthQuery(query))));
  }

  @Get('trades')
  async trades(@Query() query: Record<string, unknown>): Promise<TradeTape> {
    return answer(this.marketData.trades(ok(parseTradesQuery(query))));
  }
}
