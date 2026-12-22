const baseUrl = `http://127.0.0.1:${process.env.PORT ?? 3000}`;

async function request(path: string, body?: object) {
  const response = await fetch(baseUrl + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.json();
}

async function run() {
  const decision = process.argv[2] ?? 'approve';
  if (!['approve', 'reject'].includes(decision)) throw new Error('Expected approve or reject');
  const order = await request('/orders', { items: 9 });
  if (!order || typeof order !== 'object' || !('orderId' in order) || typeof order.orderId !== 'string') {
    throw new Error('Expected an order ID');
  }
  const { orderId } = order;
  const path = `/orders/${orderId}`;
  console.log('Order', orderId, await request(path));
  console.log('Result', await request(path + '/decision', { approved: decision === 'approve' }));
}

run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
