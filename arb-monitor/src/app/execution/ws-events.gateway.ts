import { WebSocketGateway, OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import type { Order, Fill } from '@arb-monitor/shared-types';

@WebSocketGateway({
  cors: { origin: '*' },
  namespace: 'events',
})
export class WsEventsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  handleConnection(client: Socket) {
    console.log(`WS client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    console.log(`WS client disconnected: ${client.id}`);
  }

  broadcastOrder(order: Order) {
    const server = (this as unknown as { server: Server }).server;
    if (server) server.emit('order:update', order);
  }

  broadcastFill(fill: Fill) {
    const server = (this as unknown as { server: Server }).server;
    if (server) server.emit('fill:update', fill);
  }

  broadcastOpportunity(payload: unknown) {
    const server = (this as unknown as { server: Server }).server;
    if (server) server.emit('opportunity:update', payload);
  }

  broadcastAlert(payload: unknown) {
    const server = (this as unknown as { server: Server }).server;
    if (server) server.emit('alert', payload);
  }
}
