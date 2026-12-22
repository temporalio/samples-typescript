import { proxyActivities } from '@temporalio/workflow';
import type * as activities from './activities';

const { ping } = proxyActivities<typeof activities>({ startToCloseTimeout: '5 seconds' });

export async function healthCheckDemoWorkflow(): Promise<activities.PingResult> {
  return ping();
}
