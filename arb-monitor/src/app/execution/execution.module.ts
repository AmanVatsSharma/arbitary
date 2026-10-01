import { Module, Controller, Post, Body, BadRequestException, Logger } from '@nestjs/common';
import { ExecutionService } from './execution.service';
import { ExecutionController } from './execution.controller';
import { WsEventsGateway } from './ws-events.gateway';
import { ExecutionStrategy } from './execution.strategy';
import { BinanceExecutionStrategy } from './binance-execution.strategy';

@Controller('execution')
class ExecutionConfigController {
  constructor(private readonly binance: BinanceExecutionStrategy) {}

  @Post('config')
  setConfig(@Body() body: { apiKey?: string; apiSecret?: string; baseUrl?: string }) {
    const { apiKey, apiSecret, baseUrl } = body ?? {};
    if (!apiKey || !apiSecret) {
      throw new BadRequestException('apiKey and apiSecret are required for live trading');
    }
    if (baseUrl) process.env.BINANCE_BASE_URL = baseUrl;
    process.env.BINANCE_API_KEY = apiKey;
    process.env.BINANCE_API_SECRET = apiSecret;
    this.binance.configure(apiKey, apiSecret);
    return { mode: 'live', exchange: 'binance', configured: true };
  }
}

@Module({
  controllers: [ExecutionController, ExecutionConfigController],
  providers: [
    ExecutionService,
    WsEventsGateway,
    BinanceExecutionStrategy,
    {
      provide: ExecutionStrategy,
      useFactory: (binance: BinanceExecutionStrategy) => {
        const key = process.env.BINANCE_API_KEY?.trim();
        const secret = process.env.BINANCE_API_SECRET?.trim();
        if (key && secret) {
          binance.configure(key, secret);
        } else {
          Logger.warn(
            'ExecutionModule started without BINANCE_API_KEY/SECRET — order execution is disabled. ' +
            'POST /api/execution/config to enable live trading.',
            ExecutionModule.name,
          );
        }
        return binance;
      },
      inject: [BinanceExecutionStrategy],
    },
  ],
  exports: [ExecutionService, WsEventsGateway],
})
export class ExecutionModule {}
