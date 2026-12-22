import { Inject, Injectable } from '@nestjs/common';
import { Activities, Activity, TemporalActivityContext } from '@usex/nestjs-temporal/worker';
import type { Order } from './contracts';

export const ITEMS_PER_BOX = Symbol('itemsPerBox');

export interface PackingPlan {
  boxes: number;
}

@Injectable()
@Activities()
export class OrderActivities {
  constructor(
    @Inject(ITEMS_PER_BOX) private readonly capacity: number,
    private readonly context: TemporalActivityContext,
  ) {}

  @Activity()
  async planPacking({ orderId, items }: Order): Promise<PackingPlan> {
    const boxes = Math.ceil(items / this.capacity);
    this.context.logger.info('Planned shipment', { orderId, boxes });
    return { boxes };
  }
}
