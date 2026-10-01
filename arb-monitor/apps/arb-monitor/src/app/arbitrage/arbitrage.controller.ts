import { Controller, Get, Sse } from '@nestjs/common';
import { Observable } from 'rxjs';
import { ArbitrageService } from './arbitrage.service';

@Controller('arbitrage')
export class ArbitrageController {
  constructor(private readonly arbitrageService: ArbitrageService) {}

  @Get('opportunities')
  getOpportunities() {
    return this.arbitrageService.getOpportunities();
  }

  @Get('status')
  getStatus() {
    return { feed: this.arbitrageService.getFeedInfo(), opportunities: this.arbitrageService.getOpportunities() };
  }

  @Sse('stream')
  stream() {
    return new Observable((subscriber) => {
      const send = () => {
        const data = { data: { opportunities: this.arbitrageService.getOpportunities(), timestamp: Date.now() } };
        subscriber.next(data as any);
      };
      send();
      const id = setInterval(send, 2_000);
      return () => clearInterval(id);
    });
  }
}
