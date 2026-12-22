import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  NotFoundException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseBoolPipe,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { TemporalWorkflow } from '@usex/nestjs-temporal';
import { WorkflowNotFoundError } from '@temporalio/client';
import { decide, getStatus } from './contracts';
import type { orderApproval } from './workflows';

function orderError(error: unknown): never {
  if (error instanceof WorkflowNotFoundError) throw new NotFoundException('Order not found or no longer running');
  throw error;
}

export abstract class OrderApproval extends TemporalWorkflow<typeof orderApproval> {}

export const workflowId = (orderId: string) => `order-${orderId}`;

@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrderApproval) {}

  @Post()
  async submit(@Body('items', ParseIntPipe) items: number) {
    if (!Number.isSafeInteger(items) || items < 1) throw new BadRequestException('Expected a positive item count');
    const orderId = randomUUID();
    await this.orders.start({ orderId, items });
    return { orderId };
  }

  @Get(':id')
  status(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.query(workflowId(id), getStatus).catch(orderError);
  }

  @Post(':id/decision')
  @HttpCode(200)
  async review(@Param('id', ParseUUIDPipe) id: string, @Body('approved', ParseBoolPipe) approved: boolean) {
    await this.orders.signal(workflowId(id), decide, { approved }).catch(orderError);
    return this.orders.result(workflowId(id));
  }
}
