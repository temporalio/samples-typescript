import { condition, proxyActivities, setHandler } from '@temporalio/workflow';
import type { OrderActivities } from './activities';

import { decide, getStatus, type Order, type Decision, type OrderResult, type OrderStatus } from './contracts';

const { planPacking } = proxyActivities<OrderActivities>({
  startToCloseTimeout: '10 seconds',
  retry: { maximumAttempts: 3 },
});

export async function orderApproval(order: Order): Promise<OrderResult> {
  let decision: Decision | undefined;
  let state: OrderStatus = { status: 'pending' };

  setHandler(getStatus, () => state);
  setHandler(decide, (input) => {
    // Retries or a second reviewer must not reverse the first decision.
    decision ??= input;
  });

  await condition(() => decision !== undefined, '24 hours');
  if (!decision) {
    state = { status: 'expired' };
  } else if (!decision.approved) {
    state = { status: 'rejected' };
  } else {
    state = { status: 'packing' };
    const { boxes } = await planPacking(order);
    state = { status: 'approved', boxes };
  }
  return state;
}
