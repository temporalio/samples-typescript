export type PingResult = { pong: string };

export async function ping(): Promise<PingResult> {
  return { pong: 'pong' };
}
