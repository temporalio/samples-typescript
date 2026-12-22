import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { TestWorkflowEnvironment } from '@temporalio/testing';
import { createApp } from './app';
import { workflowId } from './orders.controller';

let env: TestWorkflowEnvironment;
let app: Awaited<ReturnType<typeof createApp>>;
let url: string;

before(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
  app = await createApp(env.address, 'test-orders');
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});

after(async () => {
  try {
    await app?.close();
  } finally {
    await env?.teardown();
  }
});

async function request(path: string, status: number, body?: object) {
  const response = await fetch(url + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  assert.equal(response.status, status, JSON.stringify(result));
  return result;
}

async function submit() {
  const result = await request('/orders', 201, { items: 9 });
  assert.ok(result && typeof result === 'object' && 'orderId' in result && typeof result.orderId === 'string');
  assert.deepEqual(await request('/orders/' + result.orderId, 200), { status: 'pending' });
  return result.orderId;
}

void test('reports the running Worker through Terminus', async () => {
  assert.partialDeepStrictEqual(await request('/health', 200), { status: 'ok' });
});

void test('rejects invalid counts, malformed IDs and unknown orders', async () => {
  await request('/orders', 400, { items: 0 });
  await request('/orders/invalid', 400);
  await request('/orders/' + randomUUID(), 404);
});

void test('uses the injected capacity to pack approved orders', async () => {
  const path = '/orders/' + (await submit());
  await request(path + '/decision', 400, { approved: 'maybe' });
  const expected = { status: 'approved', boxes: 3 };
  assert.deepEqual(await request(path + '/decision', 200, { approved: true }), expected);
  await request(path + '/decision', 404, { approved: false });
  assert.deepEqual(await request(path, 200), expected);
});

void test('rejects an order without packing it', async () => {
  const path = '/orders/' + (await submit());
  assert.deepEqual(await request(path + '/decision', 200, { approved: false }), { status: 'rejected' });
});

void test('expires an undecided order after 24 hours', async () => {
  const id = await submit();
  await env.sleep('23 hours');
  assert.deepEqual(await request('/orders/' + id, 200), { status: 'pending' });
  await env.sleep('2 hours');
  const result = await env.client.workflow.getHandle(workflowId(id)).result();
  assert.deepEqual(result, { status: 'expired' });
  assert.deepEqual(await request('/orders/' + id, 200), result);
});
