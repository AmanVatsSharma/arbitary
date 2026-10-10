import { BadRequestException, Controller, Get, NotFoundException, Param, Query, ServiceUnavailableException } from '@nestjs/common';
import type { InstrumentFeedStatus, InstrumentInfo } from '@arb-monitor/shared-types';
import type { Parsed } from '../microstructure/query';
import { VENUE_LABEL } from '../microstructure/tick';
import { InstrumentsService } from './instruments.service';
import { parseSearchQuery, parseSymbolParams } from './query';

function ok<T>(parsed: Parsed<T>): T {
  if (parsed.ok === false) throw new BadRequestException({ code: 'invalid_input', message: parsed.message });
  return parsed.value;
}

/** Read-only public market data: which symbols exist on each exchange and what they cost. No keys, no orders. */
@Controller('instruments')
export class InstrumentsController {
  constructor(private readonly instruments: InstrumentsService) {}

  @Get()
  search(@Query() query: Record<string, unknown>): { items: InstrumentInfo[]; total: number } {
    return this.instruments.searchPage(ok(parseSearchQuery(query)));
  }

  @Get('status')
  status(): InstrumentFeedStatus[] {
    return this.instruments.status();
  }

  @Get(':exchange/:symbol')
  one(@Param('exchange') exchange: string, @Param('symbol') symbol: string): InstrumentInfo {
    const p = ok(parseSymbolParams(exchange, symbol));
    const found = this.instruments.get(p.exchange, p.symbol);
    if (found) return found;
    const label = VENUE_LABEL[p.exchange];
    // "Not listed" is only an answer once the exchange's symbol list has loaded; before that it would be a guess.
    if (!this.instruments.catalogReady(p.exchange)) {
      throw new ServiceUnavailableException({
        code: 'catalog_unavailable',
        message: `The ${label} symbol list is not available from the server right now.`,
      });
    }
    throw new NotFoundException({ code: 'instrument_not_found', message: `${p.symbol} is not listed on ${label}.` });
  }
}
