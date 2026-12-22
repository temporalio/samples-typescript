import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { HealthCheck, HealthCheckService, TerminusModule } from '@nestjs/terminus';
import { TemporalHealthIndicator, TemporalHealthModule } from '@usex/nestjs-temporal/health';
import { TemporalModule } from '@usex/nestjs-temporal/worker';
import { ITEMS_PER_BOX, OrderActivities } from './activities';
import { OrderApproval, OrdersController, workflowId } from './orders.controller';
import type { Order } from './contracts';

@Controller()
class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly temporal: TemporalHealthIndicator,
  ) {}

  @Get('health')
  @HealthCheck()
  healthCheck() {
    // A busy Worker can be alive without an outstanding poll.
    return this.health.check([() => this.temporal.checkWorker('default')]);
  }
}

@Module({
  imports: [TerminusModule, TemporalHealthModule],
  controllers: [OrdersController, HealthController],
  providers: [OrderActivities, { provide: ITEMS_PER_BOX, useValue: 4 }],
})
class AppModule {}

export function createApp(address = 'localhost:7233', taskQueue = 'nestjs-order-approval') {
  return NestFactory.create(
    {
      module: AppModule,
      imports: [
        TemporalModule.forRoot({ address }),
        TemporalModule.forFeature([
          {
            workflow: OrderApproval,
            name: 'orderApproval',
            taskQueue,
            workflowId: ({ orderId }: Order) => workflowId(orderId),
          },
        ]),
        TemporalModule.registerWorker({ taskQueue, workflowsPath: require.resolve('./workflows') }),
      ],
    },
    { abortOnError: false },
  );
}
